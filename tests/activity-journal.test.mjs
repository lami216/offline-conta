import assert from 'node:assert/strict';
import test, { before, beforeEach, after } from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { randomUUID } from 'node:crypto';

let directory, sqlite, db, auth, command, activityGET, backup, activity, payroll;
const environment = new Map(), origin = 'http://127.0.0.1:3416';
before(async () => {
  directory=await mkdtemp(join(tmpdir(),'alkarna-activity-'));
  for(const [key,value] of Object.entries({NODE_ENV:'test',ALKARNA_DESKTOP:'1',ALKARNA_USER_DATA:directory,ALKARNA_DATABASE_PATH:join(directory,'fixture.sqlite'),ALKARNA_LICENSE_STATE_PATH:join(directory,'license.json'),ALKARNA_LICENSE_DISABLE_REGISTRY:'1',ALKARNA_TEST_LICENSE_BYPASS:'1'})){environment.set(key,process.env[key]);process.env[key]=value;}
  sqlite=await import('../lib/sqlite.ts');sqlite.closeDatabase();db=sqlite.initializeDatabase();auth=await import('../lib/auth.ts');
  ({POST:command}=await import('../app/api/command/route.ts'));({GET:activityGET}=await import('../app/api/activity/route.ts'));
  backup=await import('../lib/backup.ts');activity=await import('../lib/activity.ts');payroll=await import('../lib/payroll.ts');
});
beforeEach(async () => {
  await db.dropDatabase();
  await db.collection('users').insertOne({id:'owner',username:'owner',usernameNormalized:'owner',name:'Synthetic owner',owner:true,isActive:true,permissions:[],passwordHash:auth.hashPassword('Synthetic-only-password')});
  await db.collection('warehouses').insertOne({_id:'w',name:'Synthetic warehouse',isSalesDefault:true});
  await db.collection('paymentAccounts').insertOne({id:'cash',code:'cash',name:'Synthetic cash',balance:1000,openingBalance:1000,isActive:true});
  await db.collection('products').insertOne({id:'p',sku:'501',name:'Synthetic item',stocks:{w:0},piecePrice:30});
});
after(async () => {
  sqlite?.closeDatabase();for(const [key,value] of environment){if(value===undefined)delete process.env[key];else process.env[key]=value;}
  if(directory){const target=resolve(directory);assert(target.startsWith(resolve(tmpdir())+sep)&&target.split(sep).at(-1).startsWith('alkarna-activity-'));await rm(target,{recursive:true,force:true});}
});
const cookie=user=>'conta_session='+auth.createSession(user?{principalType:'user',userId:user}:{principalType:'owner'});
async function post(body,{key=randomUUID(),user}={}){
  const request=new Request(origin+'/api/command',{method:'POST',headers:{Host:'127.0.0.1:3416',Origin:origin,'Content-Type':'application/json',Cookie:cookie(user),'Idempotency-Key':key},body:JSON.stringify(body)});
  if (body.businessDate && ['sale.post','purchase.post'].includes(body.type)){
    const preview=request.clone();
    preview.headers.set('X-Invoice-Date-Review','prepare');
    const result=await command(preview);
    assert.equal(result.status,200);
    request.headers.set('X-Invoice-Date-Review',(await result.json()).ticket);
  }
  const response=await command(request);
  return {status:response.status,body:await response.json()};
}
async function ok(body,options){const result=await post(body,options);assert.equal(result.status,200,JSON.stringify(result));return result.body.id;}
async function read(params={},user){const response=await activityGET(new Request(origin+'/api/activity?'+new URLSearchParams(params),{headers:{Cookie:cookie(user)}}));return {status:response.status,body:await response.json()};}
const journal=()=>db.collection('auditEvents').find({action:'activity.operation',activityVersion:1}).sort({sequence:1}).toArray();
const snapshot=async()=>(await backup.createNativeBackup(db)).collections;
const purchase=()=>({type:'purchase.post',warehouseId:'w',paymentMethod:'cash',lines:[{productId:'p',quantity:2,unitPrice:10}]});
const sale=()=>({type:'sale.post',warehouseId:'w',paymentMethod:'cash',lines:[{productId:'p',quantity:1,piecePrice:30}]});

test('changes projection excludes ordinary posts, paginates after filtering and preserves the journal', async()=>{
  const usual = await ok(purchase());
  const other = await ok({...sale(), businessDate:"2020-03-01"});
  const another = await ok({...purchase(), businessDate:"2090-06-09"});
  const plain = await ok(sale());
  await ok({...sale(), type:"sale.update", documentId:plain, lines:[{productId:"p",quantity:1,piecePrice:32}]});
  const all = await read();
  assert.equal(all.body.total,5);
  const result=await read({scope:"changes"});
  assert.equal(result.body.total,3);
  assert.deepEqual(result.body.rows.map(r=>r.entityId),[plain,another,other]);
  assert(!result.body.rows.some(r=>r.entityId===usual));
  assert.equal(result.body.rows[0].action,"sale.update");
  const page=await read({scope:"changes",export:"1",page:"2",pageSize:"1"});
  assert.equal(page.body.total,3);
  assert.equal(page.body.rows[0].entityId,another);
  assert.equal((await read({scope:"changes",action:"sale.post"})).body.total,1);
  assert.equal((await journal()).length,5);
});

test('date corrections capture effective invoice days and filter by the edit clock for modern and legacy sales and purchases', async () => {
  const { localShopDay } = await import('../lib/invoice-dates.ts');
  const actor = { type:'owner', id:'owner', name:'Synthetic owner' };
  const documents = db.collection('documents');
  const stamp = '2018-02-28T23:59:59.000Z';
  const start = new Date();
  for (const kind of ['sale', 'purchase']) for (const legacy of [false, true]) {
    const id = kind + (legacy ? '-legacy' : '-modern');
    const source = {id,kind,status:'posted',number:id,occurredAt:stamp,createdAt:stamp,revision:1,
      ...(legacy ? {businessDate:'1999-01-01'} : {businessDate:'2018-02-21',invoiceDateVersion:1,recordedAt:stamp})};
    await documents.insertOne(source);
    const update = values => activity.activityMutation(db,kind+'.update',{documentId:id},actor,
      () => documents.updateOne({id},{$set:values}));
    await update({businessDate:'2020-02-29',revision:2,invoiceDateVersion:1});
    await update({revision:3});
    const result = await read({scope:'changes',action:kind+'.update',search:id,export:'1',
      from:localShopDay(start),to:localShopDay()});
    assert.equal(result.status,200);
    assert.equal(result.body.total,1);
    const row = result.body.rows[0], change = row.changes.find(c => c.entityId === id);
    assert.equal(row.businessDate,'2020-02-29');
    assert(Date.parse(row.recordedAt) >= start.getTime());
    assert.equal(change.before.businessDate,legacy ? '2018-02-28' : '2018-02-21');
    assert.equal(change.after.businessDate,'2020-02-29');
    assert.equal(change.before.occurredAt,stamp);
    assert.equal(change.after.occurredAt,stamp);
    if (legacy) assert.equal(change.before.recordedAt,undefined);
  }
  assert.equal((await read({scope:'changes',from:'2018-01-01',to:'2020-12-31'})).body.total,0);
});

test('real POST journals one committed operation with real actor/time and curated before/after; retry does not repeat it',async()=>{
  const started=Date.now(),body=purchase(),key=randomUUID(),id=await ok(body,{key}),rows=await journal();
  assert.equal(rows.length,1);const event=rows[0];
  assert.equal(event.operation,'purchase.post');assert.deepEqual(event.actor,{type:'owner',id:'owner',name:'Synthetic owner'});
  assert.equal(event.entityId,id);assert.equal(event.entityType,'document');assert(Date.parse(event.recordedAt)>=started&&Date.parse(event.recordedAt)<=Date.now());
  const product=event.changes.find(change=>change.entityType==='product'),cash=event.changes.find(change=>change.entityType==='payment-account');
  assert.deepEqual([product.before.stocks.w,product.after.stocks.w,cash.before.balance,cash.after.balance],[0,2,1000,980]);
  const stable=await snapshot();assert.equal((await post(body,{key})).status,200);assert.deepEqual(await snapshot(),stable);
  const saleId=await ok(sale());const shown=await read();assert.equal(shown.status,200);assert.equal(shown.body.rows[0].entityId,saleId);
  assert.equal(shown.body.rows[0].changes.find(change=>change.entityType==='document').after.lines[0].costAtSale,10);
  await ok({type:'sale.void',documentId:saleId});assert.equal((await journal()).length,3);
  assert.deepEqual([(await db.collection('products').findOne({id:'p'})).stocks.w,(await db.collection('paymentAccounts').findOne({id:'cash'})).balance],[2,980]);
});

test('a late activity-write failure rolls back source, balances, generic proofs and receipt, then the identical request retries once',async()=>{
  const before=await snapshot(),key=randomUUID();
  db.native.exec("CREATE TRIGGER fail_activity BEFORE INSERT ON audit_events WHEN json_extract(NEW.data_json,'$.action')='activity.operation' BEGIN SELECT RAISE(ABORT,'synthetic late activity failure'); END");
  try{assert((await post(purchase(),{key})).status>=400);assert.deepEqual(await snapshot(),before);assert.equal(await db.collection('commandReceipts').countDocuments(),0);}finally{db.native.exec('DROP TRIGGER fail_activity');}
  await ok(purchase(),{key});assert.equal((await journal()).length,1);assert.equal((await post(purchase(),{key})).status,200);assert.equal((await journal()).length,1);
});

test('journal view/export are explicit and source ACL hides worker, mixed-trader and bank details from a one-sided viewer',async()=>{
  await ok(purchase());await ok(sale());
  const traderId=await ok({type:'trader.create',name:'Synthetic mixed account'});
  await ok({type:'party-cash.post',partyId:traderId,direction:'receive',amount:5,paymentMethod:'cash'});
  await ok({type:'employee.create',name:'Synthetic worker',startDate:'2026-01-01',amount:0,intervalMonths:1,entitlement:'end'});
  await db.collection('users').insertMany([{id:'plain',name:'Plain',username:'plain',isActive:true,permissions:['reports.view','pos.view']},{id:'viewer',name:'Viewer',username:'viewer',isActive:true,permissions:['activity.view','pos.view','customers.view']},{id:'exporter',name:'Exporter',username:'exporter',isActive:true,permissions:['activity.export','pos.view']}]);
  assert.equal((await read({},'plain')).status,403);assert.equal((await read({export:'1'},'viewer')).status,403);
  const shown=await read({},'viewer');assert.equal(shown.status,200);assert.deepEqual(shown.body.rows.map(row=>row.action),['sale.post']);
  assert(shown.body.rows.every(row=>row.changes.every(change=>!['employee','payment-account'].includes(change.entityType))));
  assert.equal((await read({export:'1'},'exporter')).status,200);
  assert.equal(activity.canReadActivityChange({entityType:'document',entityId:'stock-transfer',before:null,after:{kind:'transfer'}},{principalType:'user',userId:'inventory',name:'Inventory',username:'inventory',permissions:['activity.view','warehouses.inventory.view']}),false,'Inventory history access does not widen the existing transfer-document ACL');
});

test('bank transfer details retain original names, note and amount when editing a legacy movement without an invoice row', async () => {
  await db.collection('paymentAccounts').insertOne({ id:'bank', code:'bank', name:'Synthetic bank', balance:100, openingBalance:100, isActive:true });
  const transfer = { type:'account-transfer.post', fromAccountId:'cash', toAccountId:'bank', amount:30, note:'Older synthetic transfer' };
  const documentId = await ok(transfer);
  await db.collection('documents').deleteOne({ id:documentId });
  await ok({ ...transfer, type:'account-transfer.update', transferId:documentId, amount:45, note:'Updated synthetic transfer' });
  await db.collection('paymentAccounts').updateOne({ id:'bank' }, { $set:{ name:'Renamed bank' } });

  const shown = await read({ action:'account-transfer.update', search:'Synthetic bank' });
  assert.equal(shown.status, 200);
  assert.equal(shown.body.total, 1);
  const event = shown.body.rows[0];
  const change = event.changes.find(item => item.entityId === event.entityId && item.entityType === 'document');
  assert.deepEqual([change.before.total, change.after.total], [30,45]);
  assert.deepEqual([change.before.note, change.after.note], ['Older synthetic transfer','Updated synthetic transfer']);
  assert.deepEqual([change.before.fromAccountName, change.after.toAccountName], ['Synthetic cash','Synthetic bank']);
});

test('a legacy withdrawal without an invoice row still records both amounts and its direction when edited', async () => {
  const documentId = await ok({ type:'account-adjustment.post', accountId:'cash', direction:'withdrawal', amount:19, note:'Legacy synthetic withdrawal' });
  await db.collection('documents').deleteOne({ id:documentId });
  await ok({ type:'account-adjustment.update', documentId, accountId:'cash', direction:'withdrawal', amount:20 });

  const shown = await read({ action:'account-adjustment.update', search:'Legacy synthetic withdrawal' });
  assert.equal(shown.status, 200);
  assert.equal(shown.body.total, 1);
  const change = shown.body.rows[0].changes.find(item => item.entityId === documentId && item.entityType === 'document');
  assert.deepEqual([change.before.total, change.after.total], [19,20]);
  assert.deepEqual([change.before.accountAdjustmentDirection, change.after.accountAdjustmentDirection], ['withdrawal','withdrawal']);
});

test('curated user/settings changes never contain password hashes, cookies, tokens or logo payloads',async()=>{
  const {POST:createUser}=await import('../app/api/settings/users/route.ts');
  const response=await createUser(new Request(origin+'/api/settings/users',{method:'POST',headers:{Origin:origin,Host:'127.0.0.1:3416',Cookie:cookie(),'Content-Type':'application/json'},body:JSON.stringify({username:'synthetic-staff',name:'Synthetic staff',password:'Do-not-copy-this-password',permissions:['pos.view']})}));
  assert.equal(response.status,201,await response.clone().text());
  const events=await journal(),encoded=JSON.stringify(events);assert.equal(events.length,1);assert.equal(events[0].operation,'users.create');
  for(const secret of ['Do-not-copy-this-password','passwordHash','authorization','conta_session','storeLogoDataUrl'])assert(!encoded.includes(secret));
  const curated=activity.activityValues('settings',{_id:'invoice-branding',storeName:'Synthetic store',storeLogoDataUrl:'data:image/png;base64,private-image',passwordHash:'bad',accessToken:'bad'});
  assert.deepEqual(curated,{storeName:'Synthetic store',id:'invoice-branding',logoPresent:true});
});

test('native restore retains the destination journal, imports source history once, keeps proof data intact and rejects conflicting journal identities',async()=>{
  const old=await backup.createNativeBackup(db);await ok(purchase());const first=(await journal())[0];
  await db.transaction(session=>backup.restoreNativeBackup(db,backup.parseAndValidateBackup(JSON.stringify(old)),session));
  assert.equal((await journal()).length,1);assert.equal((await journal())[0].id,first.id);assert.equal(await db.collection('documents').countDocuments(),0);
  const imported=structuredClone(first);imported.id='activity-imported-synthetic';imported._id=imported.id;imported.sequence=1;imported.recordedAt='2020-01-01T00:00:00.000Z';imported.createdAt=imported.recordedAt;
  const incoming=structuredClone(old);incoming.collections.auditEvents.push(imported,{id:'untouched-proof',action:'legacy-proof',before:{retained:true},after:{retained:true}});
  await db.transaction(session=>backup.restoreNativeBackup(db,backup.parseAndValidateBackup(JSON.stringify(incoming)),session));
  const once=await journal();assert.equal(once.length,2);assert.equal(once[1].origin,'imported');assert(once[1].sequence>first.sequence);
  assert.deepEqual((await db.collection('auditEvents').findOne({id:'untouched-proof'})).before,{retained:true});
  await db.transaction(session=>backup.restoreNativeBackup(db,backup.parseAndValidateBackup(JSON.stringify(incoming)),session));assert.deepEqual(await journal(),once);
  const bad=structuredClone(incoming);bad.collections.auditEvents[0].actor.name='Forged change';const stable=await snapshot();
  await assert.rejects(db.transaction(session=>backup.restoreNativeBackup(db,bad,session)),/المعرف نفسه/);assert.deepEqual(await snapshot(),stable);
});

test('cursor polling drains new events while export pages stay bounded to their first through; chronology uses recorded time',async()=>{
  await ok(purchase());await ok(sale());const first=await read({pageSize:'1',export:'1'});assert.equal(first.body.total,2);
  await ok({type:'product.update',id:'p',name:'Synthetic renamed item',piecePrice:31,pieceCost:10,wholesalePrice:null,barcode:'',note:'Searchable literal'});
  const second=await read({pageSize:'1',page:'2',export:'1',through:String(first.body.through)});
  assert.equal(second.body.total,2);assert.notEqual(second.body.rows[0].id,first.body.rows[0].id);
  const poll=await read({after:String(first.body.nextCursor),pageSize:'1'});assert.equal(poll.body.total,1);assert.equal(poll.body.rows[0].action,'product.update');
  assert.equal((await read({after:String(poll.body.nextCursor)})).body.total,0);
  assert.equal((await read({search:'Searchable literal'})).body.total,1);assert.equal((await read({actorId:'owner'})).body.total,3);
  assert.equal((await read({pageSize:'251'})).status,400);assert.equal((await read({from:'2026-02-30'})).status,400);
});

test('automatic payroll records only newly committed source proofs as system events and healthy repeated reads write nothing',async()=>{
  await db.transaction(session=>payroll.handlePayrollCommand(db,session,{type:'employee.create',name:'Synthetic automatic worker',startDate:'2026-11-01',amount:100,intervalMonths:1,entitlement:'beginning'}));
  assert.equal((await journal()).length,0,'Creating the card alone never materializes salary');
  const {GET:bootstrap}=await import('../app/api/bootstrap/route.ts');
  const readBootstrap=()=>bootstrap(new Request(origin+'/api/bootstrap',{headers:{Cookie:cookie()}}));
  const firstRead=await readBootstrap();assert.equal(firstRead.status,200,await firstRead.clone().text());
  const initial=await journal();assert(initial.length>=1);assert(initial.every(row=>row.origin==='system'&&row.actor.type==='system'&&row.operation==='payroll.employee-accrual.automatic'));
  for(const event of initial){const source=await db.collection('documents').findOne({id:event.entityId});assert.equal(source.kind,'employee-accrual');assert.equal(event.changes[0].before,null);assert.equal(event.changes[0].after.total,source.total);}
  const stable=await snapshot();assert.equal((await readBootstrap()).status,200);
  assert.deepEqual(await snapshot(),stable);
});

test('new journal schema is opt-in, rejects bad sequences and keeps an old generic audit record unchanged',async()=>{
  await ok(purchase());const native=await backup.createNativeBackup(db),bad=structuredClone(native);bad.collections.auditEvents.find(row=>row.action==='activity.operation').sequence=-1;
  assert.throws(()=>backup.parseAndValidateBackup(JSON.stringify(bad)),/سجل النشاط/);
  const old={id:'old',action:'sale.update',status:'committed',entityId:'old-document',createdAt:'2020-01-01T00:00:00.000Z'};
  activity.validateActivityRecords([old]);assert.deepEqual(old,{id:'old',action:'sale.update',status:'committed',entityId:'old-document',createdAt:'2020-01-01T00:00:00.000Z'});
  assert.equal(db.native.prepare('SELECT max(version) version FROM schema_migrations').get().version,11);
});
