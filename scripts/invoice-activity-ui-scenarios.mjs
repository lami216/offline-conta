import assert from "node:assert/strict";
import { localShopDay } from "../lib/invoice-dates.ts";
import { displayDocumentNumber } from "../lib/document-sequences.ts";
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
  const fill = (selector, value) => evaluate(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});if(!e)throw Error('Missing '+${JSON.stringify(selector)});Object.getOwnPropertyDescriptor(e.tagName==='SELECT'?HTMLSelectElement.prototype:e.tagName==='TEXTAREA'?HTMLTextAreaElement.prototype:HTMLInputElement.prototype,'value').set.call(e,${JSON.stringify(String(value))});e.dispatchEvent(new Event('input',{bubbles:true}));e.dispatchEvent(new Event('change',{bubbles:true}))})()`);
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
  // The actual settings panel and invoice queue run with a deterministic mock
  // of the native bridge (the native IPC/spool lifecycle has its own tests).
  // This mock captures the real live portal and checks that a competing invoice
  // portal is excluded, without printing to a CI runner's physical printer.
  await evaluate(`(()=>{
    window.__priorInvoicePrinting=window.alkarnaPrinting;
    const mock=window.__invoicePrintMock={settings:{deviceName:null,profile:"a4"},calls:[],failTest:true,failPrint:false};
    const capture=(kind,options)=>{
      const targets=[...document.querySelectorAll(".document-print-portal.print-active-target")];
      const target=targets[0];
      const competing=[...document.querySelectorAll(".document-print-portal:not(.print-active-target)")];
      const header={ar:target?.querySelector('.invoice-header-ar strong')?.textContent,fr:target?.querySelector('.invoice-header-fr strong')?.textContent,dir:target?.querySelector('.invoice-header-languages')?.getAttribute('dir'),numbers:[...target.querySelectorAll('.invoice-payment-number')].map(node=>node.textContent),icons:[...target.querySelectorAll('.invoice-payment-icon')].map(img=>({embedded:img.src.startsWith('data:image/png;base64,'),name:img.alt}))};
      mock.calls.push({kind,options,count:targets.length,portal:target?.dataset.invoicePrint,text:target?.textContent,header,allOthersHidden:competing.every(portal=>getComputedStyle(portal).display==="none"),mode:document.documentElement.classList.contains("print-document-mode"),profile:document.documentElement.dataset.printProfile,dialog:!!document.querySelector('.output-choice-dialog')});
    };
    window.alkarnaPrinting={
      list:async()=>[{name:"QA-A4",displayName:"QA A4",isDefault:true},{name:"QA-Thermal-80",displayName:"QA Thermal 80"}],
      getSettings:async()=>({...mock.settings}),
      test:async options=>{capture("test",options);if(mock.failTest)return{ok:false,error:"print-failed"};mock.settings={deviceName:options.deviceName,profile:options.profile};return{ok:true,settings:{...mock.settings}}},
      print:async options=>{capture("invoice",options);return mock.failPrint?{ok:false,error:"printer-not-found"}:{ok:true}},
      pdf:async options=>{capture("pdf",options);return{ok:true}},
      saveExport:async()=>({ok:true})
    };
    const competing=document.createElement("div");competing.id="qa-competing-invoice-portal";competing.className="document-print-portal";competing.textContent="UNRELATED PORTAL";document.body.append(competing);
  })()`);
  const beforeBranding=(await query("/api/bootstrap")).branding;
  const beforeTestCount=await database.collection("documents").countDocuments();
  assert.equal(await evaluate('window.__smokeSetView("print-settings")'),true);
  await until(()=>evaluate('Boolean(document.querySelector(".print-settings-row select:enabled"))'),"ready invoice printer selector");
  await fill('.invoice-language-column input[lang="ar"]',"QA draft invoice header — not saved");
  await fill('.invoice-language-column input[lang="fr"]',"Magasin français QA");
  await fill('.invoice-address-input[lang="ar"]',"\u0646\u0648\u0627\u0643\u0634\u0648\u0637 - \u0627\u0644\u0639\u0646\u0648\u0627\u0646 \u0627\u0644\u0639\u0631\u0628\u064a");
  await fill('.invoice-address-input[lang="fr"]',"Nouakchott - Adresse francaise");
  await fill(".invoice-registration-input","RC-112233");
  await fill(".invoice-tax-input","NIF-443322");
  await fill('.invoice-identity-fields .business-settings-fields input[inputmode="tel"]',"3487900");
  await fill('.invoice-payment-number-line input',"44556677");
  await click('.invoice-payment-options label:nth-child(3) input');
  await click('.invoice-payment-options label:nth-child(4) input');
  const preview=await evaluate(`(()=>{const root=document.querySelector('.print-profile-preview.profile-a4');const ar=root.querySelector('.invoice-header-ar'),fr=root.querySelector('.invoice-header-fr');return {ar:ar.querySelector('strong')?.textContent,fr:fr.querySelector('strong')?.textContent,arLeft:ar.getBoundingClientRect().left,frLeft:fr.getBoundingClientRect().left}})()`);
  assert.equal(preview.ar,"QA draft invoice header — not saved");assert.equal(preview.fr,"Magasin français QA");assert(preview.arLeft>preview.frLeft,"Arabic name stays on the right of the French name");
  // Identity is bilingual even when the UI language changes. Identifiers are entered once,
  // and each language column prints its own labels; only logo/phone/payments are central.
  const identityLayout=await evaluate("(()=>{const sheet=document.querySelector('.print-profile-preview.profile-a4 .official-record-sheet'),header=sheet.querySelector('.official-record-header'),heading=sheet.querySelector('.official-record-document-heading'),root=header.querySelector('.invoice-header-languages'),ar=root.querySelector('.invoice-header-ar'),fr=root.querySelector('.invoice-header-fr'),center=root.querySelector('.invoice-header-center'),payments=root.querySelector('.invoice-payment-groups');const side=node=>({address:node.querySelector('.invoice-header-address')?.textContent,registration:node.querySelector('[data-registration-field=\"commercial\"]')?.textContent,tax:node.querySelector('[data-registration-field=\"tax\"]')?.textContent,box:node.getBoundingClientRect().toJSON(),font:getComputedStyle(node.querySelector('strong')).fontFamily});return {ar:side(ar),fr:side(fr),centerBox:center.getBoundingClientRect().toJSON(),paymentBox:payments.getBoundingClientRect().toJSON(),paymentCount:payments.querySelectorAll('.invoice-payment-number').length,centerHasSideData:!!center.querySelector('.invoice-header-address,.invoice-header-registration'),sidePayments:!!root.querySelector('.invoice-header-ar .invoice-payment-groups,.invoice-header-fr .invoice-payment-groups'),phoneSize:parseFloat(getComputedStyle(center.querySelector('.invoice-header-phone')).fontSize),paymentSize:parseFloat(getComputedStyle(payments.querySelector('.invoice-payment-number')).fontSize),headingAfterHeader:header.nextElementSibling===heading&&heading.getBoundingClientRect().top>=header.getBoundingClientRect().bottom-1,titleInsideHeader:!!header.querySelector('.official-record-document-heading,h1'),divider:parseFloat(getComputedStyle(header).borderBottomWidth),legacyFontControls:!!document.querySelector('.branding-fields select option[value=\"times-new-roman\"],.branding-fields select option[value=\"tahoma\"]')}})()");
  assert.equal(identityLayout.ar.address,"\u0646\u0648\u0627\u0643\u0634\u0648\u0637 - \u0627\u0644\u0639\u0646\u0648\u0627\u0646 \u0627\u0644\u0639\u0631\u0628\u064a");
  assert.equal(identityLayout.fr.address,"Nouakchott - Adresse francaise");
  for(const side of [identityLayout.ar,identityLayout.fr]){assert(side.registration?.includes("RC-112233"));assert(side.tax?.includes("NIF-443322"))}
  assert.notEqual(identityLayout.ar.registration,identityLayout.fr.registration);
  assert.notEqual(identityLayout.ar.tax,identityLayout.fr.tax);
  assert(!identityLayout.centerHasSideData&&!identityLayout.sidePayments);
  assert.equal(identityLayout.paymentCount,1);
  assert(identityLayout.fr.box.right<=identityLayout.centerBox.left+1&&identityLayout.centerBox.right<=identityLayout.ar.box.left+1,"The three header columns do not overlap");
  assert(/Times New Roman/i.test(identityLayout.fr.font),"Fixed French font");
  assert(/Traditional Arabic|Tahoma|Arial/i.test(identityLayout.ar.font),"Fixed Arabic font");
  assert(identityLayout.phoneSize>12,"The main phone is bigger than the old 12px style");
  assert(identityLayout.paymentSize>11,"Payment number is bigger than the old 11px style");
  assert(identityLayout.headingAfterHeader&&!identityLayout.titleInsideHeader&&identityLayout.divider>0,"Invoice title and date sit below the business-header divider");
  assert(identityLayout.paymentBox.top>=identityLayout.centerBox.bottom-1,"Payment numbers occupy a separate row below the center phone/logo");
  assert(!identityLayout.legacyFontControls,"Font family, size and weight are not manually configurable");
  await fill(".print-settings-row select","QA-Thermal-80");
  await click(".print-profile-card:has(.profile-thermal80)");
  const testButton=".print-settings-actions button";
  await click(testButton);
  await until(()=>evaluate('window.__invoicePrintMock.calls.length===1 && !document.querySelector(".print-settings-actions button")?.disabled'),"failed test finishes");
  assert.deepEqual(await evaluate('window.__invoicePrintMock.settings'),{deviceName:null,profile:"a4"},"A failed test must not save the new printer");
  await evaluate('window.__invoicePrintMock.failTest=false');
  await click(testButton);
  await until(()=>evaluate('window.__invoicePrintMock.calls.length===2 && !!document.querySelector(".print-settings-message.success")'),"successful test saved printer settings");
  const trials=await evaluate('window.__invoicePrintMock.calls');
  for(const trial of trials){
    assert.equal(trial.kind,"test");assert.equal(trial.portal,"test");assert.equal(trial.count,1);assert(trial.allOthersHidden&&trial.mode&&!trial.dialog);
    assert.equal(trial.profile,"thermal80");assert.equal(trial.options.deviceName,"QA-Thermal-80");
    assert(trial.options.paperHeightMicrons>=50000,"Thermal paper height is measured from the selected target");
    assert(trial.text.includes("QA draft invoice header — not saved"));assert(trial.text.includes("غير محاسبية"));
    assert.equal(trial.header.ar,"QA draft invoice header — not saved");assert.equal(trial.header.fr,"Magasin français QA");assert.equal(trial.header.dir,"ltr");
    assert.deepEqual(trial.header.numbers,["44556677"]);assert.equal(trial.header.icons.length,2);assert(trial.header.icons.every(icon=>icon.embedded&&icon.name));
    assert(!trial.text.includes("UNRELATED PORTAL"));
  }
  assert.deepEqual(await evaluate('window.__invoicePrintMock.settings'),{deviceName:"QA-Thermal-80",profile:"thermal80"});
  assert.equal(await database.collection("documents").countDocuments(),beforeTestCount,"Trial prints are not financial transactions");
  assert.deepEqual((await query("/api/bootstrap")).branding,beforeBranding,"Test prints do not save a draft business header");
  await screenshot("invoice-print-settings-ar",1280);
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
    const beforePrint=await evaluate('window.__invoicePrintMock.calls.length');
    await click(workspace+" .print-toggle");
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
    await until(()=>evaluate(`window.__invoicePrintMock.calls.length===${beforePrint+1} && !document.querySelector('.document-print-portal[data-invoice-print="auto"]')`),kind+" immediate native print completes");
    const printed=await evaluate('window.__invoicePrintMock.calls.at(-1)');
    assert.equal(printed.kind,"invoice");assert.equal(printed.portal,"auto");assert.equal(printed.count,1);assert(printed.allOthersHidden&&printed.mode&&!printed.dialog);
    assert.equal(printed.options.silent,true);assert.equal(printed.options.deviceName,"QA-Thermal-80");assert.equal(printed.options.profile,"thermal80");
    assert(printed.text.includes(displayDocumentNumber(stored[kind])));assert(printed.text.includes(productName));
    assert(!printed.text.includes("QA draft invoice header — not saved"),"Ordinary invoices use saved branding");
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
  // Re-open the purchase from actual Records, then print directly: no output
  // choice, no duplicate, and the exact saved invoice is targeted.
  await evaluate('window.__smokeNotesReadMode=true');
  assert.equal(await evaluate('window.__smokeSetView("records")'),true);
  await until(()=>evaluate('Boolean(document.querySelector(".records-kind-filter"))'),"records ready for reprinting");
  await click(".records-filters .compact-date-range button:last-child");
  await fill(".records-kind-filter","purchase");
  await fill('.records-filters input:not([type=date])',stored.purchase.number);
  const purchaseRef=displayDocumentNumber(stored.purchase);
  const recordRow=`[...document.querySelectorAll('.records-workspace .recent-table tbody tr')].find(row=>row.children[2]?.textContent.trim()===${JSON.stringify(purchaseRef)})`;
  await until(()=>evaluate(`Boolean(${recordRow})`),"exact saved purchase in Records");
  await evaluate(`(${recordRow}).click()`);
  await until(()=>evaluate('Boolean(document.querySelector(\'[data-invoice-output="print"]\'))'),"invoice viewer");
  const reprintCount=await evaluate('window.__invoicePrintMock.calls.length');
  await click('[data-invoice-output="print"]');
  await until(()=>evaluate(`window.__invoicePrintMock.calls.length===${reprintCount+1} && !document.querySelector('[data-invoice-output="print"]')?.disabled`),"direct reprint finishes");
  const printed=await evaluate('window.__invoicePrintMock.calls.at(-1)');
  assert.equal(printed.portal,"detail");assert.equal(printed.count,1);assert(printed.allOthersHidden&&printed.mode&&!printed.dialog&&printed.options.silent);assert(printed.text.includes(purchaseRef));
  // Missing configured device must not silently invoke Windows/default printer.
  await evaluate('window.__invoicePrintMock.settings={deviceName:null,profile:"a4"};window.__smokePrintNotice=""');
  await click('[data-invoice-output="print"]');
  await until(()=>evaluate('window.__smokePrintNotice?.includes("طباعة تجريبية") && !document.querySelector(\'[data-invoice-output="print"]\')?.disabled'),"missing-printer guidance");
  assert.equal(await evaluate('window.__invoicePrintMock.calls.length'),reprintCount+1);
  await click('[data-invoice-output="export"]');
  await until(()=>evaluate('document.querySelectorAll(".output-choice-card").length===2'),"PDF and Excel remain available separately");
  await click(".output-choice-grid button:first-child");
  await until(()=>evaluate(`window.__invoicePrintMock.calls.length===${reprintCount+2} && !document.querySelector('[data-invoice-output="print"]')?.disabled`),"separate PDF export");
  assert.equal(await evaluate('window.__invoicePrintMock.calls.at(-1).kind'),"pdf");
  await click(".official-document-toolbar button.back");
  await evaluate('window.alkarnaPrinting=window.__priorInvoicePrinting;delete window.__priorInvoicePrinting;delete window.__invoicePrintMock;document.querySelector("#qa-competing-invoice-portal")?.remove();window.__smokeNotesReadMode=false;delete window.__smokePrintNotice');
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
  return { invoiceIds: [stored.purchase.id, stored.sale.id], paymentReference: short, activityCount: affected.length, layouts, printing: {failedTestPreservesSettings:true, successfulTestUsesUnsavedHeader:true, testCreatesNoRecords:true, autoSaleAndPurchase:true, directHistoryReprint:true, exactPortal:true, missingPrinterBlocked:true, pdfExcelSeparate:true} };
}
