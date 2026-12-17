import { useState, useRef } from "react";
import { ChevronDown, Minus, Plus, Package, ArrowLeftRight, X } from "lucide-react";
import { useI18n } from "../app/i18n/provider";
import { localShopDay } from "../lib/invoice-dates.ts";
import { money } from "../app/domain";
import { addMethod, decimal, packing, pricePair, removeMethod } from "./math.mjs";

const formatInput = value => value.replace(/[٠-٩]/g,c=>String(c.charCodeAt(0)-1632))
  .replace(/[٫,]/g,".").replace(/[^0-9.]/g,"").replace(/(\..*)\./g,"$1");
const txt=(ar,fr)=>document.documentElement.lang==="fr"?fr:ar;
export function PackHint({product,line,field,change}) {
  const plan=packing(product,line,field);
  if(!plan.enabled)return null;
  const {boxes,rest,pieces,byBox,size}=plan;
  const units=[boxes?boxes+txt(" كرتون"," carton(s)"):"", rest?rest+txt(" فرد"," unité(s)"):""].filter(Boolean).join(" + ");
  const caption=byBox?txt("سعر الكرتون","Prix carton"):txt("سعر الفرد","Prix unité");
  return <span className="p2-pack">
    <button type="button" className="p2-unit" title={txt("تغيير تفسير السعر والكمية","Modifier l’unité")}
      onClick={event=>{event.stopPropagation();const forceUnit=!line.forceUnit?(byBox?"piece":(+line.quantity>=size?"boxes":"carton")):
        line.forceUnit==="piece"&&+line.quantity>=size?"boxes":undefined;
        change({...line,forceUnit,lineTotal:undefined,lineTotalMode:undefined});}}>
      {caption}<ArrowLeftRight size={10}/>
    </button>
    <span>{units}{boxes>0&&rest===0?" ("+pieces+")":""}</span>
  </span>;
}

export function PaymentPanel({draft,setDraft,result,accounts,partyLabel,partyId,partyField,hasLines,selectRef}) {
  const {t}=useI18n();
  const inputs=useRef([]);
  const {rows,multi,implicit,paid,due,needsParty,choices,reason,left}=result;
  const amend=(i,fields)=>setDraft(draft.map((a,j)=>i===j?{...a,...fields}:a));
  const names=Object.fromEntries(accounts.map(a=>[a.id,a.name]));
  names.note=txt("دين","Crédit");
  const add=()=>{
    const next=addMethod(draft,result);
    setDraft(next);
    requestAnimationFrame(()=>{const field=inputs.current[next.length-2];field?.focus();field?.select()});
  };
  const errors={
    amount:txt("أدخل مبلغًا موجبًا لكل وسيلة","Saisissez un montant positif par moyen"),
    duplicate:txt("الوسيلة مكررة","Moyen déjà choisi"),
    missing:txt("وزّع المتبقي أو أعد الحساب التلقائي","Répartissez le solde ou utilisez le calcul automatique"),
    over:txt("تجاوزت الإجمالي بمبلغ ","Excédent de ")+money(Math.abs(left))
  };
  const needsName=needsParty&&!partyId;
  return <div className="p2-pay">
    <div className="p2-label"><span>{t("وسيلة الدفع")}</span>{multi&&<span>{t("المبلغ")}</span>}</div>
    {rows.map((r,i)=><div className={"p2-row"+(multi?" is-split":"")} key={i}>
      <select ref={i===0?selectRef:undefined} className="payment-account-select" data-requirement-missing={hasLines&&!r.method?"true":undefined}
        aria-label={t("وسيلة الدفع")+" "+(i+1)} value={r.method} onChange={e=>amend(i,{method:e.target.value})}>
        <option value="">{t("اختر وسيلة الدفع")}</option>
        {choices.map(m=><option key={m} value={m} disabled={rows.some((x,j)=>j!==i&&x.method===m)}>{names[m]}</option>)}
      </select>
      {multi&&<><input ref={el=>{inputs.current[i]=el}} aria-label={t("المبلغ")+" "+(i+1)}
        className={r.auto?"auto":""} dir="ltr" inputMode="decimal" value={r.text} placeholder="0"
        onFocus={e=>e.target.select()} onChange={e=>amend(i,{amount:formatInput(e.target.value)})}/>
        <button type="button" className="p2-minus" aria-label={txt("حذف وسيلة الدفع ","Retirer ")+(i+1)} onClick={()=>setDraft(removeMethod(draft,i))}><Minus size={14}/></button></>}
    </div>)}
    {draft.length<choices.length&&<button type="button" className="p2-plus" onClick={add}><Plus size={14}/>{txt("إضافة وسيلة دفع","Ajouter un moyen")}</button>}
    {multi&&<div className="p2-balance" aria-live="polite">
      <div><span>{t("المدفوع")}</span><b>{money(paid)}</b></div>
      <div className={due?"due":""}><span>{implicit?txt("الباقي دين","Solde à crédit"):txt("الدين","Crédit")}</span><b>{money(due)}</b></div>
      {!rows.at(-1).auto&&<button className="p2-recalc" type="button" onClick={()=>amend(rows.length-1,{amount:null})}>{txt("حساب الباقي تلقائيًا","Calculer le solde")}</button>}
      {hasLines&&errors[reason]&&<small role="alert">{errors[reason]}</small>}
    </div>}
    <div className="p2-label"><span>{partyLabel}</span><span className={needsParty?"p2-required":""}>{needsParty?txt("مطلوب للدين","Obligatoire"):txt("اختياري","Facultatif")}</span></div>
    <div className="p2-party" data-required={needsName}>{partyField}</div>
  </div>;
}

export function PackProduct({product,run,close,warehouses,categories,Picker,Num,Frame,canAdjustOpening}) {
  const {t}=useI18n();
  const [name,setName]=useState(product?.name??""), [category,setCategory]=useState(product?.categoryId??"");
  const [size,setSize]=useState(String(product?.packSize||""));
  const [purchase,setPurchase]=useState([String(product?.pieceCost??""),false]);
  const [sale,setSale]=useState([String(product?.piecePrice??""),false]);
  const [wholesale,setWholesale]=useState(String(product?.wholesalePrice??""));
  const [advanced,setAdvanced]=useState(false);
  const [openingDate,setOpeningDate]=useState(localShopDay);
  const [qty,setQty]=useState(""),[boxes,setBoxes]=useState("");
  const [warehouse,setWarehouse]=useState(warehouses.find(w=>w.isSalesDefault)?.id||warehouses[0]?.id||"");
  const [expiry,setExpiry]=useState(product?.expiryDate||""),[barcode,setBarcode]=useState(product?.barcode||""),[note,setNote]=useState(product?.note||"");
  const [error,setError]=useState(""), [busy,setBusy]=useState(false);
  const hasBox=Number.isSafeInteger(+size)&&+size>=2;
  const opening=+qty + +boxes*(hasBox?+size:0);
  const [pieceCost,boxCost]=pricePair(purchase[0],+size,purchase[1]);
  const [piecePrice,boxPrice]=pricePair(sale[0],+size,sale[1]);
  const invalidSize=(size!==""&&!hasBox)||(!hasBox&&(+boxes>0||purchase[1]||sale[1]));
  const invalidStock=(hasBox&&!Number.isSafeInteger(opening))||!Number.isSafeInteger(+boxes)||(opening>0&&(!warehouse||!(+pieceCost>0)));
  async function save(e){
    e.preventDefault();
    if(busy||invalidStock||invalidSize||!name.trim())return;
    setBusy(true);
    try {
      await run({type:product?"product.update":"product.create",id:product?.id,name:name.trim(),barcode,expiryDate:expiry,
        note,categoryId:category,pieceCost,piecePrice,wholesalePrice:wholesale,boxCost,boxPrice,packSize:+size||0,
        ...(!product?{openingStock:opening,openingWarehouseId:warehouse,openingDate}:{})},product?t("تم تعديل المنتج"):t("تم إنشاء المنتج"));
      close();
    } catch(err){setError(err.message);setBusy(false)}
  }
  const prices=(buy,unit,carton,set)=><div className="p2-prices">
    <label>{buy?t("سعر الشراء للفرد"):t("سعر البيع للفرد")}<Num placeholder="0" value={unit} onChange={v=>set([v,false])}/></label>
    {hasBox&&<label>{buy?txt("سعر شراء الكرتون","Achat / carton"):txt("سعر بيع الكرتون","Vente / carton")}<Num placeholder="0" value={carton} onChange={v=>set([v,true])}/></label>}
  </div>;
  return <form className="panel product-form p2-product" onSubmit={save}>
    <div className="product-form-head"><div><h2>{product?t("تعديل المنتج"):t("إضافة منتج جديد")}</h2></div>
      <button type="button" className="icon" aria-label={t("إغلاق")} onClick={close}><X/></button></div>
    <div className="p2-content">
      <div className="p2-info">
        <label>{t("اسم المنتج")}<input autoFocus required value={name} onChange={e=>setName(e.target.value)}/></label>
        <label>{t("الفئة")}<Picker value={category} onChange={setCategory} options={categories.map(c=>({value:c.id,label:c.name}))} placeholder={t("بدون فئة")} searchPlaceholder={t("ابحث عن فئة")} allowEmpty floating/></label>
      </div>
      <div className="p2-pack-size"><Package size={19}/><div><b>{txt("الفرد والكرتون","Unité et carton")}</b>
        <small>{txt("اترك العدد فارغًا إذا كنت تبيع بالفرد فقط","Laisser vide pour la vente à l’unité")}</small></div>
        <label>{txt("عدد الأفراد في الكرتون","Unités par carton")}<Num value={size} placeholder={txt("مثلاً 20","Ex. 20")} onChange={value=>{
          if(value===""&&hasBox){
            setPurchase([pieceCost,false]);setSale([piecePrice,false]);
            if(+boxes){setQty(String(opening));setBoxes("")}
          }
          setSize(value);
        }}/></label></div>
      {invalidSize&&<small role="alert">{txt("أدخل عددًا صحيحًا من 2 فما فوق للكرتون","Saisir un nombre entier ≥ 2")}</small>}
      <div className="p2-price-group">{prices(true,pieceCost,boxCost,setPurchase)}{prices(false,piecePrice,boxPrice,setSale)}</div>
      <button type="button" aria-expanded={advanced} className="p2-expand" onClick={()=>setAdvanced(!advanced)}>
        {txt("خيارات إضافية","Options supplémentaires")}<ChevronDown size={16}/></button>
      {advanced&&<div className="p2-extra">
        {!product&&canAdjustOpening&&<Frame title={t("رصيد البداية")} className="p2-opening">
          <div className="p2-info">
          {hasBox&&<label>{txt("عدد الكراتين","Cartons")}<Num placeholder="0" value={boxes} onChange={setBoxes}/></label>}
          <label>{txt("عدد الأفراد","Unités en vrac")}<Num placeholder="0" value={qty} onChange={setQty}/></label>
          {opening>0&&<label>{t("مخزن رصيد البداية")}<select value={warehouse} onChange={e=>setWarehouse(e.target.value)}>{warehouses.map(w=><option key={w.id} value={w.id}>{w.name}</option>)}</select></label>}
          </div>
          {opening>0&&<label className="p2-opening-date">{t("invoice.accountingDate")}<input type="date" dir="ltr" required value={openingDate} onChange={e=>setOpeningDate(e.target.value)}/></label>}
          {opening>0&&<div className="p2-stock-total">{txt("إجمالي المخزون","Stock total")} <strong>{decimal(opening)} {txt("فرد","unités")}</strong></div>}
        </Frame>}
        {product&&<small>{txt("المخزون الحالي محفوظ. عدّل كميته من تصحيح المخزون.","Stock conservé. Utiliser la correction de stock pour modifier la quantité.")}</small>}
        <div className="p2-info">
          <label>{t("تاريخ انتهاء الصلاحية — اختياري")}<input type="date" dir="ltr" value={expiry} onChange={e=>setExpiry(e.target.value)}/></label>
          <label>{t("الباركود")}<input autoComplete="off" dir="ltr" value={barcode} onKeyDown={e=>{if(e.key==="Enter")e.preventDefault()}} onChange={e=>setBarcode(e.target.value)}/></label>
        </div>
        <div className="p2-info">
          <label>{txt("سعر الفرد بالجملة","Prix de gros par unité")}<Num value={wholesale} onChange={setWholesale}/></label>
          <label>{t("ملاحظة عن المنتج — اختياري")}<input value={note} onChange={e=>setNote(e.target.value)}/></label>
        </div>
      </div>}
      {invalidStock&&<small role="alert">{txt("راجع الكميات وسعر الشراء ومخزن البداية","Vérifier les quantités, le prix d’achat et le dépôt")}</small>}
      {error&&<small role="alert">{error}</small>}
    </div>
    <div className="product-form-actions"><button type="button" className="soft" onClick={close}>{t("إلغاء")}</button><button className="primary" disabled={busy||!name.trim()||invalidSize||invalidStock}>{product?t("حفظ التعديلات"):t("حفظ المنتج")}</button></div>
  </form>
}
