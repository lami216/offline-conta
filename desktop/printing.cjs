/* eslint-disable @typescript-eslint/no-require-imports */
const { mkdir, readFile, rename, unlink, writeFile } = require('node:fs/promises');
const { randomUUID } = require('node:crypto');
const { join } = require('node:path');

const PRINT_PROFILES = new Set(['a4', 'thermal80', 'thermal58']);
const DEFAULT_PRINT_SETTINGS = { deviceName: null, profile: 'a4' };
const THERMAL_PAPER_WIDTH_MICRONS = { thermal80: 80000, thermal58: 58000 };
const failure = error => ({ ok: false, error });

function normalizePrintSettings(value) {
  const source = value && typeof value === 'object' ? value : {};
  const profile = PRINT_PROFILES.has(source.profile) ? source.profile : 'a4';
  const name = typeof source.deviceName === 'string' ? source.deviceName : '';
  const deviceName = name.length <= 1024 && name.trim() && !/[\u0000-\u001f\u007f]/.test(name) ? name : null;
  return { deviceName, profile };
}

// These Windows document/fax queues invoke a filename or destination dialog even
// when Chromium is instructed to print silently. Keep them out of the direct path.
function printerNeedsDialog(printer) {
  const names = [printer.name, printer.displayName, printer.description, printer.options?.['printer-make-and-model']].filter(Boolean).join(' ');
  return /(?:\bprint\s+to\s+pdf\b|\bmicrosoft\s+(?:xps|pdf)\b|\bxps\s+document\s+writer\b|\bone\s*note\b|(?:^|\s)fax(?:\s|$)|\bpdf(?:creator|24|995)\b|\badobe\s+pdf\b|\b(?:cute|bullzip|foxit)\s*pdf\b)/i.test(names);
}

function makePrintOptions(settings, value, silent) {
  const thermalWidth = THERMAL_PAPER_WIDTH_MICRONS[settings.profile];
  const rawHeight = value?.paperHeightMicrons;
  const thermalHeight = typeof rawHeight === 'number' && Number.isFinite(rawHeight) && rawHeight > 0
    ? Math.max(50000, Math.min(1000000, Math.round(rawHeight))) : null;
  const base = { silent, printBackground: true, ...(settings.deviceName ? { deviceName: settings.deviceName } : {}) };
  if (settings.profile === 'a4') return { ...base, pageSize: 'A4', landscape: false };
  if (thermalWidth && thermalHeight) return { ...base, pageSize: { width: thermalWidth, height: thermalHeight }, margins: { marginType: 'none' }, landscape: false };
  return { ...base, usePrinterDefaultPageSize: true, margins: { marginType: 'none' }, landscape: false };
}

function makePdfOptions(settings, value) {
  const options = makePrintOptions(settings, value, false);
  const size = options.pageSize;
  if (size && typeof size === 'object') return { pageSize: { width: size.width / 25400, height: size.height / 25400 }, landscape: false, printBackground: true, preferCSSPageSize: false };
  return { pageSize: 'A4', landscape: false, printBackground: true, preferCSSPageSize: true };
}

function trustedPrintingSender(event, owner, origin) {
  try {
    return !!owner && !owner.isDestroyed() && event.sender === owner.webContents && !!event.senderFrame &&
      event.senderFrame === owner.webContents.mainFrame && new URL(event.senderFrame.url).origin === new URL(origin).origin;
  } catch { return false; }
}

function createPrintingService({ getUserData, stamp = () => {}, timeoutMs = 60000 }) {
  let active = false;
  // On an indeterminate native result do not let another automatic print race an
  // outstanding job. A late native callback clears this lock; otherwise restart.
  let pendingUnconfirmed = 0;
  const log = message => { try { stamp(message); } catch { /* logging never changes a print result */ } };
  const settingsPath = () => join(getUserData(), 'printing-settings.json');
  const getSettings = async () => {
    try { return normalizePrintSettings(JSON.parse(await readFile(settingsPath(), 'utf8'))); }
    catch (error) {
      if (error?.code !== 'ENOENT') log('printing-settings unavailable');
      return { ...DEFAULT_PRINT_SETTINGS };
    }
  };
  async function persist(settings) {
    const directory = getUserData();
    const path = settingsPath();
    const temporary = join(directory, `.printing-settings-${randomUUID()}.tmp`);
    try {
      await mkdir(directory, { recursive: true });
      await writeFile(temporary, JSON.stringify(settings, null, 2), { encoding: 'utf8', flag: 'wx', mode: 0o600 });
      await rename(temporary, path);
      return settings;
    } catch {
      log('printing-settings save failed');
      await unlink(temporary).catch(() => {});
      throw new Error('print-settings-save-failed');
    }
  }
  const list = async sender => {
    const printers = await sender.getPrintersAsync();
    if (!Array.isArray(printers)) throw new Error('printer-list-failed');
    return printers.filter(printer => typeof printer?.name === 'string' && printer.name).map(printer => ({
      name: printer.name,
      displayName: printer.displayName || printer.name,
      description: printer.description || '',
      status: printer.status,
      isDefault: Boolean(printer.isDefault),
      requiresDialog: printerNeedsDialog(printer),
    }));
  };
  async function resolveDestination(sender, settings, allowDefault, silent) {
    let printers;
    try { printers = await list(sender); } catch { return failure('printer-list-failed'); }
    const selected = settings.deviceName
      ? printers.find(printer => printer.name === settings.deviceName)
      : allowDefault ? printers.find(printer => printer.isDefault) : null;
    if (!selected) return failure(settings.deviceName ? 'printer-not-found' : 'printer-not-configured');
    if (silent && selected.requiresDialog) return failure('printer-requires-dialog');
    return { ok: true, settings: { ...settings, deviceName: selected.name } };
  }
  const isBusy = () => active || pendingUnconfirmed > 0;
  async function exclusively(operation) {
    if (isBusy()) return failure('printing-busy');
    active = true;
    try { return await operation(); }
    finally { active = false; }
  }
  function runPrint(sender, options, profile, silent) {
    return new Promise(resolve => {
      let completed = false, timedOut = false;
      const done = (result, reason) => {
        if (completed) return;
        completed = true;
        clearTimeout(timer);
        if (timedOut) pendingUnconfirmed -= 1;
        sender.removeListener?.('destroyed', destroyed);
        log(`print profile=${profile} silent=${silent} success=${result.ok}${reason ? ` reason=${reason}` : ''}`);
        if (!timedOut) resolve(result);
      };
      const destroyed = () => done(failure('print-failed'), 'renderer-destroyed');
      const timer = silent ? setTimeout(() => {
        if (completed) return;
        timedOut = true;
        pendingUnconfirmed += 1;
        log(`print profile=${profile} silent=true reason=print-timeout`);
        resolve(failure('print-timeout'));
      }, timeoutMs) : null;
      sender.once?.('destroyed', destroyed);
      try {
        sender.print(options, (success, failureReason) => {
          if (success) return done({ ok: true });
          const reason = typeof failureReason === 'string' ? failureReason : '';
          if (/cancel/i.test(reason)) return done({ ok: false, canceled: true, error: 'print-canceled' }, 'print-canceled');
          if (/invalid printer settings/i.test(reason)) return done(failure('invalid-printer-settings'), 'invalid-printer-settings');
          return done(failure('print-failed'), 'print-failed');
        });
      } catch {
        done(failure('print-failed'), 'native-print-error');
      }
    });
  }
  async function sendPrint(sender, settings, value, silent) {
    const options = makePrintOptions(settings, value, silent);
    const result = await runPrint(sender, options, settings.profile, silent);
    // Invalid settings means the driver rejected the options before acceptance.
    // Never automatically retry a cancellation, failure, timeout or uncertain job.
    if (result.ok || result.error !== 'invalid-printer-settings' || typeof options.pageSize !== 'object') return result;
    const fallback = { ...options, usePrinterDefaultPageSize: true };
    delete fallback.pageSize;
    log(`print profile=${settings.profile} fallback=printer-default-size`);
    return runPrint(sender, fallback, settings.profile, silent);
  }
  async function run(sender, value, { test = false } = {}) {
    return exclusively(async () => {
      const submitted = normalizePrintSettings(value);
      const silent = test || value?.silent === true;
      let settings = submitted;
      if (silent && !test) {
        const saved = await getSettings();
        if (!saved.deviceName) return failure('printer-not-configured');
        if (submitted.deviceName !== saved.deviceName || submitted.profile !== saved.profile) return failure('print-settings-changed');
        settings = saved;
      }
      // Dialog-based reports still permit a system chooser; direct invoices and
      // the test always target a concrete installed printer name.
      if (silent || settings.deviceName) {
        const destination = await resolveDestination(sender, settings, test, silent);
        if (!destination.ok) return destination;
        settings = destination.settings;
      }
      const result = await sendPrint(sender, settings, value, silent);
      if (!result.ok || !test) return result;
      try { return { ok: true, settings: await persist(settings) }; }
      catch { return { ...failure('print-settings-save-failed'), printed: true }; }
    });
  }
  return {
    list, getSettings, isBusy, exclusively,
    // Retain the old bridge method for compatibility. New settings UI uses the
    // test method, and saves only after the driver accepts the sample.
    async saveSettings(sender, value) {
      const result = await exclusively(async () => {
        const destination = await resolveDestination(sender, normalizePrintSettings(value), true, true);
        if (!destination.ok) return destination;
        return { ok: true, settings: await persist(destination.settings) };
      });
      if (!result.ok) throw new Error(result.error);
      return result.settings;
    },
    print: (sender, value) => run(sender, value),
    test: (sender, value) => run(sender, value, { test: true }),
  };
}

function registerPrintingHandlers({ ipcMain, service, getWindow, getOrigin, isClosing = () => false, savePdf, saveExport }) {
  const trusted = event => trustedPrintingSender(event, getWindow(), getOrigin());
  const handle = (channel, action, result = false) => ipcMain.handle(channel, async (event, value) => {
    if (!trusted(event)) {
      if (result) return failure('forbidden');
      throw new Error('forbidden');
    }
    if (isClosing()) {
      if (result) return failure('printing-busy');
      throw new Error('printing-busy');
    }
    return action(event, value);
  });
  handle('alkarna:printing:list', event => service.list(event.sender));
  handle('alkarna:printing:get-settings', () => service.getSettings());
  handle('alkarna:printing:set-settings', (event, value) => service.saveSettings(event.sender, value));
  handle('alkarna:printing:print', (event, value) => service.print(event.sender, value), true);
  handle('alkarna:printing:test', (event, value) => service.test(event.sender, value), true);
  handle('alkarna:printing:pdf', (event, value) => service.exclusively(() => savePdf(event, value, () => trusted(event))), true);
  handle('alkarna:export:save', (event, value) => saveExport(event, value, () => trusted(event)), true);
}

module.exports = { createPrintingService, registerPrintingHandlers, trustedPrintingSender, normalizePrintSettings, makePrintOptions, makePdfOptions, printerNeedsDialog };
