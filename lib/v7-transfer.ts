import {freezeForTransfer,transferState,type SqliteDatabase} from "./sqlite.ts";
import {mirrorBinding,remaining,trackInventory,type Binding} from "./mirror-outbox.ts";
import {stockNumber} from "./stock-numbers.ts";

export class InventoryError extends Error{}
type Row=Record<string,unknown>;
function check(allowed:boolean){
  if(!allowed)throw new InventoryError("inventory");
}
function decimal(value:unknown,negative=false){
  const n=stockNumber(value);
  if(n===null||n<(negative?-1e12:0)||n>1e12)throw new InventoryError("inventory");
  return Number(n.toFixed(6));
}
function paired(box:unknown,unit:number,size:number){
  // A later purchase may have changed the current cost without changing
  // the old package field. Retain only coherent, explicit package totals.
  if(box!=null&&Math.abs(decimal(box)/size-unit)<=0.000001)return decimal(box);
  return decimal(unit*size);
}
function snapshot(db:SqliteDatabase,cloud:boolean){
  const ids=new Set<string>();
  const products=[];
  const query=db.native.prepare(`SELECT p.data_json,json_extract(c.data_json,'$.name') AS category
    FROM products p LEFT JOIN product_categories c ON c.record_key=json_extract(p.data_json,'$.categoryId')
    ORDER BY p.record_key`);
  for(const r of query.iterate() as Iterable<{data_json:string;category?:string}>){
    const row=JSON.parse(r.data_json) as Row;
    if(row.isArchived||row.isDeleted)continue;
    const id=String(row.id??"").trim(),name=String(row.name??"").trim(),category=String(r.category??"").trim();
    check(products.length<50000&&!!id&&id.length<=160&&!ids.has(id)&&!!name&&name.length<=250&&category.length<=250);
    ids.add(id);
    const packSize=Number(row.packSize||1);
    check(Number.isSafeInteger(packSize)&&packSize>=1&&packSize<=1e8);
    const stocks=row.stocks??{};
    check(typeof stocks==="object"&&!Array.isArray(stocks));
    let total=0;
    for(const item of Object.values(stocks)){
      const value=stockNumber(item);
      if(value===null)throw new InventoryError("inventory");
      total+=value;
    }
    const stock=decimal(total,!cloud);
    if(cloud)check(Math.abs(stock-total)<=Math.max(1e-12,Math.abs(total)*Number.EPSILON*4));
    const cost=decimal(row.pieceCost??row.lastPurchaseCost??row.openingCost??0);
    const price=decimal(row.piecePrice??0);
    products.push({id,name,category,packSize,stock,cost,price,boxPrice:paired(row.boxPrice,price,packSize),boxCost:paired(row.boxCost,cost,packSize)});
  }
  check(Buffer.byteLength(JSON.stringify(products))<16*1024*1024-8192);
  return products;
}
function assertSame(db:SqliteDatabase,binding:Binding){
  if(JSON.stringify(mirrorBinding(db))!==JSON.stringify(binding))throw Error("Store changed");
}
type Sender=(products:ReturnType<typeof snapshot>)=>Promise<void>;
export async function sendInventory(db:SqliteDatabase,binding:Binding,send:Sender){
  const batch=await db.transaction(async()=>{
    assertSame(db,binding);
    trackInventory(db);
    const row=db.native.prepare("SELECT revision,sent FROM v7_inventory WHERE id=1").get() as {revision:number;sent:number};
    return row.revision===row.sent?null:{revision:row.revision,products:snapshot(db,false)};
  });
  if(!batch)return;
  await send(batch.products);
  await db.transaction(async()=>{
    assertSame(db,binding);
    // A concurrent checkout must leave the next upload pending.
    db.native.prepare("UPDATE v7_inventory SET sent=? WHERE id=1 AND revision=?").run(batch.revision,batch.revision);
  });
}
// Only a locally confirmed promotion may create the durable freeze. No
// accounting rows, outbox entries or binding can change after this commit.
export async function freezeSnapshot(db:SqliteDatabase,binding:Binding){
  return db.transaction(async()=>{
    assertSame(db,binding);
    if(transferState(db.native))throw Error("Already transferring");
    if(remaining(db))return false;
    trackInventory(db);
    const products=snapshot(db,true);
    freezeForTransfer(db.native,JSON.stringify(products));
    return true;
  });
}
export function frozenProducts(db:SqliteDatabase,binding:Binding){
  assertSame(db,binding);
  const row=db.native.prepare("SELECT payload FROM v7_transfer WHERE id=1 AND state='frozen'").get() as {payload:string}|undefined;
  if(!row?.payload)throw Error("No pending transfer");
  return JSON.parse(row.payload) as ReturnType<typeof snapshot>;
}
export async function markCloud(db:SqliteDatabase,binding:Binding){
  await db.transaction(async()=>{
    assertSame(db,binding);
    db.native.prepare("UPDATE v7_transfer SET state='cloud',payload=NULL WHERE id=1").run();
  });
}
