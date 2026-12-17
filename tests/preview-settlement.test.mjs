import test from "node:test";
import assert from "node:assert/strict";
import { packing, pricePair, normalizeLine, editAmount, split, addMethod, removeMethod } from "../preview/math.mjs";
import { isReportChange } from "../lib/activity-changes.ts";

const p={pieceCost:8,piecePrice:10,boxCost:160,boxPrice:200,packSize:20};
const accounts=["cash","bank","wallet"].map(id=>({id,isActive:true})).concat({id:"old",isActive:false});
const sale=(quantity,price,extra={})=>packing(p,{quantity,piecePrice:price,...extra},"piecePrice");
const cash={method:"cash",amount:null},bank={method:"bank",amount:null};
test("product prices are reversible and changing size respects the last entered price",()=>{
  assert.deepEqual(pricePair("160",20,true),["8","160"]);
  assert.deepEqual(pricePair("10",20,false),["10","200"]);
  assert.deepEqual(pricePair("160",10,true),["16","160"]);
  assert.deepEqual(pricePair("10",10,false),["10","100"]);
});
test("a single carton, a discounted carton, a single item and 21 pieces have distinct stock effects",()=>{
  assert.equal(sale(1,10).pieces,1);assert.equal(sale(1,200).pieces,20);
  assert.equal(sale(1,185).pieces,20);
  const m=sale(21,200);assert.deepEqual([m.boxes,m.rest,m.amount,m.pieces],[1,1,210,21]);
  assert.equal(sale(21,200,{forceUnit:"boxes"}).pieces,420);
  assert.equal(sale(1,200,{forceUnit:"piece"}).pieces,1);
  assert.equal(sale(20,200).amount,200);assert.equal(sale(2,200).amount,400);
});
test("purchase and sale post normalized pieces and unit cost while retaining entered quantity",()=>{
  const l={quantity:"1",unitPrice:"160"};
  const a=normalizeLine(p,l,"unitPrice");
  assert.deepEqual([a.quantity,a.unitPrice,a.lineTotal],["20","8","160"]);
  assert.equal(l.quantity,"1");
  const custom=editAmount(p,{quantity:"21",piecePrice:"200"},"piecePrice","189");
  assert.equal(custom.piecePrice,"180");assert.equal(normalizeLine(p,custom,"piecePrice").piecePrice,"9");
  const historic={...l,packSnapshot:packing(p,l,"unitPrice").snapshot};
  assert.equal(packing({...p,packSize:40},historic,"unitPrice").pieces,20);
  assert.equal(normalizeLine({},l,"unitPrice"),l);
});
test("split can have three funding accounts plus a residual debt",()=>{
  const draft=addMethod([cash],split(210,[cash],accounts));
  draft[0].amount="100";assert.equal(split(210,draft,accounts).rows[1].amount,110);
  draft[1].amount="60";const r=split(210,draft,accounts);
  assert.deepEqual([r.paid,r.due,r.needsParty,r.implicit,r.reason],[160,50,true,true,""]);
  const three=addMethod(draft,r);assert.equal(split(210,three,accounts).rows[2].amount,50);
  three[2].amount="20";assert.equal(split(210,three,accounts).due,30);
  assert.equal(split(210,removeMethod(three,1),accounts).due,0);
});
test("explicit debt is a tender and never money received",()=>{
  const all=split(100,[{method:"note"}],accounts);
  assert.deepEqual([all.due,all.paid,all.needsParty,all.reason],[100,0,true,""]);
  const partial=split(100,[{...cash,amount:"35"},{method:"note",amount:null}],accounts);
  assert.deepEqual([partial.due,partial.paid,partial.needsParty,partial.reason],[65,35,true,""]);
  assert.equal(split(0.3,[{...cash,amount:"0.1"},bank],accounts).rows[1].amount,0.2);
});
test("invalid, excessive, duplicate and disabled allocations are blocked",()=>{
  for(const [a,b] of [[-1,5],[101,1],[0,100],["",100],["x",2],[40,61]])assert(split(100,[{...cash,amount:a},{...bank,amount:b}],accounts).reason);
  assert(split(100,[{...cash,amount:1},cash],accounts).reason);
  assert(split(100,[{method:"old"}],accounts).reason);
});
test("edits report separates actual recording day from event time and ignores metadata-only updates",()=>{
  const after={kind:"sale",businessDate:"2026-12-12",recordedAt:"2026-12-11T23:58:00Z",recordedDay:"2026-12-12",total:100};
  const row={action:"sale.post",entityType:"document",entityId:"a",changes:[{entityType:"document",entityId:"a",before:null,after}]};
  assert.equal(isReportChange(row),false);
  after.businessDate="2026-12-10";assert(isReportChange(row));
  row.action="sale.update";row.changes[0].before={...after,revision:1,updatedAt:"2026-11-26"};
  assert.equal(isReportChange(row),false);
  after.total=101;assert(isReportChange(row));
  row.action="sale.void";assert(isReportChange(row));
  row.action="party-cash.post";assert.equal(isReportChange(row),false);
});
