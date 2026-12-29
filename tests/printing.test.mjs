import test from "node:test";import assert from "node:assert/strict";import {readFileSync} from "node:fs";
import {createHash} from "node:crypto";
import nativePrinting from "../desktop/printing.cjs";
const {makePrintOptions,trustedPrintingSender}=nativePrinting;
const native=readFileSync(new URL("../desktop/printing.cjs",import.meta.url),"utf8"),headerSettings=readFileSync(new URL("../app/invoice-header-settings.tsx",import.meta.url),"utf8");
const app=readFileSync(new URL("../app/conta-app.tsx",import.meta.url),"utf8"),printing=readFileSync(new URL("../app/printing.ts",import.meta.url),"utf8"),xlsx=readFileSync(new URL("../app/xlsx-export.ts",import.meta.url),"utf8"),css=readFileSync(new URL("../app/printing.css",import.meta.url),"utf8"),globals=readFileSync(new URL("../app/globals.css",import.meta.url),"utf8"),main=readFileSync(new URL("../desktop/main.cjs",import.meta.url),"utf8"),preload=readFileSync(new URL("../desktop/preload.cjs",import.meta.url),"utf8"),pkg=JSON.parse(readFileSync(new URL("../package.json",import.meta.url),"utf8"));
test("printing supports one invoice source with three profiles",()=>{for(const profile of ["a4","thermal80","thermal58"])assert.match(printing,new RegExp(`\\"${profile}\\"`));assert.match(app,/function OfficialRecordSheet/);assert.match(app,/data-label=\{presentation\.columns/);assert.match(css,/data-print-profile="thermal80"/);assert.match(css,/data-print-profile="thermal58"/);assert.match(css,/data-print-profile="a4"/)});
test("desktop printing bridge is narrow and packaged",()=>{
  for(const channel of ["alkarna:printing:list","alkarna:printing:get-settings","alkarna:printing:set-settings","alkarna:printing:print","alkarna:printing:test"]){
    assert.ok(native.includes(channel));assert.ok(preload.includes(channel));
  }
  assert.match(main,/require\(['"]\.\/printing\.cjs['"]\)/);
  assert.match(main,/registerPrintingHandlers\(\{ipcMain,service:printingService,getWindow:\(\)=>window,getOrigin:\(\)=>serverUrl/);
  assert.match(native,/sender\.getPrintersAsync\(\)/);
  assert.match(native,/sender\.print\(options,/);
  assert.match(native,/silent,\s*printBackground:\s*true/);
  for(const path of ["desktop/preload.cjs","desktop/printing.cjs"])assert.ok(pkg.build.fileOptions.files.includes(path),path);
  assert.doesNotMatch(preload,/require\(['"](?:node:fs|child_process|node:child_process)/);
  assert.doesNotMatch(preload,/ipcRenderer\.(?:send|sendSync|on)\(/);
  assert.match(native,/if \(!trusted\(event\)\)/);
  const mainFrame={url:"http://127.0.0.1:43210"},sender={mainFrame},owner={webContents:sender,isDestroyed:()=>false},origin=mainFrame.url;
  assert.equal(trustedPrintingSender({sender,senderFrame:mainFrame},owner,origin),true);
  assert.equal(trustedPrintingSender({sender,senderFrame:{url:origin}},owner,origin),false);
  assert.equal(trustedPrintingSender({sender:{mainFrame},senderFrame:mainFrame},owner,origin),false);
  assert.equal(trustedPrintingSender({sender,senderFrame:mainFrame},owner,"http://127.0.0.1:12345"),false);
});
test("automatic printing no longer removes print mode immediately",()=>{
  assert.match(app,/printPreparedDocument\(await loadPrintSettings\(\),\s*true,\s*INVOICE_PRINT_TARGETS\.auto\)/);
  assert.doesNotMatch(app,/window\.print\(\);\s*root\.classList\.remove\("print-document-mode"\)/);
  assert.match(printing,/document\.fonts\?\.ready/);
  assert.match(printing,/image\.decode\(\)/);
  assert.match(printing,/afterprint/);
  assert.match(printing,/querySelectorAll<HTMLElement>\(targetSelector\)[\s\S]*targets\.length !== 1/);
  const prepared=printing.slice(printing.indexOf("async function withPreparedTarget"),printing.indexOf("async function printPreparedTarget"));
  assert.match(prepared,/target\.classList\.add\("print-active-target"\)[\s\S]*root\.classList\.add\(modeClass\)[\s\S]*await waitForPrintAssets\(target\)[\s\S]*return await action\(normalized, target\)[\s\S]*finally[\s\S]*target\?\.classList\.remove\("print-active-target"\)[\s\S]*root\.classList\.remove\(modeClass\)/);
  assert.match(css,/body>\.document-print-portal:not\(\.print-active-target\)\{display:none!important\}/);
});
test("general settings exposes printer, three previews and test print",()=>{
  assert.match(app,/function PrintSettingsPanel/);assert.match(app,/PRINT_PROFILES\.map/);
  assert.match(app,/PrintSettingsPanel branding=\{branding\}/);assert.match(app,/print-profile-preview/);
  const panel=app.slice(app.indexOf("function PrintSettingsPanel"),app.indexOf("function DataSettings"));
  assert.match(panel,/setTestJob\(\{sample,branding:\{\.\.\.branding\}\}\)[\s\S]*const saved=await testPreparedDocument\(tested\);setSettings\(saved\);setSavedSettings\(saved\)/);
  assert.match(panel,/data-invoice-print="test"[\s\S]*OfficialRecordSheet presentation=\{testJob\.sample\} branding=\{testJob\.branding\}/);
  assert.doesNotMatch(panel,/savePrintSettings|printPreparedDocument\(/);
  const testPrint=printing.slice(printing.indexOf("export async function testPreparedDocument"),printing.indexOf("export async function printPreparedReport"));
  assert.match(testPrint,/targetSelector = INVOICE_PRINT_TARGETS\.test/);
  assert.match(testPrint,/await window\.alkarnaPrinting\.test\(/);
  assert.match(native,/const silent = test \|\| value\?\.silent === true/);
  assert.match(native,/const result = await sendPrint\(sender, settings, value, silent\);[\s\S]*if \(!result\.ok \|\| !test\) return result;[\s\S]*settings: await persist\(settings\)/);
});
test("printer choice is device local and defaults to A4 Windows printer",()=>{
  assert.match(main,/createPrintingService\(\{getUserData:\(\)=>app\.getPath\('userData'\)/);
  assert.match(native,/join\(getUserData\(\), 'printing-settings\.json'\)/);
  assert.match(native,/DEFAULT_PRINT_SETTINGS\s*=\s*\{\s*deviceName:\s*null,\s*profile:\s*'a4'\s*\}/);
  assert.match(printing,/DEFAULT_PRINT_SETTINGS: PrintSettings = \{ deviceName: null, profile: "a4" \}/);
  assert.match(native,/if \(!saved\.deviceName\) return failure\('printer-not-configured'\)/);
  assert.match(native,/resolveDestination\(sender, settings, test, silent\)/);
});

test("invoice header remains printable",()=>{assert.doesNotMatch(globals,/@media print\s*\{\s*\.sidebar,\s*header,/);assert.match(globals,/@media print\s*\{\s*\.sidebar,\s*\.page-bar,/)});
test("print profile thumbnails show whole sheets and open a large preview",()=>{assert.match(css,/Preview fidelity v2/);assert.match(css,/print-preview-lightbox/);assert.match(css,/translate\(-50%,-50%\) scale/);assert.match(printing,/installPrintProfilePreviewLightbox/);assert.match(printing,/cloneNode\(true\)/)});
test("thermal jobs use real roll widths with measured height and safe fallback",()=>{
  assert.match(printing,/thermalPaperHeightMicrons/);assert.match(printing,/sheet\.scrollHeight/);
  assert.match(printing,/paperHeightMicrons/);
  for(const [profile,width] of [["thermal80",80000],["thermal58",58000]]){
    const settings={deviceName:"POS",profile};
    assert.deepEqual(makePrintOptions(settings,{paperHeightMicrons:125000},true).pageSize,{width,height:125000});
    assert.deepEqual(makePrintOptions(settings,{paperHeightMicrons:1},true).pageSize,{width,height:50000});
    assert.deepEqual(makePrintOptions(settings,{paperHeightMicrons:1000001},true).pageSize,{width,height:1000000});
    assert.equal(makePrintOptions(settings,{},true).usePrinterDefaultPageSize,true);
    assert.equal(makePrintOptions(settings,{paperHeightMicrons:Infinity},true).pageSize,undefined);
  }
  assert.match(native,/if \(result\.ok \|\| result\.error !== 'invalid-printer-settings' \|\| typeof options\.pageSize !== 'object'\) return result;/);
  assert.match(native,/const fallback = \{ \.\.\.options, usePrinterDefaultPageSize: true \};\s*delete fallback\.pageSize;\s*log\(/);
});

test("A4 thumbnail is top-anchored and readable while invoice header supports logo plus phones",()=>{
  assert.match(css,/profile-a4[\s\S]*top:6px!important[\s\S]*scale\(\.165\)/);
  assert.match(css,/profile-a4[\s\S]*transform-origin:top center!important/);
  const sheet=app.slice(app.indexOf("function OfficialRecordSheet"),app.indexOf("function PrintableDocument"));
  assert.match(sheet,/invoice-header-languages" dir="ltr"/);
  assert.match(sheet,/invoice-header-fr" lang="fr" dir="ltr"/);
  assert.match(sheet,/invoice-header-ar" lang="ar" dir="rtl"/);
  assert.match(sheet,/invoice-header-logo" src=\{branding\.storeLogoDataUrl\}/);
  assert.match(sheet,/invoice-header-phone" dir="ltr"/);
  assert.match(sheet,/invoice-header-address" dir="auto"/);
  assert.match(sheet,/<\/header>\s*<section className="official-record-document-heading">\s*<h1>\{presentation\.title\}<\/h1>\s*<span>\{presentation\.meta\.slice\(0,2\)\.map\(x=>x\[1\]\)\.join\(" · "\)\}<\/span>\s*<\/section>/);
  const identity=sheet.slice(sheet.indexOf("<header"),sheet.indexOf("</header>"));
  assert.doesNotMatch(identity,/presentation\.title|presentation\.meta/);
  assert.match(headerSettings,/أرقام الهاتف/);assert.match(headerSettings,/Numéros de téléphone/);
  assert.match(headerSettings,/dir="ltr" inputMode="tel"[^>]*value=\{branding\.storePhone\}/);
  assert.match(css,/\.invoice-header-fr\{grid-column:1;direction:ltr/);
  assert.match(css,/\.invoice-header-ar\{grid-column:3;direction:rtl/);
});

test("A4 letterhead keeps each language's address and identifiers on its side, not the center",()=>{
  const sheet=app.slice(app.indexOf("function OfficialRecordSheet"),app.indexOf("function PrintableDocument"));
  const fr=sheet.slice(sheet.indexOf('className="invoice-header-language invoice-header-fr"'),sheet.indexOf('className="invoice-header-center"'));
  const center=sheet.slice(sheet.indexOf('className="invoice-header-center"'),sheet.indexOf('className="invoice-header-language invoice-header-ar"'));
  const ar=sheet.slice(sheet.indexOf('className="invoice-header-language invoice-header-ar"'),sheet.indexOf('{paymentGroups.length>0&&'));
  const payments=sheet.slice(sheet.indexOf('{paymentGroups.length>0&&'),sheet.indexOf('className="invoice-header-thermal"'));
  assert.match(sheet,/resolveInvoiceBrandingAddresses\(branding\)/);
  assert.match(fr,/invoice-header-address" dir="auto">\{addresses\.fr\}/);
  assert.match(ar,/invoice-header-address" dir="auto">\{addresses\.ar\}/);
  for(const [column,locale] of [[fr,"fr"],[ar,"ar"]]){
    assert.match(column,/invoice-header-registration/);
    assert.ok(column.includes('translate("'+locale+'","رقم السجل التجاري")'));
    assert.ok(column.includes('translate("'+locale+'","الرقم الضريبي")'));
    assert.match(column,/data-registration-field="commercial"[\s\S]*?<bdi dir="auto">\{branding\.registrationNumber\}/);
    assert.match(column,/data-registration-field="tax"[\s\S]*?<bdi dir="auto">\{branding\.taxNumber\}/);
    assert.doesNotMatch(column,/invoice-payment-groups|invoice-header-phone|invoice-header-logo/);
  }
  assert.match(center,/invoice-header-logo[\s\S]*invoice-header-phone/);
  assert.doesNotMatch(center,/invoice-payment-groups/);
  assert.match(payments,/invoice-payment-groups[\s\S]*invoice-payment-icons[\s\S]*invoice-payment-number/);
  assert.doesNotMatch(payments,/addresses\.|invoice-header-registration|invoice-header-address|registrationNumber|taxNumber/);
  assert.doesNotMatch(center,/addresses\.|invoice-header-registration|registrationNumber|taxNumber|invoice-header-address/);
  assert.match(css,/invoice-header-address\{[^}]*text-align:inherit/);
  assert.match(css,/invoice-header-registration>div\{[^}]*text-align:inherit/);
  assert.match(css,/\.invoice-payment-groups\{[^}]*grid-column:1\/-1[^}]*grid-row:2[^}]*justify-content:center[^}]*flex-wrap:wrap[^}]*width:100%/);
});


test("letterhead divider closes business identity; document type, accounting date and reference follow it",()=>{
  const sheet=app.slice(app.indexOf("function OfficialRecordSheet"),app.indexOf("function PrintableDocument"));
  const header=sheet.slice(sheet.indexOf("<header"),sheet.indexOf("</header>"));
  assert.match(header,/invoice-header-languages" dir="ltr"[\s\S]*invoice-payment-groups[\s\S]*invoice-payment-number/);
  assert.doesNotMatch(header,/presentation\.title|presentation\.meta/);
  assert.match(sheet,/<\/header>\s*<section className="official-record-document-heading">[\s\S]*<h1>\{presentation\.title\}<\/h1>[\s\S]*presentation\.meta\.slice\(0,2\)/);
  assert.match(css,/\.official-record-sheet \.official-record-header\.invoice-header-v2\{[^}]*border-bottom:1px solid #555/);
  assert.doesNotMatch(css,/\.official-record-document-heading\{[^}]*border-bottom/);
  assert.match(css,/\.official-record-header\.invoice-header-v2\{[^}]*border-bottom:1px dashed #777/);
});

test("letterhead uses fixed locale-specific fonts, width-adaptive names and prominent phone/payment numbers",()=>{
  const sheet=app.slice(app.indexOf("function OfficialRecordSheet"),app.indexOf("function PrintableDocument"));
  assert.doesNotMatch(sheet,/branding\.nameFont|invoiceFontFamilies/);
  assert.match(sheet,/nameStyle=\(value:string,language:"fr"\|"ar"\)=>\(\{"--invoice-name-measure":Math\.max\(1,Array\.from\(value\.trim\(\)\)\.length/);
  assert.match(sheet,/style=\{nameStyle\(names\.fr,"fr"\)\}/);
  assert.match(sheet,/style=\{nameStyle\(names\.ar,"ar"\)\}/);
  assert.match(css,/\.invoice-header-fr\{[^}]*font-family:"Times New Roman",serif/);
  assert.match(css,/\.invoice-header-ar\{[^}]*font-family:"Traditional Arabic",Tahoma,Arial,sans-serif/);
  assert.match(css,/\.invoice-header-language\{[^}]*container-type:inline-size/);
  assert.match(css,/\.invoice-header-language strong\{[^}]*overflow-wrap:anywhere[^}]*font-size:clamp\(18px,calc\(100cqw \/ var\(--invoice-name-measure,1\)\),38px\)/);
  assert.match(css,/\.invoice-header-phone\{[^}]*font-size:22px/);
  assert.match(css,/\.invoice-header-center:not\(:has\(\.invoice-header-logo\)\) \.invoice-header-phone\{font-size:26px;font-size:clamp\(22px,11\.5cqw,30px\)/);
  assert.match(css,/\.invoice-payment-number\{[^}]*font-size:18px/);
  assert.match(css,/\.invoice-header-a4\{display:none!important\}/);
  const thermal=sheet.slice(sheet.indexOf('className="invoice-header-thermal"'),sheet.indexOf("</header>"));
  assert.match(thermal,/invoice-thermal-store-name[\s\S]*invoice-header-phone/);
  assert.doesNotMatch(thermal,/invoice-payment-groups|invoice-header-logo/);
});

test("invoice body remains exactly the accepted pre-header-change structure",()=>{
  const sheet=app.slice(app.indexOf("function OfficialRecordSheet"),app.indexOf("function PrintableDocument"));
  const start=sheet.indexOf('<div className="official-record-meta">'),end=sheet.indexOf("</article>",start);
  assert.ok(start>=0&&end>start);
  // Literal JSX body from aeaf3bf120913b9ea8497c25bb42beb5a2092df8, without the new header/title section and outer closing tag.
  const body=sheet.slice(start,end).trim();
  assert.equal(createHash("sha256").update(body,"utf8").digest("hex"),"130ab9ff18ccb366ddb2114a3592466b6cf8f844aab07b93daa31fa2b88f18dd");
});

test("report printing is portrait, isolated from pagination, and never prints the loading overlay",()=>{
  assert.deepEqual(makePrintOptions({deviceName:null,profile:"a4"},{},false),{silent:false,printBackground:true,pageSize:"A4",landscape:false});
  assert.match(globals,/@page report\{size:A4 portrait;margin:10mm 12mm\}/);
  assert.match(globals,/html\.print-report-mode body>\.report-print-portal\{display:block!important\}/);
  assert.match(globals,/\.sidebar,\.page-bar,\.no-print,\.toast,\.report-loading\{display:none!important\}/);
  const reportOutput=app.slice(app.indexOf("const printReport"),app.indexOf("const applyDraftPeriod"));
  assert.match(reportOutput,/query\.set\("page",\s*"1"\)[\s\S]*query\.set\("unpaged",\s*"true"\)[\s\S]*const printable\s*=\s*await fetchReport\(query\)/);
  assert.match(reportOutput,/setPrintResult\(printable\)[\s\S]*if\s*\(choice\s*===\s*"printer"\)\s*\{\s*await printPreparedReport\(\)/);
  assert.match(app,/savePreparedReportPdf\(base\)/);
  assert.match(app,/printResult&&createPortal\(<div className="report-print-portal"/);
  assert.doesNotMatch(app,/setResult\(printable\)[\s\S]{0,220}window\.print\(\)/);
});

test("inventory, movement, and overview printing use dedicated A4 portals",()=>{
  assert.match(printing,/export async function printPreparedWorkspace\(\)/);
  assert.match(printing,/printPreparedTarget\(settings, false, "print-workspace-mode", "\.workspace-print-portal"\)/);
  assert.doesNotMatch(app,/printCurrentPageA4/);
  assert.match(app,/className="workspace-print-portal inventory-print-portal"/);
  assert.match(app,/className="workspace-print-portal movement-print-portal"/);
  assert.match(app,/className="workspace-print-portal overview-print-portal"/);
  assert.equal((app.match(/await printPreparedWorkspace\(\)/g)??[]).length>=3,true);
  assert.match(globals,/html\.print-workspace-mode body>\.workspace-print-portal\{display:block!important\}/);
  assert.match(globals,/\.workspace-print-table thead\{display:table-header-group!important\}/);
  assert.match(globals,/\.inventory-print-table\{font-size:6\.65pt!important/);
});



test("manual output buttons offer printer, direct PDF, and real Excel while automatic invoice printing stays direct",()=>{
  for(const channel of ["alkarna:printing:pdf","alkarna:export:save"]){assert.ok(native.includes(channel));assert.ok(preload.includes(channel))}
  assert.match(main,/printToPDF/);
  assert.match(main,/showSaveDialog/);
  assert.match(app,/function OutputChoiceDialog/);
  for(const label of ["الطباعة بالطابعة","حفظ PDF","تصدير Excel"])assert.ok(app.includes(label));
  assert.match(app,/savePreparedDocumentPdf/);
  assert.match(app,/savePreparedWorkspacePdf/);
  assert.match(app,/savePreparedReportPdf/);
  assert.match(app,/saveExcelFile\(base,createXlsx/);
  assert.match(app,/printPreparedDocument\(await loadPrintSettings\(\),\s*true,\s*INVOICE_PRINT_TARGETS\.auto\)/);
  assert.match(app,/printPreparedDocument\(await loadPrintSettings\(\),\s*true,\s*INVOICE_PRINT_TARGETS\.detail\)/);
  assert.match(xlsx,/PK|0x04034b50/);
  assert.match(xlsx,/application\/vnd\.openxmlformats-officedocument\.spreadsheetml\.sheet\.main\+xml/);
});
