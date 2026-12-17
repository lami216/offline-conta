// Build-time adapter. Reuse the real shell, table, date control, history, and editor guards.
// Fail on source drift rather than silently bundling payment logic into the wrong screen.
function once(src, needle, value) {
  const parts=src.split(needle);
  if(parts.length!==2)throw Error("Expected one match for "+needle.slice(0,80)+", found "+(parts.length-1));
  return parts.join(value);
}
function span(src,start,end,value){
  const a=src.indexOf(start),b=src.indexOf(end,a+start.length);
  if(a<0||b<0)throw Error("Missing preview anchor "+start);
  return src.slice(0,a)+value+src.slice(b);
}
function editor(s,sale){
  const kind=sale?"sale":"purchase",field=sale?"piecePrice":"unitPrice";
  const row=sale?"l":"line", product=sale?"p":"product", party=sale?"العميل":"المورد";
  const which=sale?"customer":"supplier";
  const repl=(find,value)=>{s=once(s,find,value)};
  repl('[payment, setPayment] = useSessionDraft("'+kind+'-payment", "")',
       '[tenders,setTenders] = useSessionDraft("'+kind+'-parts", [{method:"",amount:null}])');
  const orig=sale?'total = invoiceDraftInvoiceTotal(details.map(item=>item.l), "piecePrice"),':'const total = invoiceDraftInvoiceTotal(details.map(item=>item.line),"unitPrice");';
  repl(orig,(sale?'':'const ')+'accounted = lines.map(l=>normalizeLine(data.products.find(p=>p.id===l.productId),l,"'+field+'")), '+ 
    'total=invoiceDraftInvoiceTotal(accounted,"'+field+'"), state=split(total,tenders,data.paymentAccounts), payment=state.needsParty?"note":tenders[0].method, '+
    'setPayment=()=>setTenders([{method:"",amount:null}]), incomplete=!!state.reason||(state.needsParty&&!partyId)'+(sale?',':';'));
  repl('lines, payment, partyId,','lines, tenders, partyId,');
  repl('payment !== "" || invoiceDay','(tenders.length>1 || tenders[0].method!=="") || invoiceDay');
  repl('const loadedLines = document.lines.map(line => ({','const loadedLines = document.lines.map(line => restoreEntry(line,"'+field+'") || ({countUnit:"piece",forceUnit:"piece",packSnapshot:{size:0},');
  repl('const loadedPayment = document.paymentMethod ?? "note",','const loadedParts = document.tenders || [{method:document.paymentMethod??"note",amount:null}],');
  repl('setPayment(loadedPayment);','setTenders(loadedParts);');
  repl('payment: loadedPayment,','tenders: loadedParts,');
  repl('try{validateInvoiceDraftAmounts(lines,','if(incomplete)return; try{validateInvoiceDraftAmounts(accounted,');
  repl('patch.lineTotal!==undefined?updateInvoiceLineAmount(line,"'+field+'","total",patch.lineTotal)',
    'patch.lineTotal!==undefined?(editAmount(product,line,"'+field+'",patch.lineTotal)??updateInvoiceLineAmount(line,"'+field+'","total",patch.lineTotal))');
  repl('invoiceDraftTotalText('+row+',"'+field+'")',row+'.lineTotal ?? invoiceDraftTotalText(normalizeLine('+product+','+row+',"'+field+'"),"'+field+'")');
  const quantityField='<Num value={'+row+'.quantity} onChange={value => '+(sale?'updateSaleLine':'updatePurchaseLine')+'('+product+', { quantity: value })} />';
  repl(quantityField,'<MixedQuantity product={'+product+'} line={'+row+'} field="'+field+'" change={next=>setLines(prev=>prev.map(x=>x.productId===next.productId?next:x))}>'+quantityField.replace('<Num ', '<Num ariaLabel={tr("الكمية")} ')+'</MixedQuantity>');
  const priceField='<Num value={'+row+'.'+field+'} onChange={value => '+(sale?'updateSaleLine':'updatePurchaseLine')+'('+product+', { '+field+': value })} />';
  const commitPrice='onBlur={()=>setLines(prev=>prev.map(x=>x.productId==='+row+'.productId&&x.priceTouched&&+x.'+field+'>0?lockPack('+product+',x,"'+field+'"):x))}';
  repl(priceField,'<span className="price-entry" '+commitPrice+'>'+priceField.replace('<Num ', '<Num ariaLabel={tr("السعر")} ')+'</span><PriceBasis product={'+product+'} line={'+row+'} field="'+field+'"/>');
  repl('updateInvoiceLineAmount(line,"'+field+'","quantity",patch.quantity)',
       'updateInvoiceLineAmount({...line,manualPack:undefined},"'+field+'","quantity",patch.quantity)');
  repl('updateInvoiceLineAmount(line,"'+field+'","price",patch.'+field+')',
    'updateInvoiceLineAmount({...line,priceTouched:true,forceUnit:undefined},"'+field+'","price",patch.'+field+')');
  repl('updateInvoiceLineAmount(line,"'+field+'","quantity",String(val(line.quantity)+1))',
    'incrementPack('+product+',line,"'+field+'")');
  if(sale){
    repl('{ ...lineFor(p), piecePrice: String(sellingPrice(p, priceMode)) }','{ ...lineFor(p), forceUnit:"piece", piecePrice: String(sellingPrice(p, priceMode)) }');
    repl('if (val(existing.quantity) >= available)', 'if (packing(p,incrementPack(p,existing,"piecePrice"),"piecePrice").pieces > available)');
    repl('validateSaleDraft(lines,','validateSaleDraft(accounted,');
    repl('paidAmount: payment === "note" ? 0 : total,','paidAmount:state.paid,');
    repl('lines: lines.map((l) => ({','tenders,allocations:state.allocations,lines: accounted.map((l,i) => ({entry:lines[i],');
    repl('setLines(current => applyPriceMode(current, data.products, mode).map(resetInvoiceLineAmount));',
      'setLines(current=>applyPriceMode(current,data.products,mode).map((l,i)=>repricePack(data.products.find(p=>p.id===l.productId),current[i],l.piecePrice)));');
  }else{
    repl('[purchaseLineFor(product), ...current]','[{...purchaseLineFor(product),forceUnit:"piece"}, ...current]');
    repl('lines: lines.map(line => ({ productId:', 'tenders,allocations:state.allocations,lines: accounted.map((line,i) => ({entry:lines[i],productId:');
  }
  const begin=s.indexOf('<div className="invoice-meta-row"');
  const a=s.indexOf(sale?'<div className="pos-customer-compact"':'<div className="purchase-supplier"',begin);
  const b=s.indexOf('</div><InvoiceAccountingDate',a);
  if(begin<0||a<0||b<0)throw Error("Missing checkout");
  s=s.slice(0,begin)+'<PaymentPanel draft={tenders} setDraft={setTenders} hasLines={!!lines.length} selectRef={paymentRef} result={state} accounts={data.paymentAccounts} partyId={partyId} partyLabel={tr("'+party+'")} partyField={<>'+s.slice(a,b)+'</>}/>'+s.slice(b+6);
  repl('...(payment!=="note"&&!payment?', '...(state.reason?');
  repl('|| (payment === "note" ? !partyId : !payment)} onClick=', '|| incomplete} onClick=');
  s=s.replace('payment === "note" ? tr("اختر '+party+'") : tr("'+(sale?'بيع':'شراء')+' مباشر")','tr("اختر '+party+'")');
  if(!s.includes('id:"'+which+'"'))throw Error("Missing customer guard");
  return s;
}
export function compose(src) {
  const sale=src.indexOf("function Pos("),buy=src.indexOf("function Purchases("),end=src.indexOf("function Expenses(",buy);
  if(sale<0||buy<0||end<0)throw Error("No editor boundary");
  let s=src.slice(0,sale)+editor(src.slice(sale,buy),true)+editor(src.slice(buy,end),false)+src.slice(end);
  s=once(s,'<ProductForm key=', '<PackProduct Picker={SearchableSelect} Num={Num} Frame={FramedSection} key=');
  s=once(s,'function paymentName(record:DocumentRecord,data:BootstrapData){','function paymentName(record:DocumentRecord,data:BootstrapData){if(record.settlementLabel)return record.settlementLabel;');
  s=once(s,'if (credit) return `${customer} · ${tr("ملاحظة")}`;', 'if(credit)return customer+" · "+(document.dueTotal<document.total?money(document.dueTotal)+" ":"")+(window.document.documentElement.lang==="ar"?"دين":"Crédit");');
  s=span(s,'<form action="/api/auth/logout"', '</form>', '<form onSubmit={e=>{e.preventDefault();resetDemo(confirmAction)}}><button className="logout-button" title="إعادة ضبط بيانات المعاينة" aria-label="إعادة ضبط بيانات المعاينة"><RefreshCw/></button>');
  s=span(s,'<form action="/api/auth/logout"', '</form>', '<form onSubmit={e=>{e.preventDefault();resetDemo(confirmAction)}}><button className="logout-button" title="إعادة ضبط بيانات المعاينة" aria-label="إعادة ضبط بيانات المعاينة"><RefreshCw/><span>{locale==="ar"?"إعادة":"Rétablir"}</span></button>');
  s=s.replace('data.principal.principalType==="local"&&<strong>{tr("دخول مباشر")}</strong>','<strong>{locale==="ar"?"معاينة":"Démo"}</strong>');
  s=once(s,'const normalized=e.target.value.replace(",",".")','const normalized=e.target.value.replace(/[٠-٩]/g,c=>String(c.charCodeAt(0)-1632)).replace(/[۰-۹]/g,c=>String(c.charCodeAt(0)-1776)).replace(/[٫,]/g,".")');
  return 'import {PaymentPanel,PackProduct,PriceBasis,MixedQuantity} from "../preview/controls.jsx";\n'+
    'import {split,normalizeLine,editAmount,restoreEntry,packing,lockPack,repricePack,incrementPack} from "../preview/math.mjs";\n'+
    'import {resetDemo} from "../preview/store.mjs";\n'+s;
}
