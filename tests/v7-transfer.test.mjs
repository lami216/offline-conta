import test from "node:test";
import assert from "node:assert/strict";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import Database from "better-sqlite3";
import {ensureDatabaseSchema,SqliteDatabase,transferState} from "../lib/sqlite.ts";
import {linkMirror,remaining,deliverBatch,disconnectMirror} from "../lib/mirror-outbox.ts";
import {freezeSnapshot,frozenProducts,sendInventory,InventoryError} from "../lib/v7-transfer.ts";
import {pumpMirror,enroll} from "../lib/unified-access.ts";

const binding={storeId:"local",shopId:"demo",shopName:"Demo",origin:"https://example.invalid",keyHash:"test",deviceId:"AKD-1111-2222-3333-4444-5555"};
const cfg={origin:binding.origin,keyHash:"test",deviceKey:"test-device-key"};
async function create(file=":memory:"){
  const db=new SqliteDatabase(new Database(file));
  ensureDatabaseSchema(db);
  await db.collection("productCategories").insertOne({id:"c",name:"Food"});
  await db.collection("products").insertOne({id:"p",name:"Milk",categoryId:"c",note:"private",stocks:{w:"3",s:2},packSize:20,pieceCost:2,piecePrice:3,boxCost:40,boxPrice:60});
  await linkMirror(db,binding);
  return db;
}
test("inventory snapshot is redacted, transactional and retried after a concurrent sale",async t=>{
  const db=await create();t.after(()=>db.close());
  await assert.rejects(sendInventory(db,binding,async()=>{throw Error("offline")}));
  await sendInventory(db,binding,async rows=>{
    assert.deepEqual(rows,[{id:"p",name:"Milk",category:"Food",price:3,cost:2,packSize:20,stock:5,boxCost:40,boxPrice:60}]);
    await db.collection("products").updateOne({id:"p"},{$set:{stocks:{s:1,w:3}}});
  });
  await sendInventory(db,binding,async rows=>assert.equal(rows[0].stock,4));
  await sendInventory(db,binding,async()=>assert.fail("already sent"));
  assert.equal(remaining(db),1);
  assert.equal(await freezeSnapshot(db,binding),false);
  await deliverBatch(db,binding,async rows=>rows.map(r=>r.id));
  await db.collection("products").updateOne({id:"p"},{$set:{stocks:{s:-1}}});
  await sendInventory(db,binding,async rows=>assert.equal(rows[0].stock,-1));
  await assert.rejects(freezeSnapshot(db,binding),InventoryError);
  assert.equal(transferState(db.native),null);
  await db.collection("products").updateOne({id:"p"},{$set:{stocks:{w:12}}});
  assert.equal(await freezeSnapshot(db,binding),true);
  assert.equal(frozenProducts(db,binding)[0].stock,12);
});
test("a lost promotion response freezes the shop across restarts and recovers by status without replay",async t=>{
  const folder=mkdtempSync(join(tmpdir(),"conta-v7-test-")),file=join(folder,"demo.sqlite");
  let db=await create(file);
  t.after(()=>{db.close();rmSync(folder,{recursive:true,force:true})});
  const old=globalThis.fetch;
  t.after(()=>{globalThis.fetch=old});
  for(const [k,v] of Object.entries({NODE_ENV:"test",ALKARNA_TEST_DEVICE_ID:binding.deviceId})){
    const prior=process.env[k];process.env[k]=v;
    t.after(()=>{if(prior===undefined)delete process.env[k];else process.env[k]=prior});
  }
  await deliverBatch(db,binding,async rows=>rows.map(r=>r.id));
  await freezeSnapshot(db,binding);
  let promoted=false,count=0;
  globalThis.fetch=async(url,options)=>{
    const body=JSON.parse(options.body);
    assert.equal(body.deviceId,binding.deviceId);
    assert.equal(body.deviceKey,cfg.deviceKey);
    if(url.endsWith("/status"))return Response.json({mode:promoted?"cloud":"mirror",requested:!promoted});
    if(url.endsWith("/login"))return Response.json({status:"approved",mode:"cloud",shopId:"wrong",ticket:"unused"});
    assert.equal(url,binding.origin+"/v7/device/promote");
    assert.equal(body.products[0].stock,5);
    promoted=true;count++;
    throw Error("network disconnected");
  };
  assert.equal((await (await pumpMirror(cfg,db)).json()).transfer,"frozen");
  db.close();
  db=new SqliteDatabase(new Database(file));
  assert.equal(transferState(db.native),"frozen");
  assert.throws(()=>disconnectMirror(db),/online only/);
  assert.throws(()=>db.native.exec("DELETE FROM products"),/online only/);
  assert.equal((await (await pumpMirror(cfg,db)).json()).transfer,"cloud");
  assert.equal(transferState(db.native),"cloud");
  assert.equal(count,1);
  await assert.rejects(db.collection("documents").insertOne({id:"test"}),/online only/);
  assert.equal((await enroll(cfg,{username:"fake",password:"sample"},false,binding)).status,403);
});
