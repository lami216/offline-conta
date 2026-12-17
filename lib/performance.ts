import { invoiceEffectiveDay, validInvoiceDay } from "./invoice-dates.ts";

export type Metric = "revenue" | "paid" | "profit" | "due" | "count";
export type SalesPoint = Record<Metric,number> & { key:string; costKnown:boolean };
export type RankedProduct = {
  id:string; name:string; sku:string; units:number; invoices:number; revenue:number;
  archived:boolean; activity:boolean;
};
export type Performance = {
  from:string; to:string; monthly:boolean; totals:SalesPoint; series:SalesPoint[]; products:RankedProduct[];
};
type Row = Record<string,unknown>;
const amount=(v:unknown)=>Number.isFinite(Number(v))?Number(v):0;
const point=(key:string):SalesPoint=>({key,revenue:0,paid:0,due:0,count:0,profit:0,costKnown:true});
export function shiftDay(day:string,offset:number){
  const instant=new Date(day+"T00:00:00Z");
  instant.setUTCDate(instant.getUTCDate()+offset);
  return instant.toISOString().slice(0,10);
}
// Facts carry the same signed quantities, revenue and historic cost flags as the sales report.
// Header settlements belong to an invoice and must never be added once per product.
export function summarizePerformance(from:string,to:string,documents:Row[],facts:Row[],catalog:Row[]):Performance {
  if(!validInvoiceDay(from)||!validInvoiceDay(to)||from>to||Date.parse(to)-Date.parse(from)>3660*86400000)
    throw new Error("الفترة غير صالحة");
  const monthly=Date.parse(to)-Date.parse(from)>=60*86400000;
  const group=(day:string)=>monthly?day.slice(0,7):day;
  const buckets=new Map<string,SalesPoint>();
  for(let day=from;;day=shiftDay(day,1)){
    const key=group(day);
    if(!buckets.has(key))buckets.set(key,point(key));
    if(day===to)break;
  }
  const byInvoice=new Map<string,SalesPoint>();
  for(const doc of documents){
    if(doc.status!=="posted"||(doc.kind!=="sale"&&doc.kind!=="return"))continue;
    const day=invoiceEffectiveDay(doc),id=String(doc.id);
    if(day<from||day>to||byInvoice.has(id))continue;
    const bucket=buckets.get(group(day));
    if(!bucket)continue;
    byInvoice.set(id,bucket);
    if(doc.kind==="sale"){
      bucket.count++;
      bucket.paid+=amount(doc.paidTotal);
      bucket.due+=amount(doc.dueTotal);
    }
  }
  const products=new Map<string,RankedProduct>();
  const invoices=new Map<string,Set<string>>();
  const add=(id:string,name:unknown,sku:unknown,archived:boolean)=>{
    const row={id,name:String(name||sku||id),sku:String(sku??""),archived,activity:false,units:0,invoices:0,revenue:0};
    products.set(id,row);
    return row;
  };
  for(const p of catalog)add(String(p.id),p.name,p.sku,!!p.isArchived);
  for(const fact of facts){
    const docId=String(fact.documentId),bucket=byInvoice.get(docId);
    if(!bucket)continue;
    const revenue=amount(fact.revenue),units=amount(fact.quantity);
    bucket.revenue+=revenue;
    if(fact.costKnown===false||fact.profit==null)bucket.costKnown=false;
    else bucket.profit+=amount(fact.profit);
    const id=String(fact.productId??"");
    if(!id||id==="null"||id==="undefined")continue;
    const p=products.get(id)??add(id,fact.product,fact.sku,true);
    p.activity=true;
    p.units+=units;
    p.revenue+=revenue;
    if(units>0){
      const seen=invoices.get(id)??new Set<string>();
      seen.add(docId);
      invoices.set(id,seen);
      p.invoices=seen.size;
    }
  }
  const totals=point("total"),series=[...buckets.values()];
  for(const b of series){
    totals.count+=b.count;totals.revenue+=b.revenue;totals.paid+=b.paid;totals.due+=b.due;
    totals.profit+=b.profit;totals.costKnown&&=b.costKnown;
  }
  return {from,to,monthly,totals,series,products:[...products.values()].filter(p=>!p.archived||p.activity)};
}
export type Ranking = "units"|"invoices"|"revenue";
export function rankProducts(products:RankedProduct[],key:Ranking,mode:"top"|"bottom"|"idle"){
  return products.filter(p=>mode==="idle"?!p.archived&&!p.activity:p.activity&&p[key]>0)
    .sort((a,b)=>(mode==="bottom"?1:-1)*(a[key]-b[key])||a.name.localeCompare(b.name,"ar")||a.id.localeCompare(b.id));
}
