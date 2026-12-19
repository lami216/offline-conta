import test from "node:test";
import assert from "node:assert/strict";
import { editorIsCurrent, sendAccountingCommand, newInvoiceDayFields, invoiceDayChoice, invoiceDayFields, invoiceEditorDay } from "../app/invoice-editor-date.ts";

import { formatDate } from "../app/domain.ts";
import { formatInvoiceDayLabel } from "../app/i18n/formatting.ts";
import { invoiceTableDate, invoiceDateSortValue } from "../app/invoice-date-display.ts";
import { translate } from "../app/i18n/messages.ts";

test("the warning, printed period and invoice date sort keep the same calendar day across midnight", () => {
  const saved = process.env.TZ;
  try {
    for (const zone of ["Africa/Nouakchott", "America/Los_Angeles", "Pacific/Kiritimati"]) {
      process.env.TZ = zone;
      const before = "2025-12-31", after = "2026-01-01";
      assert.equal(formatDate(after), "01/01/2026");
      for (const [locale, expected] of [["ar", ["31 ديسمبر 2025", "1 يناير 2026"]], ["fr", ["31 décembre 2025", "1 janvier 2026"]]]) {
        const previous = formatInvoiceDayLabel(locale, before), day = formatInvoiceDayLabel(locale, after);
        // ar-MR uses دجمبر in some ICU releases and ديسمبر in others.
        assert.deepEqual([previous.replace("دجمبر","ديسمبر"), day], expected);
        const lines = translate(locale, "changes.correctDate", {previous,day}).split("\n");
        assert(lines[0].includes(previous) && lines[1].includes(day));
      }
      for (const kind of ["sale","purchase"]) {
        const first = {kind, invoiceDateVersion:1, businessDate:before, occurredAt:"2026-01-20T00:04:00.000Z"};
        const second = {kind, invoiceDateVersion:1, businessDate:after, occurredAt:"2026-01-18T23:59:00.000Z"};
        assert(Date.parse(invoiceDateSortValue(first)) < Date.parse(invoiceDateSortValue(second)));
      }
    }
  } finally {
    if (saved === undefined) delete process.env.TZ;
    else process.env.TZ = saved;
  }
});

test("an old confirmation cannot be used after a different day begins",async()=>{
  let day="2026-12-14";
  const seen=[];
  const result=await newInvoiceDayFields("2026-12-10", async (selected,current)=>{
    seen.push([selected,current]);
    day="2026-12-17";
    return seen.length===1;
  },()=>day);
  assert.equal(result,null);
  assert.deepEqual(seen,[["2026-12-10","2026-12-14"],["2026-12-10","2026-12-17"]]);
  assert.deepEqual(await newInvoiceDayFields(day,async()=>assert.fail("today is implicit"),()=>day),{});
  assert.deepEqual(await newInvoiceDayFields("2026-12-14",async()=>true,()=>day),{businessDate:"2026-12-14",confirmedOn:day});
  const value=invoiceTableDate("2026-12-14",new Date(2026,11,17,10,15).toISOString(),"التاريخ المحتسب","وقت التسجيل الفعلي");
  assert.match(value,/14\/12\/2026.*التاريخ المحتسب.*وقت التسجيل الفعلي.*17\/12\/2026.*10:15/);
});

test("a reloaded draft cannot adopt another document revision or write a missing invoice",()=>{
  const version={id:"a",revision:3};
  const invoice={...version,status:"posted"};
  assert.ok(editorIsCurrent(null,null,null));
  assert.ok(editorIsCurrent("a",version,invoice));
  for(const other of [null,{...invoice,revision:4},{...invoice,id:"b"},{...invoice,status:"voided"}]) {
    assert.equal(editorIsCurrent("a",version,other),false);
  }
  assert.equal(editorIsCurrent("a",null,invoice),false);
});
test("ordinary submits never request date approval, cancellation never writes and the reviewed request is immutable",async t=>{
  const payload=JSON.stringify({type:"purchase.post",businessDate:"2026-12-14"});
  const calls=[];
  t.mock.method(globalThis,"fetch",async (_url,options)=>{
    calls.push(options);
    return Response.json(options.headers["X-Invoice-Date-Review"]==="prepare"
      ? {day:"2026-12-14",today:"2026-12-17",previous:null,ticket:"specific-ticket"}:{id:"saved"});
  });
  await sendAccountingCommand(payload);
  assert.equal(calls.length,1);
  assert.equal(calls[0].headers["X-Invoice-Date-Review"],undefined);
  assert.equal(await sendAccountingCommand(payload,async()=>false),null);
  assert.equal(calls.length,2);
  const result=await sendAccountingCommand(payload,async preview=>{
    assert.equal(preview.day,"2026-12-14");
    assert.equal(preview.today,"2026-12-17");
    return true;
  });
  assert.equal((await result.json()).id,"saved");
  assert.equal(calls.length,4);
  assert.equal(calls[2].headers["Idempotency-Key"],calls[3].headers["Idempotency-Key"]);
  assert.equal(calls[2].body,calls[3].body);
  assert.equal(calls[3].headers["X-Invoice-Date-Review"],"specific-ticket");
});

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
