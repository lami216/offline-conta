import { summarizePerformance } from "../lib/performance.ts";
import { localShopDay, invoiceCreateDateTime } from "../lib/invoice-dates.ts";
import { isReportChange } from "../lib/activity-changes.ts";
import { calculatePartyFinancialSummaries } from "../app/party-metrics.ts";
import { round, split, lockPack } from "./math.mjs";

const key="alkarna-preview-v7:";
function scopedStorage(){
  const memory=new Map();
  return {
    getItem(id){try{return window.sessionStorage.getItem(key+id)}catch{return memory.get(id)??null}},
    setItem(id,v){try{window.sessionStorage.setItem(key+id,v)}catch{memory.set(id,v)}},
    removeItem(id){try{window.sessionStorage.removeItem(key+id)}catch{memory.delete(id)}},
    clear(){memory.clear();try{for(const id of Object.keys(window.sessionStorage))if(id.startsWith(key))window.sessionStorage.removeItem(id)}catch{}}
  };
}
export const storage=scopedStorage();
export async function resetDemo(confirmAction){
  const fr=document.documentElement.lang==="fr";
  const message=fr?"Effacer les essais de cet onglet et rétablir les exemples ?":"إعادة المعاينة إلى الأمثلة الأولى ومسح التجارب في هذا التبويب؟";
  if(await confirmAction({message,tone:"danger",confirmLabel:fr?"Rétablir":"إعادة"})){storage.clear();window.location.reload()}
}
const actor={type:"local",name:"بيانات تجريبية"};
const find=(rows,id)=>rows.find(x=>x.id===id);
const makeId=()=>globalThis.crypto.randomUUID?.()||Array.from(crypto.getRandomValues(new Uint32Array(4))).join("-");
const requireValue=(valid,message)=>{if(!valid)throw Error(message)};
const getName=(db,method)=>method==="note"?"دين":find(db.paymentAccounts,method)?.name;
const settlement=(db,allocations)=>allocations.map(a=>getName(db,a.method)+" "+a.amount).join(" + ");
function sample(){
  const data={principal:{principalType:"owner",name:"معاينة",permissions:[]},
    currency:{code:"MRU",availableCodes:["MRU"]},branding:{storeName:"الكرنه",storeLogoDataUrl:"",storePhone:"",storeAddress:"",registrationNumber:"",taxNumber:"",footerNote:"",nameFont:"tahoma",nameFontSize:24,nameFontWeight:800},
    nextProductCode:114,nextDocumentSequences:{sale:101,purchase:51,expense:1},documents:[],events:[],
    financialMovements:[],movements:[],accountTransfers:[],employees:[],expenseCategories:[],partyFinancialSummaries:[],
    warehouses:[{id:"main",name:"المخزن الرئيسي",isSalesDefault:true}],
    categories:[{id:"food",name:"مواد غذائية"},{id:"drink",name:"مشروبات"},{id:"fruit",name:"تمور وفواكه"},{id:"home",name:"مواد تنظيف"},{id:"snack",name:"بسكويت وحلويات"}],
    parties:[["client","أحمد سالم","customer"],["client2","مريم محمد","customer"],["client3","الحسن علي","customer"],["client4","فاطمة سيدي","customer"],["client5","سالم محمود","customer"],["supplier","مؤسسة الأمانة","supplier"],["supplier2","تجارة الوفاء","supplier"]].map(([id,name,partyType])=>({id,name,phone:"",partyType,receivable:0,payable:0,net:0})),
    paymentAccounts:[["cash","نقدي","#148060"],["bankily","بنكيلي","#3159a0"],["masrivi","مصرفي","#c27818"],["seddad","السداد","#a7354d"]].map(([id,name,color])=>({id,name,code:id,color,icon:"wallet",isActive:true,allowNegativeBalance:false,openingBalance:50000,balance:50000,income:0,expenses:0,purchaseTotal:0})),
    products:[["milk","حليب كامل الدسم",20,8,10,120],["water","ماء معدني 1.5 لتر",6,9,12,66],["juice","عصير برتقال",12,15,20,84],["tea","شاي أخضر",0,32,40,50],["sugar","سكر أبيض 1 كغ",10,25,30,90],
      ["rice","أرز محلي 1 كغ",10,26,32,260],["coffee","قهوة محمصة",12,38,50,160],
      ["dates","تمر 500 غ",10,32,45,210],["oil","زيت نباتي 1 لتر",6,45,55,120],
      ["soap","صابون",24,8,12,200],["flour","دقيق 1 كغ",10,16,21,200],
      ["biscuits","بسكويت بالحليب",24,7,10,280],["salt","ملح 500 غ",10,4,5,140]].map(([id,name,packSize,pieceCost,piecePrice,openingStock],i)=>({
      id,name,sku:String(i+101),barcode:"",categoryId:({water:"drink",juice:"drink",tea:"drink",coffee:"drink",dates:"fruit",soap:"home",biscuits:"snack"})[id]||"food",packSize,pieceCost,piecePrice,boxCost:pieceCost*packSize,boxPrice:piecePrice*packSize,openingStock,
      wholesalePrice:null,openingWarehouseId:"main",openingCost:pieceCost,lastPurchaseCost:pieceCost,lastPurchaseCostSource:"opening",stocks:{main:openingStock}}))};
  const prior=new Date();prior.setDate(prior.getDate()-2);
  function invoice(type,id,q,price,method="cash",extra={}){
    const entry={productId:id,quantity:String(q),piecePrice:String(price),unitPrice:String(price),actualQuantity:""};
    return transact(data,{type,warehouseId:"main",tenders:[{method,amount:null}],lines:[{...entry,quantity:q,piecePrice:price,unitPrice:price,entry}],...extra});
  }
  // Standalone demo only. Build real sample invoices, so graphs react to edits and voids.
  const basket=["rice","coffee","dates","oil","soap","flour","biscuits","salt"];
  const days=[3,5,2,4,1,6,5,2,3,4,5,1,2,6,3,4,2,4,2,5,3,1,4,3,5,2,4,3,2];
  const clients=["client","client2","client3","client4","client5",null];
  const history=[];
  const today=new Date();
  const start=new Date(today.getFullYear(),0,1);
  const levels=[22,29,24,36,30,45,38,52,43,57,49,61];
  for(let month=0;month<12;month++){
    for(let n=0;n<5;n++){
      const date=new Date(start.getFullYear()-1,month,2+n*5,8+(n*3+month)%13,15);
      history.push([basket[(month*2+n)%basket.length],Math.ceil(levels[(month+3)%12]*(2+n%4)/7),date]);
    }
  }
  for(let month=0;month<12;month++){
    for(let n=0;n<9;n++){
      const date=new Date(start.getFullYear(),month,1+n*3,8+((month*3+n*5)%14),n*5);
      if((today.getTime()-date.getTime())<30*86400000)continue;
      history.push([basket[(month*2+n)%basket.length],Math.ceil(levels[month]*(3+(n%4))/7),date]);
    }
  }
  for(const p of data.products){
    if(basket.includes(p.id)){p.openingStock+=1450;p.stocks.main+=1450}
  }
  data.nextDocumentSequences.sale=Math.max(1,101-days.length*3-history.length);
  for(const [index,[sku,units,date]] of history.entries()){
    const p=find(data.products,sku);
    invoice("sale.post",sku,units,p.piecePrice,index%2?"bankily":"cash",{demoTime:date,partyId:clients[(index+Math.floor(index/7))%clients.length]});
  }
  for(let offset=days.length;offset>=1;offset--){
    const day=new Date();day.setDate(day.getDate()-offset);
    for(let i=0;i<3;i++){
      const sku=basket[(offset*3+i)%basket.length],p=find(data.products,sku);
      const units=days[offset-1]+(i===1?2:0)+(sku==="rice"?7:sku==="biscuits"?6:0);
      day.setHours(8+((offset*3+i*7)%14),5+offset,0,0);
      invoice("sale.post",sku,units,p.piecePrice,i===0?"bankily":"cash",{demoTime:new Date(day),partyId:clients[(offset+i*2)%6]});
    }
  }
  invoice("purchase.post","juice",12,15,"cash",{partyId:"supplier"});
  invoice("sale.post","tea",2,40,"cash",{businessDate:localShopDay(prior),partyId:"client2"});
  const id=invoice("sale.post","juice",2,20,"bankily",{partyId:"client"});
  invoice("sale.update","juice",3,20,"bankily",{partyId:"client",documentId:id});
  invoice("sale.post","water",4,12);
  invoice("sale.post","milk",2,10,"note",{partyId:"client2"});
  return data;
}

function log(db,action,entityType,id,before,after){
  const obj=after||before, invoice=entityType==="document";
  db.events.unshift({id:makeId(),sequence:db.events.length+1,recordedAt:new Date().toISOString(),action,entityType,entityId:id,actor,origin:"live",
    reference:invoice?String(obj.sequence):obj.name,documentKind:obj.kind,businessDate:obj.businessDate,
    changes:[{entityId:id,entityType,before:before?structuredClone(before):null,after:after?structuredClone(after):null}]});
}
function rebuild(db){
  db.financialMovements=[];db.movements=[];
  for(const a of db.paymentAccounts)Object.assign(a,{balance:a.openingBalance,income:0,expenses:0,purchaseTotal:0});
  for(const p of db.products)Object.assign(p,{stocks:{[p.openingWarehouseId]:p.openingStock||0},lastPurchaseCost:p.openingCost||null,lastPurchaseCostSource:p.openingCost?"opening":null});
  for(const p of db.parties)Object.assign(p,{receivable:0,payable:0,net:0});
  for(const doc of [...db.documents].reverse()){
    if(doc.status!=="posted")continue;
    const sale=doc.kind==="sale",sign=sale?1:-1,w=doc.warehouseId;
    const reference={documentId:doc.id,documentNumber:doc.number,type:doc.kind,partyId:doc.partyId,occurredAt:doc.occurredAt,recordedAt:doc.recordedAt,businessDate:doc.businessDate,operationDateVersion:1};
    for(const line of doc.lines){
      const p=find(db.products,line.productId);
      p.stocks[w]=round((p.stocks[w]||0)-sign*line.quantity);
      requireValue(p.stocks[w]>=0,"الكمية تتجاوز رصيد المخزن");
      if(!sale)Object.assign(p,{lastPurchaseCost:line.unitPrice,lastPurchaseCostSource:"purchase",lastPurchaseAt:doc.occurredAt});
      db.movements.unshift({...reference,id:doc.id+p.id,productId:p.id,warehouseId:w,quantity:line.quantity,delta:-sign*line.quantity,direction:sale?"out":"in",unitCost:line.costAtSale??line.unitPrice});
    }
    for(const alloc of doc.allocations){
      if(alloc.method==="note")continue;
      const account=find(db.paymentAccounts,alloc.method);
      requireValue(account,"وسيلة دفع غير متاحة");
      account.balance=round(account.balance+sign*alloc.amount);
      account[sale?"income":"expenses"]+=alloc.amount;
      if(!sale)account.purchaseTotal+=alloc.amount;
      if(!account.allowNegativeBalance)requireValue(account.balance>=0,"رصيد وسيلة الدفع غير كافٍ");
      db.financialMovements.unshift({...reference,id:doc.id+alloc.method,direction:sale?"in":"out",paymentMethod:account.id,amount:alloc.amount});
    }
    if(doc.partyId){
      const party=find(db.parties,doc.partyId);
      party.net=round(party.net+sign*doc.dueTotal);
      party.payable=Math.max(0,-party.net);party.receivable=Math.max(0,party.net);
    }
  }
  db.partyFinancialSummaries=calculatePartyFinancialSummaries(db.documents,db.financialMovements);
}
function transact(db,b){
  const [kind,op]=b.type.split(".");
  if(kind==="party"||kind==="trader"||kind==="warehouse"||kind==="payment-account"||kind==="product-category"){
    const group=kind==="warehouse"?db.warehouses:kind==="payment-account"?db.paymentAccounts:kind==="product-category"?db.categories:db.parties;
    const prev=find(group,b.id||b.partyId);
    const name=String(b.name||"").trim();requireValue(name,"أدخل الاسم");
    const id=prev?.id||makeId();
    const row={...prev,id,name};
    if(group===db.parties)Object.assign(row,{partyType:kind==="trader"?"trader":b.partyType||prev?.partyType,phone:b.phone||""});
    if(group===db.paymentAccounts)Object.assign(row,{openingBalance:+b.openingBalance||prev?.openingBalance||0,code:id,isActive:true,color:b.color});
    if(prev)group[group.indexOf(prev)]=row;else group.push(row);
    log(db,b.type,group===db.parties?"party":kind,id,prev,row);rebuild(db);return id;
  }
  if(kind==="product"){
    const prev=find(db.products,b.id);
    const id=prev?.id||makeId(),p={...prev,id,sku:prev?.sku||String(db.nextProductCode++)};
    if(op==="delete"||op==="restore")p.isArchived=op==="delete";
    else{
      requireValue(b.name.trim(),"أدخل اسم المنتج");
      requireValue(!db.products.some(x=>x.id!==id&&b.barcode&&x.barcode===b.barcode),"الباركود مستخدم لمنتج آخر");
      for(const key of ["name","categoryId","barcode","expiryDate","note"])p[key]=b[key];
      for(const key of ["pieceCost","piecePrice","wholesalePrice","boxCost","boxPrice","packSize"])p[key]=b[key]===""?null:+b[key];
      if(!prev)Object.assign(p,{openingStock:b.openingStock,openingPieces:b.openingPieces,openingCartons:b.openingCartons,openingWarehouseId:b.openingWarehouseId,openingDate:b.businessDate??b.openingDate,openingCost:b.openingStock?p.pieceCost:null});
    }
    if(prev)db.products[db.products.indexOf(prev)]=p;else db.products.unshift(p);
    rebuild(db);log(db,b.type,"product",id,prev,p);return id;
  }
  requireValue(["sale","purchase"].includes(kind),"هذه العملية خارج نطاق المعاينة");
  const sale=kind==="sale",old=find(db.documents,b.documentId),id=old?.id||makeId();
  requireValue(op==="post"||old?.kind===kind,"الفاتورة غير موجودة");
  if(op==="void"){
    const after={...old,status:"voided",voidedAt:new Date().toISOString()};
    db.documents[db.documents.indexOf(old)]=after;rebuild(db);log(db,b.type,"document",id,old,after);return id;
  }
  const lines=b.lines.map(l=>{
    const p=find(db.products,l.productId);
    const quantity=+l.quantity,unitPrice=+(sale?l.piecePrice:l.unitPrice);
    requireValue(quantity>0&&unitPrice>0&&Number.isFinite(quantity*unitPrice),"راجع الكمية والسعر");
    const lineTotal=l.lineTotal??Math.round(quantity*unitPrice);
    const costAtSale=old?.lines.find(a=>a.productId===l.productId)?.costAtSale??p.lastPurchaseCost??p.pieceCost;
    const entry=lockPack(p,l.entry,sale?"piecePrice":"unitPrice");
    return {productId:p.id,description:p.name,quantity,unitPrice,lineTotal,entry,...(l.lineTotal!=null?{lineTotalMode:"exact"}:{}),
      ...(sale?{costAtSale,grossProfit:round(lineTotal-quantity*costAtSale)}:{})};
  });
  const total=round(lines.reduce((v,l)=>v+l.lineTotal,0)), result=split(total,b.tenders,db.paymentAccounts);
  requireValue(!result.reason,"راجع توزيع مبالغ الدفع");
  const party=find(db.parties,b.partyId);
  requireValue(!result.needsParty||party&&(party.partyType==="trader"||party.partyType===(sale?"customer":"supplier")),"يلزم تحديد صاحب الدين");
  const sequence=old?.sequence??db.nextDocumentSequences[kind]++;
  const current=b.demoTime instanceof Date?b.demoTime:new Date();
  const doc={...(old||{...invoiceCreateDateTime(b.businessDate,current),recordedDay:localShopDay(current)}),id,sequence,kind,number:String(sequence),status:"posted",
    revision:old?old.revision+1:0,partyId:party?.id||null,partyName:party?.name||(sale?"بيع مباشر":"شراء مباشر"),warehouseId:b.warehouseId,
    warehouseName:find(db.warehouses,b.warehouseId)?.name,lines,total,paidTotal:result.paid,cashAmount:result.paid,dueTotal:result.due,
    tenders:b.tenders,allocations:result.allocations,paymentMethod:result.multi?"split":b.tenders[0].method,
    settlementLabel:settlement(db,result.allocations),paymentAccountName:settlement(db,result.allocations),pricingMode:b.pricingMode||"retail"};
  if(old)db.documents[db.documents.indexOf(old)]=doc;else db.documents.unshift(doc);
  log(db,b.type,"document",id,old,doc);
  rebuild(db);return id;
}

function activity(db,q){
  const through=+(q.get("through")??db.events.length),page=+q.get("page")||1,pageSize=+q.get("pageSize")||50;
  const filtered=db.events.filter(r=>{
    const day=localShopDay(new Date(r.recordedAt));
    if(q.get("scope")==="changes"&&!isReportChange(r))return false;
    if(r.sequence>through||day<q.get("from")||q.get("to")&&day>q.get("to"))return false;
    if(q.get("actorId")&&q.get("actorId")!==r.actor.type)return false;
    for(const k of ["action","entityType"])if(q.get(k)&&q.get(k)!==r[k])return false;
    const term=(q.get("search")||"").trim().toLowerCase();
    const c=r.changes[0];
    return !term||[r.reference,r.actor.name,c.before?.partyName,c.after?.partyName,c.after?.name,c.before?.name,c.after?.businessDate,c.after?.settlementLabel].some(v=>String(v||"").toLowerCase().includes(term));
  });
  return {total:filtered.length,rows:filtered.slice((page-1)*pageSize,page*pageSize),through,page,pageSize,actions:[...new Set(filtered.map(r=>r.action))],actors:[actor]};
}
export function installDemo(){
  let db;
  try{db=JSON.parse(storage.getItem("data"))}catch{}
  if(!db)db=sample();
  storage.setItem("data",JSON.stringify(db));
  window.fetch=async(input,opts={})=>{
    const {pathname,searchParams:q}=new URL(String(input),"https://preview.invalid");
    try {
      if(pathname==="/api/license/status")return Response.json({valid:true});
      if(pathname==="/api/bootstrap")return Response.json(db);
      if(pathname==="/api/command"){
        const next=structuredClone(db),id=transact(next,JSON.parse(opts.body));
        db=next;storage.setItem("data",JSON.stringify(db));return Response.json({id});
      }
      if(pathname==="/api/activity")return Response.json(activity(db,q));
      if(pathname==="/api/history"){
        let rows=db[q.get("resource")==="stockMovements"?"movements":q.get("resource")]||[];
        rows=rows.filter(d=>(!q.get("id")||d.id===q.get("id"))&&(!q.get("kind")||d.kind===q.get("kind"))&&(!q.get("q")||JSON.stringify(d).includes(q.get("q"))));
        return Response.json({rows,total:rows.length,page:1,pageSize:100});
      }
      if(pathname==="/api/reports"&&q.get("view")==="performance"){
        const facts=db.documents.filter(d=>d.kind==="sale"&&d.status==="posted").flatMap(d=>d.lines.map(l=>({
          documentId:d.id,productId:l.productId,product:l.description,quantity:l.quantity,revenue:l.lineTotal,
          profit:l.grossProfit,costKnown:l.costAtSale!=null
        })));
        return Response.json(summarizePerformance(q.get("from"),q.get("to"),db.documents,facts,db.products,db.categories));
      }
      if(pathname==="/api/reports"&&["sales","purchases"].includes(q.get("type"))){
        const kind=q.get("type")==="sales"?"sale":"purchase";
        const rows=db.documents.filter(d=>d.kind===kind&&d.status==="posted"&&(!q.get("from")||d.businessDate>=q.get("from"))&&(!q.get("to")||d.businessDate<=q.get("to"))).map(d=>({...d,documentId:d.id,party:d.partyName,paid:d.paidTotal,due:d.dueTotal,profit:d.lines.reduce((s,l)=>s+(l.grossProfit||0),0)}));
        return Response.json({rows,summary:{total:rows.reduce((s,d)=>s+d.total,0)},total:rows.length,page:1,pageSize:100});
      }
      return Response.json({error:"المعاينة مخصّصة للفواتير والمنتجات وسجل التعديلات"},{status:400});
    }catch(e){return Response.json({error:e.message},{status:400})}
  };
}
