import test from "node:test";
import assert from "node:assert/strict";
import { invoiceDayChoice, invoiceDayFields, invoiceEditorDay } from "../app/invoice-editor-date.ts";

const today="2026-12-19", tomorrow="2026-12-20", previous="2026-12-17";
test("an automatic new invoice follows midnight and leaves the server in control of its day",()=>{
  const automatic=invoiceDayChoice(today,null,today);
  assert.equal(automatic,"");
  assert.equal(invoiceEditorDay(automatic,null,tomorrow),tomorrow);
  assert.deepEqual(invoiceDayFields(automatic,null),{});
  const explicit=invoiceDayChoice(previous,null,today);
  assert.equal(invoiceEditorDay(explicit,null,tomorrow),previous);
  assert.deepEqual(invoiceDayFields(explicit,null),{businessDate:previous});
});

for(const kind of ["sale","purchase"])test(kind+" corrections to today stay explicit after midnight and unchanged edits never write a new day",()=>{
  const invoice={kind,businessDate:previous,invoiceDateVersion:1,occurredAt:"2026-12-18T23:59:59.999Z",revision:2};
  assert.equal(invoiceEditorDay("",invoice,today),previous);
  assert.equal(invoiceEditorDay("",invoice,tomorrow),previous);
  assert.deepEqual(invoiceDayFields("",invoice),{});
  const corrected=invoiceDayChoice(today,invoice,today);
  assert.equal(invoiceEditorDay(corrected,invoice,tomorrow),today);
  assert.deepEqual(invoiceDayFields(corrected,invoice),{businessDate:today,expectedRevision:2});
  assert.equal(invoiceDayChoice(previous,invoice,today),"");
  assert.deepEqual(invoiceDayFields(previous,invoice),{});
  assert.equal(invoiceEditorDay("",null,tomorrow),tomorrow);
  const older={kind,occurredAt:invoice.occurredAt};
  assert.equal(invoiceEditorDay("",older,today),"2026-12-18");
  assert.deepEqual(invoiceDayFields("",older),{});
  assert.deepEqual(invoiceDayFields(today,older),{businessDate:today,expectedRevision:0});
});
