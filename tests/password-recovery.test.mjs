import {test} from "node:test";
import assert from "node:assert/strict";
import {createHash,randomBytes} from "node:crypto";
import {join} from "node:path";
import {sqliteHarness} from "./sqlite-harness.mjs";
import {createRequest,openRequest,generateKeys,normalizePublicConfig,signResponse} from "../lib/recovery-protocol.mjs";
import {recoveryAuthority} from "../lib/recovery-authority.ts";

const fingerprintOf=config=>createHash("sha256").update(JSON.stringify(config)).digest("hex").slice(0,16).toUpperCase();
function previousEnrollment(db,publicConfig){
  // An installation upgraded from 0.1.34 may already trust its own operator.
  db.native.exec("CREATE TABLE IF NOT EXISTS recovery_authority(id INTEGER PRIMARY KEY CHECK(id=1), public_json TEXT NOT NULL)");
  db.native.prepare("INSERT INTO recovery_authority(id,public_json) VALUES(1,?)").run(JSON.stringify(publicConfig));
}

async function scenario(t,isOwner=false){
  const h=await sqliteHarness();
  const env={...process.env};
  Object.assign(process.env,{NODE_ENV:"test",ALKARNA_DESKTOP:"1",ALKARNA_TEST_DEVICE_ID:"AKD-FA11-0000-2222-BBBB-3333",
    ALKARNA_USER_DATA:h.directory,ALKARNA_LICENSE_DISABLE_REGISTRY:"1",ALKARNA_LICENSE_STATE_PATH:join(h.directory,"ledger"),
    ALKARNA_V7_ORIGIN:"https://shop.invalid",ALKARNA_V7_INSTALL_SECRET:randomBytes(32).toString("hex")});
  const auth=await import("../lib/auth.ts");
  const {POST}=await import("../app/api/recovery/route.ts");
  const login=(await import("../app/api/auth/login/route.ts")).POST;
  const {PUBLIC_LICENSE_KEYS}=await import("../lib/license-public-key.ts");
  const manual=PUBLIC_LICENSE_KEYS["alkarna-license-v2"],saved={...manual};
  const {installLicense,readInstalledLicense,resetLicenseRuntimeState}=await import("../lib/license.ts");
  t.after(async()=>{Object.assign(manual,saved);resetLicenseRuntimeState();process.env=env;await h.close()});
  resetLicenseRuntimeState();
  const licenseKeys=await generateKeys();
  const key=await crypto.subtle.importKey("jwk",licenseKeys.privateConfig.signing,{name:"ECDSA",namedCurve:"P-256"},false,["sign"]);
  Object.assign(manual,licenseKeys.publicConfig.verification);
  const payload={licenseId:"license1",storeId:"shop1",customerName:"sample",storeName:"متجر افتراضي",
    deviceId:process.env.ALKARNA_TEST_DEVICE_ID,edition:"desktop",type:"perpetual",durationSeconds:null,activationMode:"single-install",notes:""};
  const sig=await crypto.subtle.sign({name:"ECDSA",hash:"SHA-256"},key,Buffer.from(JSON.stringify(payload)));
  const license=JSON.stringify({schema:"alkarna-license",version:2,keyId:"alkarna-license-v2",algorithm:"ECDSA_P256_SHA256",payload,signature:Buffer.from(sig).toString("base64url")});
  await installLicense(license);
  const password="synthetic-test-password";
  const owner={id:isOwner?"owner":"admin1",name:"Test manager",owner:isOwner,username:"Test",usernameNormalized:"test",isActive:true,
    permissions:["settings.users.manage","settings.view"],passwordHash:auth.hashPassword(password)};
  const user={...owner,owner:false,id:"u2",username:"clerk",usernameNormalized:"clerk",permissions:["pos.view"]};
  const users=h.db.collection("users");
  await users.insertMany([owner,user]);
  await h.db.collection("products").insertOne({id:"product",name:"Milk",stocks:{warehouse:20}});
  const origin="http://127.0.0.1:8456",headers={origin,host:"127.0.0.1:8456"};
  const session=id=>auth.SESSION_COOKIE+"="+auth.createSession(id==="owner"?{principalType:"owner"}:{principalType:"user",userId:id});
  const cookie=session(owner.id),other=session(user.id);
  const invoke=async(data,token="",bad={})=>POST(new Request(origin+"/api/recovery",{method:"POST",
    headers:{...headers,cookie:token,"content-type":"application/json","x-alkarna-recovery":"1",...bad},body:JSON.stringify(data)}));
  const call=async(data,expected=200,token="")=>{
    const response=await invoke(data,token);
    const obj=await response.json();assert.equal(response.status,expected,data.action+" "+(obj.error||""));return obj;
  };
  const {privateConfig,publicConfig}=await generateKeys();
  const fingerprint=fingerprintOf(publicConfig);
  const setup={action:"enroll",publicConfig,password,fingerprint};
  const authorize=async (username="Test")=>{
    const {requestText}=await call({action:"offline-request",username});
    const responseText=await signResponse(requestText,privateConfig);
    const {grant}=await call({action:"offline-verify",responseText});
    return {grant,requestText,responseText};
  };
  return {h,invoke,call,cookie,other,user,owner,users,setup,privateConfig,authorize,headers,origin,login,auth,readInstalledLicense,license};
}
test("the built-in recovery authority is ready on first use and cannot be replaced or impersonated",async t=>{
  const {h,invoke,call,cookie,other,owner,users,setup,privateConfig,readInstalledLicense,license}=await scenario(t,true);
  const pinned=await normalizePublicConfig(recoveryAuthority);
  const initial=await call({action:"info"});
  assert.equal(initial.offline,true);
  assert.notEqual(initial.offlineSetup,true);
  const details=()=>call({action:"authority-info"},200,cookie);
  assert.equal((await details()).configured,true);
  assert.equal((await details()).fingerprint,fingerprintOf(pinned));
  const {requestText,expires}=await call({action:"offline-request",username:owner.username});
  assert.match(requestText,/^AKQ1\./);
  await assert.rejects(openRequest(requestText,privateConfig));
  assert.equal((await invoke(setup,cookie,{origin:"https://untrusted.invalid"})).status,403);
  await call(setup,403);
  await call(setup,403,other);
  await call(setup,409,cookie);
  assert.equal((await details()).fingerprint,fingerprintOf(pinned));
  const otherRequest=await createRequest({deviceId:process.env.ALKARNA_TEST_DEVICE_ID,licenseId:"license1",
    storeId:"shop1",storeName:"متجر افتراضي",userId:owner.id,username:owner.username,expires},setup.publicConfig);
  const responseText=await signResponse(otherRequest,privateConfig);
  await call({action:"offline-verify",responseText,publicConfig:setup.publicConfig},403);
  await call({action:"offline-reset",grant:"invalid",newPassword:"rejected"},403);
  assert.deepEqual((await call({action:"info"})).active,{requestText,expires});
  assert.equal(h.db.native.prepare("SELECT proof FROM recovery_pending WHERE id=1").get().proof,null);
  assert.equal((await users.findOne({id:owner.id})).passwordHash,owner.passwordHash);
  assert.equal(await readInstalledLicense(),license);
});
for(const isOwner of [true,false])test((isOwner?"owner":"legacy admin")+": pre-existing enrollment and one-time recovery preserve local license, history, accounts and permissions",async t=>{
  const {h,invoke,call,cookie,other,user,owner,users,setup,privateConfig,authorize,headers,origin,login,auth,readInstalledLicense,license}=await scenario(t,isOwner);
  previousEnrollment(h.db,setup.publicConfig);
  assert.equal((await call({action:"authority-info"},200,cookie)).fingerprint,setup.fingerprint);
  await call(setup,409,cookie);
  const {grant,requestText,responseText}=await authorize();
  const fields=await openRequest(requestText,privateConfig);
  assert.equal(fields.username,"Test");assert.equal(fields.storeName,"متجر افتراضي");
  assert.equal(fields.userId,owner.id);assert.equal(fields.licenseId,"license1");
  assert.equal((await call({action:"info"})).active.requestText,requestText);
  const reset={action:"offline-reset",grant,newPassword:"Unshared-2026"};
  await call({...reset,newPassword:""},400);
  await call({...reset,grant:"invalid"},403);
  const results=await Promise.all([invoke(reset),invoke(reset)]);
  assert.deepEqual(results.map(r=>r.status).sort(),[200,403]);
  await call({action:"offline-verify",responseText},403);
  const after=await users.findOne({id:owner.id});
  assert.deepEqual(after.permissions,owner.permissions);
  assert.equal(after.owner,isOwner);assert.equal(after.isActive,true);
  assert.equal((await users.findOne({id:user.id})).passwordHash,user.passwordHash);
  const requestWith=c=>new Request(origin,{headers:{...headers,cookie:c}});
  assert.equal(await auth.getPrincipalFromRequest(requestWith(cookie)),null);
  assert.equal((await auth.getPrincipalFromRequest(requestWith(other))).userId,user.id);
  const signIn=p=>login(new Request(origin+"/api/auth/login",{method:"POST",headers:{...headers,"x-alkarna-login-ui":"1"},
    body:new URLSearchParams({username:owner.username,password:p})}));
  assert.equal((await signIn(setup.password)).status,401);
  const fresh=await signIn(reset.newPassword);
  assert.equal(fresh.status,200);
  const signedIn=await auth.getPrincipalFromRequest(requestWith(fresh.headers.get("set-cookie")));
  assert.equal(signedIn?.principalType,isOwner?"owner":"user");
  if(!isOwner)assert.equal(signedIn.userId,owner.id);
  assert.equal(await readInstalledLicense(),license);
  assert.deepEqual((await h.db.collection("products").findOne({id:"product"})).stocks,{warehouse:20});
  const audit=JSON.stringify(await h.db.collection("auditEvents").find().toArray());
  for(const value of [grant,requestText,responseText,after.passwordHash,reset.newPassword,setup.password])assert.equal(audit.includes(value),false);
  assert.ok(audit.includes("passwordChanged"));
});
test("a newer request, account change or timeout invalidates the previous proof",async t=>{
  const {h,call,setup,authorize,users}=await scenario(t);
  previousEnrollment(h.db,setup.publicConfig);
  const a=await authorize(),b=await authorize();
  const complete=grant=>call({action:"offline-reset",grant,newPassword:"different"},403);
  await complete(a.grant);
  await call({action:"offline-verify",responseText:a.responseText},403);
  await users.updateOne({id:"admin1"},{$set:{name:"changed"}});
  await complete(b.grant);
  const c=await authorize("clerk");
  h.db.native.prepare("UPDATE recovery_pending SET until_ms=0").run();
  await complete(c.grant);
  h.db.native.prepare("UPDATE recovery_pending SET expires=0").run();
  await call({action:"offline-verify",responseText:c.responseText},403);
});
test("store recovery uses only the approved installation identity and cannot replace a local password",async t=>{
  const {call,users,owner}=await scenario(t);
  const token=randomBytes(32).toString("hex"),requestId=crypto.randomUUID(),calls=[];
  t.mock.method(globalThis,"fetch",async (url,options)=>{
    assert.equal(url,"https://shop.invalid/v7/device/recovery");assert.equal(options.redirect,"error");
    const b=JSON.parse(options.body);
    assert.equal(b.deviceId,process.env.ALKARNA_TEST_DEVICE_ID);assert.notEqual(b.deviceKey,"forged");
    calls.push(b.action);
    if(b.action==="request")return Response.json({requestId,token,status:"pending",expiresIn:900},{status:202});
    assert.equal(b.token,token);
    if(b.action==="status")return Response.json({status:"approved",expiresIn:300});
    return Response.json({ok:true,status:"reset"});
  });
  await call({action:"online-request",username:"shop",deviceKey:"forged"},202);
  await call({action:"online-status",requestId,token});
  await call({action:"online-reset",requestId,token,newPassword:"abc"});
  assert.deepEqual(calls,["request","status","reset"]);
  assert.equal((await users.findOne({id:owner.id})).passwordHash,owner.passwordHash);
});
