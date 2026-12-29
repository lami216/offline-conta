"use client";

import { invoicePaymentMethods, type InvoiceBrandingSettings, type InvoicePaymentGroup, type InvoicePaymentMethod } from "./domain";
import { invoicePaymentMethodLabels, resolveInvoiceBrandingNames, resolveInvoiceBrandingAddresses, validateInvoicePaymentGroups } from "./invoice-header";
import { PAYMENT_ICON_DATA_URIS } from "./payment-icon-data";
import type { Locale } from "./i18n/locale";

export function invoiceHeaderGroupsAreValid(groups: InvoiceBrandingSettings["paymentGroups"]): boolean {
  try { validateInvoicePaymentGroups(groups); return true; } catch { return false; }
}

interface Props {
  branding: InvoiceBrandingSettings;
  onChange: (patch: Partial<InvoiceBrandingSettings>) => void;
  disabled: boolean;
  locale: Locale;
}

export function InvoiceIdentityFields({branding,onChange,disabled,locale}: Props) {
  const names=branding.storeNameAr!==undefined||branding.storeNameFr!==undefined?{ar:branding.storeNameAr??"",fr:branding.storeNameFr??""}:resolveInvoiceBrandingNames(branding);
  const addresses=branding.storeAddressAr!==undefined||branding.storeAddressFr!==undefined?{ar:branding.storeAddressAr??"",fr:branding.storeAddressFr??""}:resolveInvoiceBrandingAddresses(branding);
  const copy=locale==="ar"?{
    nameAr:"اسم المحل بالعربية",nameFr:"اسم المحل بالفرنسية",detailsAr:"معلومات إضافية بالعربية",detailsFr:"معلومات إضافية بالفرنسية",
    phone:"أرقام الهاتف",phoneHelp:"تظهر أسفل الشعار.",addressAr:"العنوان بالعربية",addressFr:"العنوان بالفرنسية",registration:"رقم السجل التجاري",tax:"الرقم الضريبي",
    legalHelp:"أدخل الرقم فقط؛ تظهر التسمية تلقائيًا باللغتين على جانبي الفاتورة.",
    nameHelp:"يكفي إدخال اسم واحد، ويمكن إدخال الاسم والمعلومات باللغتين.",
  }:{
    nameAr:"Nom du magasin en arabe",nameFr:"Nom du magasin en français",detailsAr:"Informations complémentaires en arabe",detailsFr:"Informations complémentaires en français",
    phone:"Numéros de téléphone",phoneHelp:"Ils apparaissent sous le logo.",addressAr:"Adresse en arabe",addressFr:"Adresse en français",registration:"N° de registre du commerce",tax:"N° fiscal",
    legalHelp:"Saisissez uniquement le numéro ; les libellés apparaissent automatiquement dans les deux langues, de chaque côté de la facture.",
    nameHelp:"Un seul nom est requis ; vous pouvez renseigner les deux langues.",
  };
  const setName=(language:"ar"|"fr",value:string)=>{
    const next={...names,[language]:value};
    onChange({storeNameAr:next.ar,storeNameFr:next.fr,storeName:next.ar.trim()||next.fr.trim()});
  };
  const setAddress=(language:"ar"|"fr",value:string)=>{
    const next={...addresses,[language]:value};
    onChange({storeAddressAr:next.ar,storeAddressFr:next.fr,storeAddress:next.ar.trim()||next.fr.trim()});
  };
  return <div className="invoice-identity-fields">
    <div className="invoice-language-fields" dir="ltr">
      <div className="invoice-language-column" dir={locale==="ar"?"rtl":"ltr"}>
        <label>{copy.nameFr}<input dir="ltr" lang="fr" maxLength={80} value={names.fr} disabled={disabled} onChange={event=>setName("fr",event.currentTarget.value)}/></label>
        <label>{copy.detailsFr}<textarea dir="ltr" lang="fr" maxLength={240} rows={3} value={branding.storeDetailsFr??""} disabled={disabled} onChange={event=>onChange({storeDetailsFr:event.currentTarget.value})}/></label>
        <label>{copy.addressFr}<textarea className="invoice-address-input" dir="ltr" lang="fr" maxLength={160} rows={2} value={addresses.fr} disabled={disabled} onChange={event=>setAddress("fr",event.currentTarget.value)}/></label>
      </div>
      <div className="invoice-language-column" dir={locale==="ar"?"rtl":"ltr"}>
        <label>{copy.nameAr}<input dir="rtl" lang="ar" maxLength={80} value={names.ar} disabled={disabled} onChange={event=>setName("ar",event.currentTarget.value)}/></label>
        <label>{copy.detailsAr}<textarea dir="rtl" lang="ar" maxLength={240} rows={3} value={branding.storeDetailsAr??""} disabled={disabled} onChange={event=>onChange({storeDetailsAr:event.currentTarget.value})}/></label>
        <label>{copy.addressAr}<textarea className="invoice-address-input" dir="rtl" lang="ar" maxLength={160} rows={2} value={addresses.ar} disabled={disabled} onChange={event=>setAddress("ar",event.currentTarget.value)}/></label>
      </div>
    </div>
    <small className="business-field-hint">{copy.nameHelp}</small>
    <div className="business-settings-fields">
      <label>{copy.phone}<input dir="ltr" inputMode="tel" maxLength={80} value={branding.storePhone} placeholder="49823328 / 46991122" disabled={disabled} onChange={event=>onChange({storePhone:event.currentTarget.value})}/><small className="business-field-hint">{copy.phoneHelp}</small></label>
      <label>{copy.registration}<input className="invoice-registration-input" dir="auto" maxLength={60} value={branding.registrationNumber} disabled={disabled} onChange={event=>onChange({registrationNumber:event.currentTarget.value})}/></label>
      <label>{copy.tax}<input className="invoice-tax-input" dir="auto" maxLength={60} value={branding.taxNumber} disabled={disabled} onChange={event=>onChange({taxNumber:event.currentTarget.value})}/></label>
    </div>
    <small className="business-field-hint">{copy.legalHelp}</small>
  </div>;
}

export function InvoicePaymentFields({branding,onChange,disabled,locale}: Props) {
  const copy=locale==="ar"?{
    title:"أرقام وسائل الدفع على الفاتورة",number:"رقم الدفع",methods:"وسائل الدفع المرتبطة بهذا الرقم",remove:"حذف الرقم",add:"إضافة رقم آخر",
    help:"أدخل الرقم مرة واحدة ثم اختر الوسائل المرتبطة به. يمكن جمع عدة وسائل على الرقم نفسه، ولا يمكن ربط وسيلة واحدة برقمين.",
    invalid:"تأكد من الرقم ومن اختيار وسيلة دفع واحدة على الأقل لكل رقم أدخلته.",
  }:{
    title:"Numéros de paiement sur la facture",number:"Numéro de paiement",methods:"Moyens associés à ce numéro",remove:"Supprimer ce numéro",add:"Ajouter un autre numéro",
    help:"Saisissez le numéro une seule fois, puis choisissez les moyens associés. Un numéro peut regrouper plusieurs moyens ; chaque moyen est associé à un seul numéro.",
    invalid:"Vérifiez le numéro et sélectionnez au moins un moyen de paiement pour chaque numéro saisi.",
  };
  const groups: InvoicePaymentGroup[]=branding.paymentGroups?.length?branding.paymentGroups:[{number:"",methods:[]}];
  const changeRow=(index:number,patch:Partial<InvoicePaymentGroup>)=>onChange({paymentGroups:groups.map((group,i)=>i===index?{...group,...patch}:group)});
  const toggle=(index:number,method:InvoicePaymentMethod,checked:boolean)=>changeRow(index,{methods:checked?[...groups[index].methods,method]:groups[index].methods.filter(value=>value!==method)});
  const assignedElsewhere=(index:number,method:InvoicePaymentMethod)=>groups.some((group,i)=>i!==index&&group.methods.includes(method));
  const valid=invoiceHeaderGroupsAreValid(branding.paymentGroups);
  return <div className="invoice-payment-fields">
    <small className="business-field-hint">{copy.help}</small>
    {groups.map((group,index)=><div className="invoice-payment-row" key={index}>
      <div className="invoice-payment-number-line">
        <label>{copy.number}<input dir="ltr" inputMode="tel" maxLength={48} value={group.number} placeholder="22334455" aria-label={`${copy.number} ${index+1}`} disabled={disabled} onChange={event=>changeRow(index,{number:event.currentTarget.value})}/></label>
        {branding.paymentGroups?.length?<button type="button" className="soft" disabled={disabled} onClick={()=>onChange({paymentGroups:groups.filter((_,i)=>i!==index)})} aria-label={`${copy.remove} ${index+1}`}>{copy.remove}</button>:null}
      </div>
      <div className="invoice-payment-options" role="group" aria-label={copy.methods}>
        {invoicePaymentMethods.map(method=><label className="invoice-payment-option" key={method} title={invoicePaymentMethodLabels[method][locale]}>
          <input type="checkbox" checked={group.methods.includes(method)} disabled={disabled||assignedElsewhere(index,method)} onChange={event=>toggle(index,method,event.currentTarget.checked)}/>
          <img src={PAYMENT_ICON_DATA_URIS[method]} alt="" width="32" height="32"/>
          <span>{invoicePaymentMethodLabels[method][locale]}</span>
        </label>)}
      </div>
    </div>)}
    <div><button type="button" className="soft" disabled={disabled||groups.length>=invoicePaymentMethods.length} onClick={()=>onChange({paymentGroups:[...groups,{number:"",methods:[]}]})}>{copy.add}</button></div>
    {!valid&&<small role="status" className="error">{copy.invalid}</small>}
  </div>;
}
