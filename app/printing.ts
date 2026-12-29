export type PrintProfile = "a4" | "thermal80" | "thermal58";

export type PrinterInfo = {
  name: string;
  displayName: string;
  description?: string;
  status?: number;
  isDefault?: boolean;
  requiresDialog?: boolean;
};

export type PrintSettings = {
  deviceName: string | null;
  profile: PrintProfile;
};

export type PrintResult = { ok: true; filePath?: string } | { ok: false; error?: string; canceled?: boolean };
export type TestPrintResult = { ok: true; settings: PrintSettings } | { ok: false; error?: string; canceled?: boolean };

type PrintingBridge = {
  list: () => Promise<PrinterInfo[]>;
  getSettings: () => Promise<PrintSettings>;
  saveSettings: (settings: PrintSettings) => Promise<PrintSettings>;
  print: (options: PrintSettings & { silent: boolean; paperHeightMicrons?: number }) => Promise<PrintResult>;
  test?: (options: PrintSettings & { paperHeightMicrons?: number }) => Promise<TestPrintResult>;
  pdf: (options: PrintSettings & { suggestedName: string; paperHeightMicrons?: number }) => Promise<PrintResult>;
  saveExport: (options: { format: "xlsx"; suggestedName: string; data: Uint8Array }) => Promise<PrintResult>;
};

declare global {
  interface Window {
    alkarnaPrinting?: PrintingBridge;
  }
}

export const PRINT_PROFILES: PrintProfile[] = ["a4", "thermal80", "thermal58"];
export const DEFAULT_PRINT_SETTINGS: PrintSettings = { deviceName: null, profile: "a4" };

export function normalizePrintSettings(value: unknown): PrintSettings {
  const source = value && typeof value === "object" ? value as Partial<PrintSettings> : {};
  const profile = PRINT_PROFILES.includes(source.profile as PrintProfile) ? source.profile as PrintProfile : "a4";
  const deviceName = typeof source.deviceName === "string" && source.deviceName.length <= 1024 && source.deviceName.trim() && Array.from(source.deviceName).every(character=>character.charCodeAt(0)>=32&&character.charCodeAt(0)!==127) ? source.deviceName : null;
  return { deviceName, profile };
}

export function desktopPrintingAvailable() {
  return typeof window !== "undefined" && Boolean(window.alkarnaPrinting);
}

export async function listPrinters(): Promise<PrinterInfo[]> {
  return window.alkarnaPrinting ? window.alkarnaPrinting.list() : [];
}

export async function loadPrintSettings(): Promise<PrintSettings> {
  if (!window.alkarnaPrinting) return DEFAULT_PRINT_SETTINGS;
  return normalizePrintSettings(await window.alkarnaPrinting.getSettings());
}

export async function savePrintSettings(settings: PrintSettings): Promise<PrintSettings> {
  const normalized = normalizePrintSettings(settings);
  if (!window.alkarnaPrinting) return normalized;
  return normalizePrintSettings(await window.alkarnaPrinting.saveSettings(normalized));
}

const nextFrame = () => new Promise<void>(resolve => {
  // Electron may throttle animation frames in a background/minimised window.
  const timer = window.setTimeout(() => { window.cancelAnimationFrame(frame); resolve(); }, 100);
  const frame = window.requestAnimationFrame(() => { window.clearTimeout(timer); resolve(); });
});

export const INVOICE_PRINT_TARGETS = {
  auto: '.document-print-portal[data-invoice-print="auto"]',
  detail: '.document-print-portal[data-invoice-print="detail"]',
  test: '.document-print-portal[data-invoice-print="test"]',
  financial: '.document-print-portal[data-invoice-print="financial"]',
} as const;

export function printErrorMessage(locale: string, reason: unknown): string {
  const code = reason instanceof Error ? reason.message : String(reason ?? "");
  const ar = locale === "ar";
  if (code.includes("printer-not-configured")) return ar ? "اختر الطابعة وأجرِ طباعة تجريبية من إعدادات الطباعة أولاً." : "Choisissez l’imprimante et effectuez une impression test dans les paramètres d’impression.";
  if (code.includes("printer-not-found")) return ar ? "الطابعة المحفوظة غير متاحة. تحقق من اتصالها أو اختر طابعة أخرى في الإعدادات." : "L’imprimante enregistrée est introuvable. Vérifiez sa connexion ou choisissez une autre imprimante.";
  if (code.includes("printer-requires-dialog")) return ar ? "هذه طابعة افتراضية تتطلب نافذة حفظ. اختر طابعة فعلية أو استخدم تصدير PDF." : "Cette imprimante virtuelle nécessite une boîte de dialogue. Choisissez une imprimante physique ou exportez en PDF.";
  if (code.includes("printer-list-failed")) return ar ? "تعذر قراءة طابعات Windows. تحقق من خدمة الطباعة وحاول مجددًا." : "Impossible de lire les imprimantes Windows. Vérifiez le service d’impression.";
  if (code.includes("printing-busy")) return ar ? "هناك طباعة قيد التنفيذ. انتظر اكتمالها ثم أعد المحاولة." : "Une impression est en cours. Attendez sa fin avant de réessayer.";
  if (code.includes("print-settings-changed")) return ar ? "تغيرت إعدادات الطباعة. أعد المحاولة بالإعدادات الحالية." : "Les paramètres d’impression ont changé. Réessayez avec les paramètres actuels.";
  if (code.includes("print-settings-save-failed")) return ar ? "أُرسل الاختبار إلى الطابعة، لكن تعذر حفظ إعداداتها. تحقق من الإعدادات قبل إعادة الطباعة." : "Le test a été envoyé, mais les paramètres n’ont pas été enregistrés. Vérifiez les paramètres avant de réimprimer.";
  if (code.includes("print-timeout")) return ar ? "لم تتأكد نتيجة الطباعة. افحص قائمة انتظار الطابعة قبل إعادة المحاولة." : "Résultat d’impression incertain. Vérifiez la file d’attente avant de réessayer.";
  if (code.includes("print-target-not-ready")) return ar ? "تعذر تجهيز الفاتورة للطباعة. افتح الفاتورة من السجل وأعد المحاولة." : "Impossible de préparer la facture. Rouvrez-la dans l’historique et réessayez.";
  if (code.includes("print-test-unavailable")) return ar ? "يلزم تحديث تطبيق Windows لاختبار الطابعة وحفظها." : "Mettez à jour l’application Windows pour tester et enregistrer l’imprimante.";
  return ar ? "تعذرت الطباعة. تحقق من الطابعة ثم أعد المحاولة من الفاتورة." : "Échec de l’impression. Vérifiez l’imprimante puis réessayez depuis la facture.";
}

async function waitForPrintTarget(targetSelector: string) {
  // React portals are committed asynchronously. Give the target two layout frames
  // before resolving fonts/images so Chromium snapshots the final printable DOM.
  await nextFrame();
  await nextFrame();
  const targets = document.querySelectorAll<HTMLElement>(targetSelector);
  if (targets.length !== 1) throw new Error("print-target-not-ready");
  return targets[0];
}

async function waitForPrintAssets(target: HTMLElement) {
  // Do not wait forever on unloaded (or unavailable) font/image resources.
  const bounded = async (ready: Promise<unknown>) => {
    let timer = 0;
    try { await Promise.race([ready, new Promise<void>(resolve => { timer = window.setTimeout(resolve, 4000); })]); }
    finally { window.clearTimeout(timer); }
  };
  try { await bounded(Promise.resolve(document.fonts?.ready)); } catch {}
  const images = [...target.querySelectorAll<HTMLImageElement>("img")];
  await bounded(Promise.all(images.map(image => image.complete ? Promise.resolve() : image.decode().catch(() => undefined))));
  await nextFrame();
  await nextFrame();
}

const MICRONS_PER_CSS_PIXEL = 25400 / 96;

function thermalPaperHeightMicrons(profile: PrintProfile, target: HTMLElement) {
  if (profile === "a4") return undefined;
  const sheet = target.querySelector<HTMLElement>(".official-record-sheet");
  if (!sheet) return undefined;
  const heightPx = Math.max(sheet.scrollHeight, sheet.getBoundingClientRect().height);
  if (!Number.isFinite(heightPx) || heightPx <= 0) return undefined;
  return Math.max(50000, Math.min(1000000, Math.ceil((heightPx + 24) * MICRONS_PER_CSS_PIXEL)));
}

let previewLightboxInstalled = false;
function installPrintProfilePreviewLightbox() {
  if (previewLightboxInstalled || typeof document === "undefined") return;
  previewLightboxInstalled = true;
  document.addEventListener("click", event => {
    const target = event.target;
    if (!(target instanceof Element)) return;
    const preview = target.closest<HTMLElement>(".print-profile-preview");
    if (!preview || preview.closest(".print-preview-lightbox")) return;
    if (!preview.querySelector(".official-record-sheet")) return;
    event.preventDefault();
    event.stopPropagation();
    const profile: PrintProfile = preview.classList.contains("profile-thermal80") ? "thermal80" : preview.classList.contains("profile-thermal58") ? "thermal58" : "a4";
    const overlay = document.createElement("div");
    overlay.className = `print-preview-lightbox profile-${profile}`;
    overlay.setAttribute("role", "dialog");
    overlay.setAttribute("aria-modal", "true");
    overlay.setAttribute("aria-label", "Invoice print preview");
    const close = document.createElement("button");
    close.type = "button";
    close.className = "print-preview-lightbox-close";
    close.textContent = "×";
    close.setAttribute("aria-label", "Close preview");
    const clonedPreview = preview.cloneNode(true) as HTMLElement;
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    let closed = false;
    const cleanup = () => {
      if (closed) return;
      closed = true;
      document.removeEventListener("keydown", onKeyDown, true);
      overlay.remove();
      previousFocus?.focus();
    };
    const onKeyDown = (keyEvent: KeyboardEvent) => {
      if (keyEvent.key !== "Escape") return;
      keyEvent.preventDefault();
      cleanup();
    };
    close.addEventListener("click", cleanup);
    overlay.addEventListener("click", overlayEvent => { if (overlayEvent.target === overlay) cleanup(); });
    overlay.append(close, clonedPreview);
    document.body.appendChild(overlay);
    document.addEventListener("keydown", onKeyDown, true);
    close.focus();
  }, true);
}

if (typeof window !== "undefined") installPrintProfilePreviewLightbox();

async function browserPrintFallback() {
  await new Promise<void>((resolve, reject) => {
    let settled = false;
    let timer = 0;
    const finish = () => {
      if (settled) return;
      settled = true;
      window.removeEventListener("afterprint", finish);
      if (timer) window.clearTimeout(timer);
      resolve();
    };
    window.addEventListener("afterprint", finish);
    timer = window.setTimeout(finish, 15000);
    try { window.print(); }
    catch (error) {
      window.removeEventListener("afterprint", finish);
      window.clearTimeout(timer);
      reject(error);
    }
  });
}

let preparingPrint = false;
async function withPreparedTarget<T>(settings: PrintSettings, modeClass: string, targetSelector: string, action: (normalized: PrintSettings, target: HTMLElement) => Promise<T>): Promise<T> {
  if (preparingPrint) throw new Error("printing-busy");
  preparingPrint = true;
  const normalized = normalizePrintSettings(settings);
  const root = document.documentElement;
  const previousProfile = root.dataset.printProfile;
  let target: HTMLElement | undefined;
  try {
    target = await waitForPrintTarget(targetSelector);
    target.classList.add("print-active-target");
    root.dataset.printProfile = normalized.profile;
    root.classList.add(modeClass);
    await waitForPrintAssets(target);
    if (!target.isConnected || document.querySelector(targetSelector) !== target) throw new Error("print-target-not-ready");
    return await action(normalized, target);
  } finally {
    target?.classList.remove("print-active-target");
    root.classList.remove(modeClass);
    if (previousProfile) root.dataset.printProfile = previousProfile;
    else delete root.dataset.printProfile;
    preparingPrint = false;
  }
}

async function printPreparedTarget(settings: PrintSettings, silent: boolean, modeClass: string, targetSelector: string): Promise<void> {
  await withPreparedTarget(settings, modeClass, targetSelector, async (normalized, target) => {
    if (window.alkarnaPrinting) {
      if (silent && modeClass === "print-document-mode" && !normalized.deviceName) throw new Error("printer-not-configured");
      const paperHeightMicrons = modeClass === "print-document-mode" ? thermalPaperHeightMicrons(normalized.profile, target) : undefined;
      const result = await window.alkarnaPrinting.print({ ...normalized, silent, ...(paperHeightMicrons ? { paperHeightMicrons } : {}) });
      if (!result.ok) throw new Error(result.error || "print-failed");
    } else {
      await browserPrintFallback();
    }
  });
}

async function savePreparedTargetPdf(settings: PrintSettings, modeClass: string, targetSelector: string, suggestedName: string): Promise<PrintResult> {
  return withPreparedTarget(settings, modeClass, targetSelector, async (normalized, target) => {
    if (!window.alkarnaPrinting?.pdf) return { ok: false, error: "pdf-export-desktop-only" };
    const paperHeightMicrons = modeClass === "print-document-mode" ? thermalPaperHeightMicrons(normalized.profile, target) : undefined;
    return window.alkarnaPrinting.pdf({ ...normalized, suggestedName, ...(paperHeightMicrons ? { paperHeightMicrons } : {}) });
  });
}

/**
 * Prints the already-rendered `.document-print-portal` using one shared lifecycle.
 * Automatic printing may be silent in Electron; browser fallback always uses the
 * browser/system dialog. Callers must save business data before invoking this.
 */
export async function printPreparedDocument(settings: PrintSettings, silent: boolean, targetSelector = ".document-print-portal"): Promise<void> {
  await printPreparedTarget(settings, silent, "print-document-mode", targetSelector);
}

/** Print the unsaved branding sample and only persist the Windows device/profile if the spool accepts it. */
export async function testPreparedDocument(settings: PrintSettings, targetSelector = INVOICE_PRINT_TARGETS.test): Promise<PrintSettings> {
  return withPreparedTarget(settings, "print-document-mode", targetSelector, async (normalized, target) => {
    if (!window.alkarnaPrinting?.test) throw new Error("print-test-unavailable");
    const paperHeightMicrons = thermalPaperHeightMicrons(normalized.profile, target);
    const result = await window.alkarnaPrinting.test({ ...normalized, ...(paperHeightMicrons ? { paperHeightMicrons } : {}) });
    if (!result.ok) throw new Error(result.error || "print-failed");
    return normalizePrintSettings(result.settings);
  });
}

/**
 * Reports are always A4 portrait. Preserve an explicitly configured A4 printer,
 * but do not route a report to a thermal printer merely because receipts use one.
 */
export async function printPreparedReport(): Promise<void> {
  const preferred = await loadPrintSettings();
  const settings: PrintSettings = { deviceName: preferred.profile === "a4" ? preferred.deviceName : null, profile: "a4" };
  await printPreparedTarget(settings, false, "print-report-mode", ".report-print-portal");
}

/** Print a dedicated A4 workspace portal (inventory, movement details, overview). */
export async function printPreparedWorkspace(): Promise<void> {
  const preferred = await loadPrintSettings();
  const settings: PrintSettings = { deviceName: preferred.profile === "a4" ? preferred.deviceName : null, profile: "a4" };
  await printPreparedTarget(settings, false, "print-workspace-mode", ".workspace-print-portal");
}

export async function savePreparedDocumentPdf(settings: PrintSettings, suggestedName: string, targetSelector = ".document-print-portal"): Promise<PrintResult> {
  return savePreparedTargetPdf(settings, "print-document-mode", targetSelector, suggestedName);
}

export async function savePreparedReportPdf(suggestedName: string): Promise<PrintResult> {
  const preferred = await loadPrintSettings();
  const settings: PrintSettings = { deviceName: preferred.profile === "a4" ? preferred.deviceName : null, profile: "a4" };
  return savePreparedTargetPdf(settings, "print-report-mode", ".report-print-portal", suggestedName);
}

export async function savePreparedWorkspacePdf(suggestedName: string): Promise<PrintResult> {
  const preferred = await loadPrintSettings();
  const settings: PrintSettings = { deviceName: preferred.profile === "a4" ? preferred.deviceName : null, profile: "a4" };
  return savePreparedTargetPdf(settings, "print-workspace-mode", ".workspace-print-portal", suggestedName);
}

export async function saveExcelFile(suggestedName: string, data: Uint8Array): Promise<PrintResult> {
  if (window.alkarnaPrinting?.saveExport) return window.alkarnaPrinting.saveExport({ format: "xlsx", suggestedName, data });
  const blob = new Blob([data as BlobPart], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
  const url = URL.createObjectURL(blob), anchor = document.createElement("a");
  anchor.href = url; anchor.download = suggestedName.toLowerCase().endsWith(".xlsx") ? suggestedName : `${suggestedName}.xlsx`; anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  return { ok: true };
}
