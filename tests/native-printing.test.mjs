import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import printing from '../desktop/printing.cjs';
const {createPrintingService, registerPrintingHandlers, normalizePrintSettings, makePrintOptions, makePdfOptions} = printing;
const A = {name:'THERMAL-QUEUE', displayName:'POS 80', isDefault:true, status:0};
const B = {name:'Office-A4', displayName:'Office', isDefault:false, status:0};
const PDF = {name:'Microsoft Print to PDF', displayName:'Microsoft Print to PDF', isDefault:false, status:0};
const defaultSettings = {deviceName:null, profile:'a4'};
const aSettings = {deviceName:A.name, profile:'thermal80'};
const bSettings = {deviceName:B.name, profile:'a4'};
function clone(value) { return structuredClone(value); }
function makeSender(printers = [A,B,PDF], results = [{success:true}]) {
  return Object.assign(new EventEmitter(), {
    calls: [], printers: clone(printers), results: [...results],
    async getPrintersAsync() { return clone(this.printers); },
    print(options, done) {
      this.calls.push(clone(options));
      const next = this.results.shift() || {success:true};
      if (next.throw) throw new Error('printer spool failure');
      if (next.hold) this.callback = done;
      else queueMicrotask(() => done(next.success, next.reason));
    },
  });
}
async function fixture(t, timeoutMs = 1000) {
  const folder = await mkdtemp(join(tmpdir(),'alkarna-print-test-'));
  t.after(async () => rm(folder,{recursive:true,force:true}));
  const logs=[];
  const service = createPrintingService({getUserData:()=>folder,stamp:line=>logs.push(line),timeoutMs});
  return {folder,service,logs};
}

test('unconfigured silent invoice never falls through to Windows default or a dialog', async t => {
  const {service}=await fixture(t);
  const sender=makeSender();
  assert.deepEqual(await service.getSettings(),defaultSettings);
  assert.deepEqual(await service.print(sender,{...defaultSettings,silent:true}),{ok:false,error:'printer-not-configured'});
  assert.equal(sender.calls.length,0);
});

test('test prints exact Windows default name silently, saves only after acceptance, persists across independent service instances', async t => {
  const {folder,service}=await fixture(t);
  const sender=makeSender([A,B],[{hold:true}]);
  const pending=service.test(sender,{deviceName:null,profile:'thermal80',paperHeightMicrons:130000});
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(service.isBusy(),true);
  assert.deepEqual(await service.getSettings(),defaultSettings);
  assert.equal(sender.calls[0].silent,true);
  assert.equal(sender.calls[0].deviceName,A.name);
  assert.deepEqual(sender.calls[0].pageSize,{width:80000,height:130000});
  sender.callback(true);
  assert.deepEqual(await pending,{ok:true,settings:aSettings});
  assert.deepEqual(JSON.parse(await readFile(join(folder,'printing-settings.json'),'utf8')),aSettings);
  assert.deepEqual((await readdir(folder)).sort(),['printing-settings.json']);
  const restarted=createPrintingService({getUserData:()=>folder});
  assert.deepEqual(await restarted.getSettings(),aSettings);
  const changedDefault=makeSender([{...A,isDefault:false},{...B,isDefault:true}]);
  assert.deepEqual(await restarted.print(changedDefault,{...aSettings,silent:true,paperHeightMicrons:150000}),{ok:true});
  assert.equal(changedDefault.calls[0].silent,true);
  assert.equal(changedDefault.calls[0].deviceName,A.name);
});

test('test selected non-default queue without showing any options dialog', async t=>{
  const {service}=await fixture(t);
  const sender=makeSender();
  assert.deepEqual(await service.test(sender,bSettings),{ok:true,settings:bSettings});
  assert.deepEqual(sender.calls,[{silent:true,deviceName:B.name,landscape:false,printBackground:true,pageSize:'A4'}]);
  assert.deepEqual(await service.getSettings(),bSettings);
});

test('failed, canceled, or missing-printer test preserves last accepted configuration',async t=>{
  const {service}=await fixture(t);
  assert.equal((await service.test(makeSender(),bSettings)).ok,true);
  const failureSender=makeSender([A,B],[{success:false,reason:'Print job failed'}]);
  assert.deepEqual(await service.test(failureSender,aSettings),{ok:false,error:'print-failed'});
  assert.equal(failureSender.calls.length,1);
  const canceledSender=makeSender([A,B],[{success:false,reason:'Print job canceled'}]);
  assert.deepEqual(await service.test(canceledSender,aSettings),{ok:false,error:'print-canceled',canceled:true});
  assert.equal(canceledSender.calls.length,1);
  assert.deepEqual(await service.test(makeSender([B]),aSettings),{ok:false,error:'printer-not-found'});
  assert.deepEqual(await service.getSettings(),bSettings);
});

test('no installed printer or no actual default fails explicitly instead of choosing the first queue', async t=>{
  const {service}=await fixture(t);
  for(const printers of [[],[B]]) {
    const sender=makeSender(printers);
    assert.deepEqual(await service.test(sender,defaultSettings),{ok:false,error:'printer-not-configured'});
    assert.equal(sender.calls.length,0);
  }
});

test('saved printer removed: reject, do not silently use a replacement default',async t=>{
  const {service}=await fixture(t);
  await service.test(makeSender(),aSettings);
  const replacement=makeSender([{...B,isDefault:true}]);
  assert.deepEqual(await service.print(replacement,{...aSettings,silent:true}),{ok:false,error:'printer-not-found'});
  assert.equal(replacement.calls.length,0);
  assert.deepEqual(await service.getSettings(),aSettings);
});

test('stale or manipulated receipt destination/profile rejected against native saved settings',async t=>{
  const {service}=await fixture(t);
  await service.test(makeSender(),aSettings);
  for(const submitted of [bSettings,{...aSettings,profile:'thermal58'},defaultSettings]) {
    const sender=makeSender();
    assert.deepEqual(await service.print(sender,{...submitted,silent:true}),{ok:false,error:'print-settings-changed'});
    assert.equal(sender.calls.length,0);
  }
});

test('known virtual output queue is identified, not used for silent sample, receipt, or settings',async t=>{
  const {folder,service}=await fixture(t);
  const sender=makeSender([A,B,PDF]);
  const pdfSettings={deviceName:PDF.name,profile:'a4'};
  assert.equal((await service.list(sender)).find(p=>p.name===PDF.name).requiresDialog,true);
  assert.deepEqual(await service.test(sender,pdfSettings),{ok:false,error:'printer-requires-dialog'});
  await assert.rejects(service.saveSettings(sender,pdfSettings),/printer-requires-dialog/);
  await writeFile(join(folder,'printing-settings.json'),JSON.stringify(pdfSettings));
  assert.deepEqual(await service.print(sender,{...pdfSettings,silent:true}),{ok:false,error:'printer-requires-dialog'});
  assert.equal(sender.calls.length,0);
});

test('thermal driver invalid custom size retries once on the same printer with its default paper size; ambiguous failure never retries',async t=>{
  const {service}=await fixture(t);
  const sender=makeSender([A,B],[{success:false,reason:'Invalid printer settings'},{success:true}]);
  const result=await service.test(sender,{...aSettings,paperHeightMicrons:180000});
  assert.deepEqual(result,{ok:true,settings:aSettings});
  assert.equal(sender.calls.length,2);
  assert.equal(sender.calls[0].deviceName,A.name);
  assert.equal(sender.calls[1].deviceName,A.name);
  assert.equal(sender.calls[1].silent,true);
  assert.equal(sender.calls[1].usePrinterDefaultPageSize,true);
  assert.equal('pageSize' in sender.calls[1],false);
  const uncertain=makeSender([A,B],[{success:false,reason:'Print job failed'},{success:true}]);
  assert.deepEqual(await service.print(uncertain,{...aSettings,silent:true,paperHeightMicrons:165000}),{ok:false,error:'print-failed'});
  assert.equal(uncertain.calls.length,1);
});

test('report dialog path and PDF profiles remain independent of receipt printer',async t=>{
  const {service}=await fixture(t);
  await service.test(makeSender(),aSettings);
  const sender=makeSender();
  assert.deepEqual(await service.print(sender,{...defaultSettings,silent:false}),{ok:true});
  assert.deepEqual(sender.calls,[{silent:false,landscape:false,printBackground:true,pageSize:'A4'}]);
  assert.deepEqual(makePdfOptions(aSettings,{paperHeightMicrons:120000}),{pageSize:{width:80000/25400,height:120000/25400},landscape:false,printBackground:true,preferCSSPageSize:false});
  assert.equal(makePdfOptions(defaultSettings,{}).pageSize,'A4');
  assert.deepEqual(await service.getSettings(),aSettings);
});

test('printer listing error or thrown print error is reported without changing settings',async t=>{
  const {service}=await fixture(t);
  const sender=makeSender();
  sender.getPrintersAsync=async()=>{throw Error('spooler unavailable')};
  assert.deepEqual(await service.test(sender,aSettings),{ok:false,error:'printer-list-failed'});
  assert.deepEqual(await service.test(makeSender([A,B],[{throw:true}]),aSettings),{ok:false,error:'print-failed'});
  assert.deepEqual(await service.getSettings(),defaultSettings);
});

test('busy guard blocks duplicate click and unknown native timeout remains locked until late callback',async t=>{
  const {service}=await fixture(t,30);
  const sender=makeSender([A,B],[{hold:true}]);
  const pending=service.test(sender,aSettings);
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(await service.test(sender,bSettings),{ok:false,error:'printing-busy'});
  assert.deepEqual(await pending,{ok:false,error:'print-timeout'});
  assert.equal(service.isBusy(),true);
  assert.deepEqual(await service.print(sender,{...aSettings,silent:true}),{ok:false,error:'printing-busy'});
  sender.callback(true);
  assert.equal(service.isBusy(),false);
  assert.deepEqual(await service.getSettings(),defaultSettings);
});

test('successful print with failed settings persistence is marked printed, not falsely configured',async t=>{
  const {folder,service}=await fixture(t);
  await rm(folder,{recursive:true,force:true});
  await writeFile(folder,'not a directory');
  t.after(()=>rm(folder,{force:true}));
  const sender=makeSender();
  assert.deepEqual(await service.test(sender,aSettings),{ok:false,error:'print-settings-save-failed',printed:true});
  assert.equal(sender.calls.length,1);
  assert.deepEqual(await service.getSettings(),defaultSettings);
});

test('normalization and sizing clamp only supported profiles and safe paper dimensions',()=>{
  assert.deepEqual(normalizePrintSettings({deviceName:'\0bad',profile:'bogus'}),defaultSettings);
  assert.deepEqual(makePrintOptions({...aSettings,profile:'thermal58'},{paperHeightMicrons:1},true).pageSize,{width:58000,height:50000});
  assert.deepEqual(makePrintOptions(aSettings,{paperHeightMicrons:1e12},true).pageSize,{width:80000,height:1000000});
  assert.equal(makePrintOptions(aSettings,{paperHeightMicrons:'100000'},true).usePrinterDefaultPageSize,true);
});

test('printing IPC limited to own trusted main frame; closing rejected; authorized test and reject stale export callback',async t=>{
  const {service}=await fixture(t);
  const sender=makeSender();
  const local={url:'http://127.0.0.1:3000/'};
  sender.mainFrame=local;
  const owner={isDestroyed:()=>false,webContents:sender};
  const registry=new Map(); const ipcMain={handle:(key,fn)=>registry.set(key,fn)};
  let closing=false, exportCalled=false;
  registerPrintingHandlers({ipcMain,service,getWindow:()=>owner,getOrigin:()=>local.url,isClosing:()=>closing,
    savePdf:async()=>({ok:true}),saveExport:async(_event,_value,trusted)=>{exportCalled=true;local.url='https://elsewhere.invalid';return {ok:trusted()}}});
  const trusted={sender,senderFrame:local};
  for(const event of [{sender:makeSender(),senderFrame:local},{sender,senderFrame:{url:local.url}},{sender}]) {
    assert.deepEqual(await registry.get('alkarna:printing:test')(event,aSettings),{ok:false,error:'forbidden'});
    await assert.rejects(registry.get('alkarna:printing:get-settings')(event),/forbidden/);
  }
  closing=true;
  assert.deepEqual(await registry.get('alkarna:printing:print')(trusted,{...aSettings,silent:true}),{ok:false,error:'printing-busy'});
  closing=false;
  assert.deepEqual(await registry.get('alkarna:printing:test')(trusted,aSettings),{ok:true,settings:aSettings});
  assert.equal(sender.calls.length,1);
  // Set trusted origin independent from the mutable event fixture as in production.
  const origin=local.url;
  registerPrintingHandlers({ipcMain,service,getWindow:()=>owner,getOrigin:()=>origin,
    savePdf:async()=>({ok:true}),saveExport:async(_event,_value,trusted)=>{exportCalled=true;local.url='https://elsewhere.invalid';return {ok:trusted()}}});
  assert.deepEqual(await registry.get('alkarna:export:save')(trusted,{}),{ok:false});
  assert.equal(exportCalled,true);
});

test('native test bridge is wired and shell build includes its module',async()=>{
  const read=name=>readFile(new URL(`../${name}`,import.meta.url),'utf8');
  const [main,preload,pkg,prepare]=await Promise.all(['desktop/main.cjs','desktop/preload.cjs','package.json','scripts/desktop-prepare.mjs'].map(read));
  assert.match(main,/require\('\.\/printing\.cjs'\)/);
  assert.match(main,/registerPrintingHandlers\(\{ipcMain,service:printingService/);
  assert.match(preload,/test: options => ipcRenderer.invoke\('alkarna:printing:test', options\)/);
  assert.ok(JSON.parse(pkg).build.fileOptions.files.includes('desktop/printing.cjs'));
  assert.match(prepare,/access\(path.join\(shellOutput, "desktop", "printing.cjs"\)\)/);
});
