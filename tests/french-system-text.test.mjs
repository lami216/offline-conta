import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { translate } from "../app/i18n/messages.ts";

const read = path => readFileSync(new URL(path, import.meta.url), "utf8");
const app = read("../app/conta-app.tsx");
const reports = read("../lib/reports.ts");

test("legacy direct-sale and direct-purchase identities localize at presentation time", () => {
  assert.equal(translate("fr", "بيع مباشر"), "Vente directe");
  assert.equal(translate("fr", "شراء مباشر"), "Achat direct");
  assert.equal(translate("fr", "مدفوعة"), "Payé");
  assert.match(app, /document\.partyId == null && document\.kind === "sale"\) return tr\("بيع مباشر"\)/);
  assert.match(app, /document\.partyId == null && document\.kind === "purchase"\) return tr\("شراء مباشر"\)/);
  assert.match(app, /const customer = invoicePartyName\(document\) \|\| tr\("بيع مباشر"\)/);
  assert.match(app, /tr\("مدفوعة"\)/);
  assert.match(app, /partySnapshot=record\.partyName\?\.trim\(\)\|\|\(record\.partyId\?data\.parties\.find/);
  assert.match(app, /partyName=record\.partyId==null&&record\.kind==="sale"\?tr\("بيع مباشر"\)/);
});

test("financial audit and reports use semantic identity instead of translating arbitrary user names", () => {
  assert.match(app, /movement\.partyId == null && kind==="sale"/);
  assert.match(app, /movement\.partyId == null && kind==="purchase"/);
  assert.match(app, /<td>\{financialMovementPartyName\(row\)\}<\/td>/);
  assert.match(reports, /partyId:String\(document\.partyId\?\?""\)/);
  assert.match(reports, /partyId:\s*String\(row\.partyId\s*\?\?\s*""\)/);
  assert.match(app, /if\(!partyId&&type==="sales"\)return tr\("بيع مباشر"\)/);
  assert.match(app, /if\(!partyId&&type==="purchases"\)return tr\("شراء مباشر"\)/);
});

test("missing historical products use an explicit system flag instead of translating user product names", () => {
  assert.match(reports, /productMissing/);
  assert.match(app, /key==="product"&&row\?\.productMissing===true/);
  assert.equal(translate("fr", "منتج غير متاح"), "Produit non disponible");
});

test("party-ledger labels carry stable semantic codes for localized presentation", () => {
  const ledger = readFileSync(new URL("../lib/party-ledger.ts", import.meta.url), "utf8");
  assert.match(reports, /buildPartyLedger\(party,/);
  assert.match(ledger, /movementCode:\s*code/);
  assert.match(ledger, /descriptionCode:\s*document\.kind === "payment"/);
  assert.match(app, /code==="party-receipt"/);
  assert.match(app, /code==="party-payment"/);
  assert.match(app, /row\?\.descriptionCode==="party-receipt"/);
});

test("bank operation presentation no longer depends on Arabic display words", () => {
  const financialBlock = app.slice(app.indexOf("type FinancialDetail"), app.indexOf("function Banks("));
  const banks = app.slice(app.indexOf("function Banks("), app.indexOf("function Parties("));
  assert.match(financialBlock, /detail\.kind==="manual-deposit"/);
  assert.match(financialBlock, /detail\.kind==="manual-withdrawal"/);
  assert.doesNotMatch(financialBlock, /\/إيداع\/\.test\(detail\.type\)/);
  assert.doesNotMatch(financialBlock, /\/سحب\/\.test\(detail\.type\)/);
  assert.match(banks, /const movementLabels=useMemo<Record<string,string>>\(\(\)=>\(\{sale:tr\("بيع"\),purchase:tr\("شراء"\)/);
  assert.match(banks, /const summaryMovementLabels=useMemo<Record<string,string>>\(\(\)=>\(\{\.\.\.movementLabels,/);
  assert.match(banks, /label:summaryMovementLabels\[row\.kind\]\?\?row\.kind/);
  assert.match(banks, /source:movementSummarySource\(row\.kind\)/);
  assert.doesNotMatch(banks, /Object\.entries\(movementLabels\)\.map\(\(\[key,label\]\)=>\[key,tr\(label\)\]\)/);
  assert.equal(translate("fr", "بيع"), "vente");
  assert.equal(translate("fr", "شراء"), "achat");
});

test("specific system confirmations and official document metadata are localized", () => {
  assert.match(app, /tr\("expense\.deleteConfirm"/);
  assert.match(app, /tr\("bank\.transferDeleteConfirm"/);
  assert.match(app, /tr\("bank\.adjustmentDeleteConfirm"/);
  assert.match(app, /tr\("party\.movementDeleteConfirm"/);
  assert.match(app, /tr\("stock\.transferDeleteConfirm"/);
  assert.match(app, /tr\("stock\.adjustmentDeleteConfirm"/);
  const documentSheet = app.slice(app.indexOf("function OfficialRecordSheet("), app.indexOf("function PrintableDocument("));
  for (const locale of ["fr", "ar"]) {
    assert.match(documentSheet, new RegExp('branding\\.registrationNumber&&<div data-registration-field="commercial">\\{translate\\("'+locale+'","رقم السجل التجاري"\\)\\}'));
    assert.match(documentSheet, new RegExp('branding\\.taxNumber&&<div data-registration-field="tax">\\{translate\\("'+locale+'","الرقم الضريبي"\\)\\}'));
  }
  assert.equal(translate("fr", "رقم السجل التجاري"), "Numéro d'enregistrement commercial");
  assert.equal(translate("fr", "الرقم الضريبي"), "Numéro fiscal");
  assert.match(app, /record\.partyCashDirection\?\(receive\?tr\("استلام من الطرف"\):tr\("دفع للطرف"\)\)/);
});

test("French import progress uses semantic phase keys while unknown source labels remain untouched", () => {
  assert.match(app, /const importPhaseLabels:Record<string,MessageKey>/);
  assert.match(app, /tr\("import\.progress"/);
  assert.match(app, /importGroupLabels\[g\.key\]\?tr\(importGroupLabels\[g\.key\]\):g\.label/);
  assert.equal(translate("fr", "فحص الملف"), "Analyse du fichier");
  assert.equal(translate("fr", "أرصدة المخزون"), "Soldes de stock");
});


test("business identity settings use LocaleProvider translations and explicit bilingual header labels", () => {
  const settings = app.slice(app.indexOf("function GeneralSettings("), app.indexOf("function PrintSettingsPanel("));
  const identity = read("../app/invoice-header-settings.tsx");
  assert.match(settings, /const \{locale,t\}=useI18n\(\)/);
  assert.match(settings, /title=\{locale==="ar"\?"معلومات النشاط":"Informations du commerce"\}/);
  assert.match(settings, /<InvoiceIdentityFields[^>]*locale=\{locale\}/);
  assert.match(settings, /<InvoicePaymentFields[^>]*locale=\{locale\}/);
  for (const key of ["هوية المستندات","معلومات المستند","ملاحظة التذييل"]) {
    assert.match(settings, new RegExp('t\\("'+key+'"\\)'));
    assert.doesNotMatch(translate("fr", key), /[\u0600-\u06FF]/);
  }
  for (const key of ["بيانات النشاط","اسم المحل","العنوان","رقم السجل التجاري","الرقم الضريبي"]) {
    assert.doesNotMatch(translate("fr", key), /[\u0600-\u06FF]/);
  }
  assert.match(identity, /const copy=locale==="ar"\?\{/);
  const labels = {
    nameAr:["اسم المحل بالعربية","Nom du magasin en arabe"],nameFr:["اسم المحل بالفرنسية","Nom du magasin en français"],
    detailsAr:["معلومات إضافية بالعربية","Informations complémentaires en arabe"],detailsFr:["معلومات إضافية بالفرنسية","Informations complémentaires en français"],
    phone:["أرقام الهاتف","Numéros de téléphone"],addressAr:["العنوان بالعربية","Adresse en arabe"],addressFr:["العنوان بالفرنسية","Adresse en français"],registration:["رقم السجل التجاري","N° de registre du commerce"],tax:["الرقم الضريبي","N° fiscal"],
    number:["رقم الدفع","Numéro de paiement"],methods:["وسائل الدفع المرتبطة بهذا الرقم","Moyens associés à ce numéro"],
  };
  for (const [key,[ar,fr]] of Object.entries(labels)) {
    assert(identity.includes(key+':"'+ar+'"'),"Arabic "+key+" label exists");
    assert(identity.includes(key+':"'+fr+'"'),"French "+key+" label exists");
    assert.doesNotMatch(fr, /[\u0600-\u06FF]/);
    assert.match(identity,new RegExp("copy\\."+key+"\\b"));
  }
  assert.equal(translate("fr", "activity.addressAr"), "Adresse en arabe");
  assert.equal(translate("fr", "activity.addressFr"), "Adresse en français");
});
