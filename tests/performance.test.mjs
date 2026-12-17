import assert from "node:assert/strict";
import test from "node:test";
import Database from "better-sqlite3";
import { ensureDatabaseSchema, SqliteDatabase } from "../lib/sqlite.ts";
import { buildReport, buildSalesPerformance, parseReportFilters } from "../lib/reports.ts";
import { rankProducts, summarizePerformance } from "../lib/performance.ts";

const day="2026-12-17", at=day+"T12:01:00.000Z";
const product=(id,extra={})=>({id,sku:id,name:"Product "+id,...extra});
const line=(id,q,cost=8)=>({id:id+q,productId:id,quantity:q,unitPrice:10,lineTotal:q*10,costAtSale:cost});
const sale=(id,lines,extra={})=>({
  id,number:"S-"+id,kind:"sale",status:"posted",warehouseId:"w",occurredAt:at,lines,
  total:lines.reduce((sum,l)=>sum+l.lineTotal,0),paymentMethod:"cash",...extra
});
function setup(t){
  const db=new SqliteDatabase(new Database(":memory:"));
  t.after(()=>db.close());ensureDatabaseSchema(db);
  return db;
}

test("performance uses accounting dates and signed posted sales, one settlement per invoice",async t=>{
  const db=setup(t);
  await db.collection("products").insertMany([product("a"),product("b"),product("c"),product("d",{isArchived:true})]);
  await db.collection("documents").insertMany([
    sale("normal",[line("a",20),line("a",2),line("b",3)],{paidTotal:150,dueTotal:100}),
    sale("earlier",[line("a",100)],{invoiceDateVersion:1,businessDate:"2026-11-30"}),
    sale("legacy",[line("b",2)],{businessDate:"2026-11-30",paidTotal:20}),
    sale("void",[line("a",100)],{status:"voided"}),
    sale("buy",[line("b",50)],{kind:"purchase"}),
    sale("ret",[line("a",1)],{kind:"return",parentDocumentId:"normal"}),
    sale("buyret",[line("a",12)],{kind:"return",parentDocumentId:"buy"})
  ]);
  const source=await db.collection("documents").find().toArray();
  const result=await buildSalesPerformance(db,"2026-12-15",day);
  assert.equal(result.series.length,3);
  assert.deepEqual(result.series.map(p=>p.revenue),[0,0,260]);
  assert.deepEqual(result.totals,{key:"total",revenue:260,count:2,profit:52,costKnown:true,paid:170,due:100});
  const sales=await buildReport(db,parseReportFilters(new URL("http://localhost/?type=sales&from=2026-12-15&to="+day)));
  assert.equal(result.totals.revenue,sales.summary.netSales);
  assert.equal(result.totals.profit,sales.summary.profit);
  for(const [by,mode,expected] of [["units","top",["a","b"]],["invoices","top",["b","a"]],["revenue","bottom",["b","a"]],["units","idle",["c"]]])
    assert.deepEqual(rankProducts(result.products,by,mode).map(p=>p.id),expected);
  assert.equal(result.products.find(p=>p.id==="a").invoices,1);
  assert.deepEqual(await db.collection("documents").find().toArray(),source);
});
test("edits and voids refresh rankings and missing cost stays unknown",async t=>{
  const db=setup(t);
  await db.collection("products").insertOne(product("p"));
  await db.collection("documents").insertOne(sale("edit",[line("p",1,null)]));
  assert.equal((await buildSalesPerformance(db,day,day)).totals.costKnown,false);
  await db.collection("documents").updateOne({id:"edit"},{$set:{lines:[line("p",21)],total:210,revision:1}});
  const after=await buildSalesPerformance(db,day,day);
  assert.equal(after.totals.profit,42);
  assert.equal(after.products[0].units,21);
  await db.collection("documents").updateOne({id:"edit"},{$set:{status:"voided"}});
  const end=await buildSalesPerformance(db,day,day);
  assert.equal(end.totals.revenue,0);
  assert.equal(end.totals.count,0);
  assert.equal(rankProducts(end.products,"units","idle").length,1);
});
test("monthly buckets cover the entire interval and handle empty days",()=>{
  const result=summarizePerformance("2026-11-30","2027-02-03",[],[],[]);
  assert.deepEqual(result.series.map(p=>p.key),["2026-11","2026-12","2027-01","2027-02"]);
  assert.throws(()=>summarizePerformance(day,"2026-12-16",[],[],[]));
  assert.throws(()=>summarizePerformance("2026-02-31",day,[],[],[]));
});
test("the complete period counts even when more than one report page exists",async t=>{
  const db=setup(t);
  await db.collection("products").insertOne(product("p"));
  await db.collection("documents").insertMany(Array.from({length:214},(_,i)=>sale(String(i),[line("p",1)],{paidTotal:10})));
  const info=await buildSalesPerformance(db,day,day);
  assert.equal(info.totals.count,214);assert.equal(info.products[0].units,214);assert.equal(info.totals.paid,2140);
});
