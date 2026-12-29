import assert from "node:assert/strict";
import test from "node:test";
import { resolveInvoiceBrandingNames, resolveInvoiceBrandingAddresses, normalizeInvoicePaymentGroups, validateInvoicePaymentGroups, invoicePaymentGroupsError } from "../app/invoice-header.ts";
import { DEFAULT_INVOICE_BRANDING, validateInvoiceBranding, getInvoiceBranding, saveInvoiceBranding } from "../lib/invoice-branding.ts";

test("legacy business names preserve their spelling and appear in the correct language", () => {
  assert.deepEqual(resolveInvoiceBrandingNames({storeName:"متجر المثال"}), {ar:"متجر المثال",fr:""});
  assert.deepEqual(resolveInvoiceBrandingNames({storeName:"Magasin Exemple"}), {ar:"",fr:"Magasin Exemple"});
  assert.deepEqual(resolveInvoiceBrandingNames({storeName:"Old",storeNameAr:"",storeNameFr:"Magasin"}), {ar:"",fr:"Magasin"});
});

test("legacy addresses retain original spelling on one side; explicit blank variants never fall back", () => {
  assert.deepEqual(resolveInvoiceBrandingAddresses({storeAddress:"نواكشوط، موريتانيا"}),{ar:"نواكشوط، موريتانيا",fr:""});
  assert.deepEqual(resolveInvoiceBrandingAddresses({storeAddress:"Nouakchott, Mauritanie"}),{ar:"",fr:"Nouakchott, Mauritanie"});
  assert.deepEqual(resolveInvoiceBrandingAddresses({storeAddress:"Legacy",storeAddressAr:"",storeAddressFr:""}),{ar:"",fr:""});
  assert.deepEqual(resolveInvoiceBrandingAddresses({storeAddress:"Legacy",storeAddressFr:"Tevragh Zeina"}),{ar:"",fr:"Tevragh Zeina"});
});

test("address variants validate independently; common registration and tax numbers round-trip", () => {
  const settings=validateInvoiceBranding({...DEFAULT_INVOICE_BRANDING,storeAddress:"old",storeAddressAr:"  نواكشوط\nتفرغ زينة ",storeAddressFr:"  Nouakchott\nTevragh Zeina ",registrationNumber:" 000001 ",taxNumber:" 000002 "});
  assert.deepEqual(resolveInvoiceBrandingAddresses(settings),{ar:"نواكشوط\nتفرغ زينة",fr:"Nouakchott\nTevragh Zeina"});
  assert.equal(settings.storeAddress,settings.storeAddressAr);
  assert.equal(settings.registrationNumber,"000001");
  assert.equal(settings.taxNumber,"000002");
  assert.deepEqual(validateInvoiceBranding(settings),settings);
  assert.throws(()=>validateInvoiceBranding({...settings,storeAddressAr:"أ".repeat(161)}));
  assert.throws(()=>validateInvoiceBranding({...settings,storeAddressFr:"A".repeat(161)}));
  const cleared=validateInvoiceBranding({...settings,storeAddressAr:"",storeAddressFr:""});
  assert.equal(cleared.storeAddress,"");
  assert.deepEqual(resolveInvoiceBrandingAddresses(cleared),{ar:"",fr:""});
});

test("grouped numbers round-trip bilingually without changing legacy identity fields", () => {
  const settings=validateInvoiceBranding({...DEFAULT_INVOICE_BRANDING,storeNameAr:"متجر المثال",storeNameFr:"Magasin Exemple",storeDetailsAr:"خدماتنا\nالتجارة العامة",storeDetailsFr:"Commerce général",storePhone:"22334455",storeAddress:"Nouakchott",paymentGroups:[{number:"٠١٢٣ ٤٥٦٧",methods:["bankily","sedad"]},{number:"0123-4567",methods:["masrvi"]},{number:"۰۰۱۱۲۲۳۳",methods:["bimbank"]}]});
  assert.equal(settings.storeName,"متجر المثال");
  assert.equal(settings.storeNameFr,"Magasin Exemple");
  assert.equal(settings.storeDetailsAr,"خدماتنا\nالتجارة العامة");
  assert.equal(settings.storeDetailsFr,"Commerce général");
  assert.equal(settings.storePhone,"22334455");
  assert.equal(settings.storeAddress,"Nouakchott");
  assert.deepEqual(settings.paymentGroups,[{number:"01234567",methods:["bankily","masrvi","sedad"]},{number:"00112233",methods:["bimbank"]}]);
  assert.deepEqual(validateInvoiceBranding(settings),settings);
});

test("reject incomplete or conflicting groups; no payment method silently reassigned", () => {
  assert.throws(()=>validateInvoicePaymentGroups([{number:"22222222",methods:["sedad"]},{number:"33333333",methods:["sedad"]}]),new Error(invoicePaymentGroupsError));
  assert.throws(()=>validateInvoicePaymentGroups([{number:"22222222",methods:[]}]),new Error(invoicePaymentGroupsError));
  assert.throws(()=>validateInvoicePaymentGroups([{number:"invalid",methods:["masrvi"]}]),new Error(invoicePaymentGroupsError));
  assert.throws(()=>validateInvoicePaymentGroups([{number:"33333333",methods:["unknown"]}]),new Error(invoicePaymentGroupsError));
  assert.throws(()=>validateInvoicePaymentGroups([{number:"",methods:["bankily"]}]),new Error(invoicePaymentGroupsError));
  assert.deepEqual(validateInvoicePaymentGroups([{number:"",methods:[]}]),[]);
  assert.deepEqual(normalizeInvoicePaymentGroups([{number:"1",methods:["bankily"]},{number:"2",methods:["bankily","masrvi"]}]),[{number:"1",methods:["bankily"]},{number:"2",methods:["masrvi"]}]);
  assert.deepEqual(normalizeInvoicePaymentGroups(undefined),[]);
});

test("legacy appSettings branding survives a read/save using the unchanged collection", async () => {
  let stored={_id:"invoice-branding",schemaVersion:1,...DEFAULT_INVOICE_BRANDING,storeName:"متجر قديم",storePhone:"22334455",storeAddress:"Old address"};
  const db={collection:(name)=>{assert.equal(name,"appSettings");return {
    findOne:async(query)=>{assert.deepEqual(query,{_id:"invoice-branding"});return stored;},
    updateOne:async(query,update,options)=>{assert.deepEqual(query,{_id:"invoice-branding"});assert.equal(options.upsert,true);stored={...stored,...update.$set};}
  };}};
  const previous=await getInvoiceBranding(db);
  assert.equal(previous.storePhone,"22334455");
  assert.deepEqual(resolveInvoiceBrandingNames(previous),{ar:"متجر قديم",fr:""});
  assert.deepEqual(resolveInvoiceBrandingAddresses(previous),{ar:"",fr:"Old address"});
  const saved=await saveInvoiceBranding(db,{...previous,storeNameAr:"متجر قديم",storeNameFr:"Ancien magasin",storeAddressAr:"عنوان جديد",storeAddressFr:"Old address",registrationNumber:"12345",taxNumber:"006789",paymentGroups:[{number:"22334455",methods:["bankily","sedad"]}]});
  assert.equal(stored.schemaVersion,1);
  assert.deepEqual(await getInvoiceBranding(db),saved);
  assert.equal(saved.storePhone,"22334455");
  const edited=await saveInvoiceBranding(db,{...saved,storeAddressFr:"Nouvelle adresse"});
  assert.equal(edited.storeAddressAr,"عنوان جديد");
  assert.equal(edited.storeAddressFr,"Nouvelle adresse");
  assert.equal(edited.registrationNumber,"12345");
  assert.equal(edited.taxNumber,"006789");
  const cleared=await saveInvoiceBranding(db,{...edited,storeAddressAr:"",storeAddressFr:""});
  assert.deepEqual(await getInvoiceBranding(db),cleared);
  assert.deepEqual(resolveInvoiceBrandingAddresses(cleared),{ar:"",fr:""});
});
