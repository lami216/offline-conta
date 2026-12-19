import assert from "node:assert/strict";
import { localShopDay } from "../lib/invoice-dates.ts";
import { captureControlLayouts } from "./ui-control-bounds.mjs";

export async function runInvoiceActivityScenarios({ cdp, origin, command, database, screenshot }) {
  assert.equal(process.env.CI, "true");
  assert.equal(process.env.GITHUB_ACTIONS, "true");
  assert.equal(process.platform, "win32");
  const evaluate = code => cdp.evaluate(code);
  const query = async path => {
    const result = await fetch(origin + path);
    const json = await result.json();
    assert.equal(result.status, 200, JSON.stringify(json));
    return json;
  };
  async function until(check, label) {
    const end = Date.now() + 25000;
    while (Date.now() < end) {
      if (await check()) return;
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    throw Error("Timed out waiting for " + label);
  }
  const click = selector => evaluate(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});if(!e||e.disabled)throw Error('Unavailable '+${JSON.stringify(selector)});e.click()})()`);
  const fill = (selector, value) => evaluate(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});if(!e)throw Error('Missing '+${JSON.stringify(selector)});Object.getOwnPropertyDescriptor(e.tagName==='SELECT'?HTMLSelectElement.prototype:HTMLInputElement.prototype,'value').set.call(e,${JSON.stringify(String(value))});e.dispatchEvent(new Event('input',{bubbles:true}));e.dispatchEvent(new Event('change',{bubbles:true}))})()`);
  async function choose(selector, label) {
    await click(selector);
    await until(() => evaluate(`[...document.querySelectorAll('.combobox-popover [role=option]')].some(e=>e.title===${JSON.stringify(label)})`), label);
    await evaluate(`[...document.querySelectorAll('.combobox-popover [role=option]')].find(e=>e.title===${JSON.stringify(label)}).dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,cancelable:true}))`);
  }

  const data = await query("/api/bootstrap");
  const warehouse = data.warehouses.find(row => !row.isArchived && row.isSalesDefault);
  assert(warehouse);
  const partyName = "تاجر فحص التاريخ المحتسب", productName = "منتج فحص التاريخ المحتسب";
  const partyId = await command({ type: "trader.create", name: partyName, phone: "00007913" });
  const barcode="7300468122357";
  const productId = await command({ type: "product.create", name: productName, barcode, piecePrice: 25 });
  const dates = { purchase: "2025-10-10", sale: "2025-10-11" }, stored = {};
  const corrected = { purchase: "2025-10-09", sale: "2025-10-12" };
  const printedDay = (day, locale = "ar") => new Intl.DateTimeFormat(locale + "-MR-u-nu-latn", {
    day: "numeric", month: "long", year: "numeric", timeZone: "UTC",
  }).format(new Date(day));
  function verifyChange(text, previous, corrected, label) {
    const lines = text.split("\n");
    const first = lines.findIndex(line => line.includes(previous));
    assert(first >= 0 && lines[first + 1]?.includes(corrected), label + " shows previous and corrected days on successive lines");
  }
  let layouts;
  await evaluate('window.__smokeNotesReadMode=false;window.__smokeSetLocale("ar")');
  for (const kind of ["purchase", "sale"]) {
    // Simulate a draft left by an earlier version with a different day selected.
    await evaluate(`sessionStorage.setItem("conta:${kind}-business-date",JSON.stringify("2021-01-01"))`);
    const workspace = kind === "sale" ? ".pos-workspace" : ".purchase-workspace";
    assert.equal(await evaluate(`window.__smokeSetView(${JSON.stringify(kind)})`), true);
    await until(() => evaluate(`Boolean(document.querySelector(${JSON.stringify(workspace)}))`), kind);
    if (kind === "purchase") await choose(workspace + " .purchase-details > label .combobox-trigger", warehouse.name);
    await fill(workspace + ' .search-panel input[aria-label="بحث المنتج"]', productName);
    await until(() => evaluate(`Boolean(document.getElementById(${JSON.stringify("product-result-" + productId)}))`), "product search");
    await evaluate(`document.getElementById(${JSON.stringify("product-result-" + productId)}).click()`);
    const row = workspace + " .invoice-table tbody tr:not(.invoice-empty-row)";
    await until(() => evaluate(`Boolean(document.querySelector(${JSON.stringify(row)}))`), "product in invoice");
    await fill(row + " td:nth-child(2) input", kind === "purchase" ? 2 : 1);
    await fill(row + " td:nth-child(3) input", kind === "purchase" ? 10 : 25);
    assert(await evaluate(`Boolean(document.querySelector(${JSON.stringify(workspace + " .workspace-checkout .invoice-accounting-date")}))`), "Accounting date belongs with payment controls");
    assert.equal(await evaluate(`document.querySelector(${JSON.stringify(workspace+" .invoice-accounting-date input")}).value`),localShopDay());
    await fill(workspace + " .invoice-accounting-date input", dates[kind]);
    await fill(workspace + " .workspace-checkout .payment-account-select", "note");
    assert(await evaluate(`Boolean(document.querySelector(${JSON.stringify(workspace + " .p2-party[data-required=true]") }))`), "Debt requires a party");
    await choose(workspace + (kind === "sale" ? " .pos-customer-compact" : " .purchase-supplier") + " .combobox-trigger", partyName + " (تاجر)");
    if (kind === "sale") layouts = await captureControlLayouts({ cdp, screenshot, scope: workspace + " .invoice-editor-toolbar", name: "invoice-accounting-date-ar", widths: [1280, 760, 480] });
    const started = Date.now();
    await click(workspace + " .checkout-footer button.primary.wide");
    await until(() => evaluate('Boolean(document.querySelector(".app-confirm-actions button.warn"))'), "different accounting date warning");
    assert((await evaluate('document.querySelector(".app-confirm-dialog").textContent')).includes(printedDay(dates[kind])));
    await click(".app-confirm-actions button.warn");
    await until(async () => {
      stored[kind] = (await database.collection("documents").find({ kind, status: "posted", partyId }).toArray()).find(item => item.lines?.some(line => line.productId === productId));
      return stored[kind] && await evaluate('!window.__payrollBusy');
    }, kind + " persisted");
    assert.equal(stored[kind].businessDate, dates[kind]);
    assert.equal(stored[kind].recordedAt, stored[kind].occurredAt);
    assert(Date.parse(stored[kind].recordedAt) >= started, "Real event time is the actual save time");
    const receipt = await query("/api/reports?type=" + (kind === "sale" ? "sales" : "purchases") + "&from=" + dates[kind] + "&to=" + dates[kind] + "&productId=" + productId);
    assert(receipt.rows.some(row => row.documentId === stored[kind].id));

    // Open an already saved invoice through its history row, not the draft or a direct command.
    const original = stored[kind];
    const dayField = workspace + " .invoice-accounting-date input";
    const dateValue = () => evaluate(`document.querySelector(${JSON.stringify(dayField)})?.value`);
    const waitNewDraft = () => until(async () => await evaluate(`!window.__payrollBusy && !document.querySelector(${JSON.stringify(row)})`) && await dateValue() === localShopDay(), kind + " resets to today's date");
    await waitNewDraft();
    await click(workspace + " .quick-invoice-head button[aria-pressed]");
    const savedRow = `[...document.querySelectorAll(${JSON.stringify(workspace + " .quick-invoice-list tbody tr")})].find(r => r.children[0]?.textContent.trim() === ${JSON.stringify(String(original.sequence ?? original.number))})`;
    await until(() => evaluate(`Boolean(${savedRow})`),kind + " saved row");
    await evaluate(`(${savedRow}).click()`);
    await until(() => evaluate(`Boolean(document.querySelector(${JSON.stringify(row)}))`),kind + " editable saved invoice");
    assert.equal(await dateValue(), dates[kind]);
    assert(await evaluate(`document.querySelector(${JSON.stringify(dayField)}).matches(":enabled:not([readonly])")`));
    const scanner = workspace + " .scanner-switch";
    if (await evaluate(`document.querySelector(${JSON.stringify(scanner)}).getAttribute("aria-pressed")!=="true"`)) await click(scanner);
    await until(() => evaluate(`document.querySelector(${JSON.stringify(scanner)}).getAttribute("aria-pressed")==="true"`),"scanner active");
    const quantity = () => evaluate(`document.querySelector(${JSON.stringify(row+" td:nth-child(2) input")}).value`);
    const previousQuantity = await quantity();
    await fill(dayField, corrected[kind]);
    await click(workspace + " .checkout-footer button.primary.wide");
    await until(() => evaluate('Boolean(document.querySelector(".app-confirm-actions button.warn"))'), kind + " date correction confirmation");
    const warning = await evaluate('document.querySelector(".app-confirm-dialog p").innerText');
    verifyChange(warning, printedDay(dates[kind]), printedDay(corrected[kind]), "Confirmation");
    await until(() => evaluate('document.activeElement === document.querySelector(".app-confirm-actions button.soft")'), "a stray Enter safely cancels");
    const prevented = await evaluate(`(()=>{
      const button=document.querySelector(".app-confirm-actions button.warn");
      button.focus();
      for (const key of "${barcode}") button.dispatchEvent(new KeyboardEvent("keydown",{key,bubbles:true,cancelable:true}));
      return !button.dispatchEvent(new KeyboardEvent("keydown",{key:"Enter",bubbles:true,cancelable:true}));
    })()`);
    assert(prevented, "a scan cannot confirm a date");
    await click(".app-confirm-actions button.soft");
    await until(() => evaluate('!document.querySelector(".app-confirm-dialog") && !window.__payrollBusy'), "cancel date review");
    assert.equal(await dateValue(), corrected[kind]);
    assert.equal(await quantity(),previousQuantity,"a scan during review leaves quantities unchanged");
    assert.deepEqual(await database.collection("documents").findOne({id:original.id}),original, "Cancel preserves the original invoice");
    await click(workspace + " .checkout-footer button.primary.wide");
    await until(() => evaluate('Boolean(document.querySelector(".app-confirm-actions button.warn"))'), "confirm explicitly after cancellation");
    await screenshot("invoice-date-correction-" + kind + "-ar", 1280);
    await click(".app-confirm-actions button.warn");
    await waitNewDraft();
    const edited = await database.collection("documents").findOne({ id: original.id });
    assert.equal(edited.businessDate, corrected[kind]);
    for (const key of ["number", "sequence", "occurredAt", "recordedAt", "createdAt", "total", "paidTotal", "dueTotal"]) {
      assert.equal(edited[key], original[key], kind + " date-only edit preserves " + key);
    }
    for (const day of [dates[kind], corrected[kind]]) {
      const report = await query("/api/reports?type=" + (kind === "sale" ? "sales" : "purchases") + "&from=" + day + "&to=" + day + "&productId=" + productId);
      assert.equal(report.rows.some(item => item.documentId === original.id), day === corrected[kind], "Report respects corrected " + kind + " date");
    }
  }
  assert.equal(stored.sale.lines[0].costAtSale, 10);
  assert.equal((await database.collection("products").findOne({ id: productId })).stocks[warehouse.id], 1);
  const paymentId = await command({type:"party-cash.post",partyId,partyType:"trader",direction:"receive",amount:5,paymentMethod:"cash",note:"بيان اختبار السجل"});
  const payment = await database.collection("documents").findOne({ id: paymentId });
  assert.equal(payment.voucherPrefix, "PT");
  const short = payment.voucherPrefix + payment.voucherSequence;
  for (const reference of [short, payment.number]) {
    assert((await query("/api/history?resource=documents&q=" + encodeURIComponent(reference))).rows.some(row => row.id === paymentId));
  }
  await command({type:"sale.update",documentId:stored.sale.id,warehouseId:warehouse.id,partyId,paymentMethod:"note",lines:[{productId,quantity:1,piecePrice:27}]});
  assert.equal((await database.collection("documents").findOne({id:stored.sale.id})).businessDate, corrected.sale, "An ordinary edit must keep the corrected day");
  await command({type:"sale.void",documentId:stored.sale.id});
  assert.equal((await database.collection("products").findOne({ id: productId })).stocks[warehouse.id], 2);
  const startDay = localShopDay(new Date(stored.purchase.recordedAt));
  const journal = await query("/api/activity?from=" + startDay + "&to=" + localShopDay() + "&search=" + encodeURIComponent(partyName) + "&pageSize=100");
  const affected = journal.rows.filter(row => row.entityId === stored.sale.id);
  assert.deepEqual(affected.map(row => row.action).sort(), ["sale.post","sale.update","sale.update","sale.void"]);
  const updates = affected.filter(row => row.action === "sale.update").map(row => row.changes.find(change => change.entityId === stored.sale.id));
  const dateOnly = updates.find(change => change.before.businessDate !== change.after.businessDate);
  assert.deepEqual([dateOnly.before.businessDate, dateOnly.after.businessDate], [dates.sale, corrected.sale]);
  const updated = updates.find(change => change.after.total === 27);
  assert.equal(updated.before.total, 25);
  assert.equal(updated.after.total, 27);
  assert((await query("/api/activity?search=" + short)).rows.some(row => row.entityId === paymentId && row.reference === short));
  assert(!(await query("/api/activity?from=" + dates.sale + "&to=" + dates.sale)).rows.some(row => row.entityId === stored.sale.id));
  assert(!(await query("/api/activity?scope=changes&search=" + short)).rows.some(row => row.entityId === paymentId));
  await command({type:"party-cash.update",documentId:paymentId,direction:"receive",amount:6,paymentMethod:"cash",note:"بيان اختبار السجل"});
  assert.equal(await evaluate('window.__smokeSetView("activity-report")'), true);
  await until(() => evaluate('Boolean(document.querySelector(".activity-workspace input[type=search]"))'), "journal filters");
  // Keep activity visible even when the test crosses local midnight.
  await fill('.activity-filters input[type=date]', startDay);
  await fill('.activity-workspace input[type=search]', short);
  await evaluate('document.querySelector(".activity-filters").requestSubmit()');
  await until(() => evaluate(`document.querySelector(".activity-results tbody")?.textContent.includes(${JSON.stringify(short)})`), "short number in actual journal");
  await click(".activity-results tbody button");
  await until(() => evaluate('Boolean(document.querySelector("dialog.activity-detail[open]"))'), "activity details");
  assert.match(await evaluate('document.querySelector("dialog.activity-detail").textContent'), /بيان اختبار السجل/);
  layouts.push(...await captureControlLayouts({ cdp, screenshot, scope: "dialog.activity-detail", name: "activity-detail-ar", widths: [480] }));
  await click("dialog.activity-detail .activity-detail-heading button");
  await until(() => evaluate('!document.querySelector("dialog.activity-detail")'), "previous voucher detail to unmount");
  const exportButton = ".activity-filter-actions button:last-child";
  await until(() => evaluate("!document.querySelector('.activity-filter-actions button:last-child')?.disabled"), "journal output ready");
  await evaluate("(()=>{window.__journalPrevPrinting=window.alkarnaPrinting;window.__journalOutput=null;const capture=async kind=>{const portal=document.querySelector('.report-print-portal');if(!portal)throw Error('Missing journal print data');window.__journalOutput={kind,rows:[...portal.querySelectorAll('tbody tr')].map(row=>row.innerText)};return{ok:true}};window.alkarnaPrinting={getSettings:async()=>({deviceName:null,profile:'a4'}),print:()=>capture('printer'),pdf:()=>capture('pdf'),saveExport:async ({data,format})=>{window.__journalOutput={kind:'excel',text:new TextDecoder().decode(data),format};return{ok:true}}}})()");
  try {
    for (const [index, kind] of ["printer", "pdf", "excel"].entries()) {
      await evaluate("window.__journalOutput=null");
      await click(exportButton);
      await until(() => evaluate('Boolean(document.querySelector(".output-choice-dialog"))'), "journal output choice");
      await click(".output-choice-card:nth-child(" + (index + 1) + ")");
      await until(() => evaluate('Boolean(window.__journalOutput)'), "journal " + kind);
      const exported = await evaluate("window.__journalOutput");
      assert.equal(exported.kind, kind);
      if (kind === "excel") {
        assert.equal(exported.format, "xlsx");
        assert(exported.text.includes(short) && exported.text.includes("بيان اختبار السجل"));
      } else {
        assert.equal(exported.rows.length, 1, "Output keeps the filtered scope");
        assert(exported.rows[0].includes(short));
      }
      await until(() => evaluate("!document.querySelector('.activity-filter-actions button:last-child')?.disabled"), "finished journal " + kind);
    }
  } finally {
    await evaluate("window.alkarnaPrinting=window.__journalPrevPrinting;delete window.__journalPrevPrinting;delete window.__journalOutput");
  }
  const searchJournal = async term => {
    await fill('.activity-filters label:nth-child(2) input[type=date]', localShopDay());
    await fill('.activity-workspace input[type=search]', term);
    await evaluate('document.querySelector(".activity-filters").requestSubmit()');
    await until(() => evaluate(`document.querySelector('.activity-results[aria-busy="false"] tbody')?.textContent.includes(${JSON.stringify(term)})`), "journal rows for " + term);
  };
  const openJournalRow = async (action, oldDate = "") => {
    const selector = '.activity-results tbody [data-activity-action="' + action + '"]';
    const journalRow = `[...document.querySelectorAll(${JSON.stringify(selector)})].find(r => r.children[4]?.textContent.includes(${JSON.stringify(oldDate)}))`;
    await until(() => evaluate(`Boolean(${journalRow})`), action + " row " + oldDate);
    const summary = await evaluate(`(${journalRow}).children[4].innerText`);
    await evaluate(`(${journalRow}).querySelector("button").click()`);
    await until(() => evaluate('Boolean(document.querySelector("dialog.activity-detail[open]"))'), action + " detail");
    return summary;
  };
  const detailsText = selector => evaluate(`document.querySelector(${JSON.stringify("dialog.activity-detail " + selector)})?.textContent ?? ""`);
  const closeDetails = async () => {
    await click("dialog.activity-detail .activity-detail-heading button");
    // HTMLDialogElement.close queues a close event. Wait for React's onClose
    // to unmount the old dialog before clicking another invoice's detail row.
    await until(() => evaluate('!document.querySelector("dialog.activity-detail")'), "previous journal detail to unmount");
  };
  await searchJournal(partyName);
  for (const kind of ["purchase","sale"]) {
    const oldDay = printedDay(dates[kind]), newDay = printedDay(corrected[kind]);
    const summary = await openJournalRow(kind + ".update", oldDay);
    verifyChange(summary, oldDay, newDay, kind + " journal");
    const change = await evaluate(`[...document.querySelectorAll("dialog.activity-detail .activity-date-change bdi")].map(node => [node.textContent, node.getBoundingClientRect().top])`);
    assert.deepEqual(change.map(item => item[0]), [oldDay, newDay]);
    assert(change[1][1] > change[0][1], "Corrected day is below original day");
    await screenshot("activity-date-correction-" + kind + "-ar", 1280);
    await closeDetails();
  }
  await openJournalRow("sale.update");
  assert.match(await detailsText(".activity-invoice-lines"), new RegExp(productName));
  assert.match(await detailsText(".activity-document-totals"), /27/);
  const changedInvoice = await detailsText(".activity-change-list");
  assert.match(changedInvoice, /25/);
  assert.match(changedInvoice, /27/);
  layouts.push(...await captureControlLayouts({ cdp, screenshot, scope: "dialog.activity-detail", name: "activity-invoice-detail-ar", widths: [1280, 480] }));
  await closeDetails();
  await openJournalRow("sale.void");
  assert.match(await detailsText(".activity-invoice-lines"), new RegExp(productName));
  assert(await detailsText(".activity-void-status"), "The cancellation annotation belongs to the recorded event");
  await closeDetails();
  await command({type:"party-cash.update",documentId:paymentId,direction:"receive",amount:8,paymentMethod:"cash",note:"تغيير مبلغ القبض التجريبي"});
  await searchJournal("تغيير مبلغ القبض التجريبي");
  await openJournalRow("party-cash.update");
  assert.match(await detailsText(".activity-detail-facts"), /تغيير مبلغ القبض التجريبي/);
  const changedPayment = await detailsText(".activity-change-list");
  assert.match(changedPayment, /6/);
  assert.match(changedPayment, /8/);
  await closeDetails();
  layouts.push(...await captureControlLayouts({ cdp, screenshot, scope: ".activity-filters", name: "activity-report-ar", widths: [1280, 760, 480] }));
  await evaluate('window.__smokeSetLocale("fr")');
  await until(() => evaluate('document.querySelector(".activity-results legend")?.textContent==="Journal des modifications"'), "French journal");
  await searchJournal(partyName);
  const previousFr = printedDay(dates.purchase, "fr"), correctedFr = printedDay(corrected.purchase, "fr");
  verifyChange(await openJournalRow("purchase.update", previousFr), previousFr, correctedFr, "French journal");
  assert.equal(await detailsText(".activity-date-change > span:last-child bdi"), correctedFr);
  await closeDetails();
  layouts.push(...await captureControlLayouts({ cdp, screenshot, scope: ".activity-filters", name: "activity-report-fr", widths: [1280, 480] }));
  await evaluate('window.__smokeSetLocale("ar")');
  return { invoiceIds: [stored.purchase.id, stored.sale.id], paymentReference: short, activityCount: affected.length, layouts };
}
