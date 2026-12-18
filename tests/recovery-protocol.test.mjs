import assert from "node:assert/strict";
import test from "node:test";
import {
  createRequest, generateKeys, lockKeys, normalizePublicConfig, openRequest,
  publicFromPrivate, signResponse, unlockKeys, verifyResponse,
} from "../lib/recovery-protocol.mjs";

// In-memory independent fixtures. No production activation details or signing keys.
const fields = () => ({
  licenseId:"synthetic-license-01", deviceId:"synthetic-device-01", storeId:"local-001",
  storeName:"متجر الاختبار · Café", userId:"id-owner", username:"المالك",
  expires:Date.now() + 15 * 60000,
});
const change = (text,index) => text.slice(0,index)+(text[index] === "A" ? "B" : "A")+text.slice(index+1);
const wrap = text => "\n "+text.match(/.{1,27}/g).join("\r\n  ")+"\n";

test("request round-trip preserves Arabic and French and permits text/file whitespace", async () => {
  const {publicConfig,privateConfig} = await generateKeys();
  const info = fields();
  const request = await createRequest(info,JSON.stringify(publicConfig));
  assert.match(request,/^AKQ1\.[a-zA-Z0-9_-]+$/);
  assert.ok(request.length <= 4096);
  const raw = Buffer.from(request.slice(5),"base64url");
  for (const id of [info.deviceId,info.licenseId,info.storeName,info.username]) {
    assert.equal(raw.includes(Buffer.from(id)),false);
  }
  const {challenge,...opened} = await openRequest(wrap(request),privateConfig);
  assert.deepEqual(opened,info);
  assert.match(challenge,/^[a-zA-Z0-9_-]{22}$/);
  const response = await signResponse(wrap(request),privateConfig);
  assert.match(response,/^AKR1\.[a-zA-Z0-9_-]{86}$/);
  assert.equal(await verifyResponse(wrap(request),wrap(response),publicConfig),true);
  const other = await createRequest(info,publicConfig);
  assert.notEqual((await openRequest(other,privateConfig)).challenge,challenge);
});

test("a signed response covers the exact request bytes, even for identical plaintext", async () => {
  const {publicConfig,privateConfig} = await generateKeys();
  const info = {...fields(), challenge:"test_nonce_1234567890"};
  const request = await createRequest(info,publicConfig);
  const response = await signResponse(request,privateConfig);
  const variants = [{},{deviceId:"other-device"},{storeId:"other-store"},{userId:"other-user"},
    {username:"another"},{licenseId:"other-license"},{expires:info.expires+1}];
  for (const patch of variants) {
    const next = await createRequest({...info,...patch},publicConfig);
    assert.notEqual(request,next);
    assert.equal(await verifyResponse(next,response,publicConfig),false);
  }
  assert.equal(await verifyResponse(request,response,publicConfig),true);
});

test("wrong operator, malformed envelopes and tampering fail closed", async () => {
  const [a,b] = await Promise.all([generateKeys(),generateKeys()]);
  const req = await createRequest(fields(),a.publicConfig);
  const response = await signResponse(req,a.privateConfig);
  await assert.rejects(openRequest(req,b.privateConfig));
  await assert.rejects(openRequest(req,{...a.privateConfig,signing:b.privateConfig.signing}));
  await assert.rejects(signResponse(req,b.privateConfig));
  assert.equal(await verifyResponse(req,response,b.publicConfig),false);
  for (const bad of [null,"",response,"AKQ1.@@",req+"=",req.slice(0,-2),req.replace("AKQ1","AKQ2"),
    change(req,8),change(req,95),change(req,156),change(req,req.length-3),"AKQ1."+"a".repeat(8192)]) {
    await assert.rejects(openRequest(bad,a.privateConfig));
    await assert.rejects(signResponse(bad,a.privateConfig));
    assert.equal(await verifyResponse(bad,response,a.publicConfig),false);
  }
  for (const bad of ["",null,req,change(response,37),response+"=",response.slice(0,-1),
    response.replace("AKR1.","AKR2."),"AKR1."+"A".repeat(86)]) {
    assert.equal(await verifyResponse(req,bad,a.publicConfig),false);
  }
});

test("configuration cannot smuggle private or duplicate keys into the desktop trust set", async () => {
  const {publicConfig,privateConfig} = await generateKeys();
  assert.deepEqual(await publicFromPrivate(privateConfig),publicConfig);
  assert.deepEqual(await normalizePublicConfig(JSON.stringify(publicConfig)),publicConfig);
  assert.equal(Object.hasOwn(publicConfig.verification,"d"),false);
  assert.equal(Object.hasOwn(publicConfig.encryption,"d"),false);
  for (const bad of [null,"{},","{",{},privateConfig,{...publicConfig,d:"secret"},
    {...publicConfig,encryption:privateConfig.decryption},{...publicConfig,verification:publicConfig.encryption},
    {...publicConfig,verification:{...publicConfig.verification,crv:"P-384"}},
    {...publicConfig,verification:{...publicConfig.verification,x:"A".repeat(43),y:"A".repeat(43)}}]) {
    await assert.rejects(normalizePublicConfig(bad));
    await assert.rejects(createRequest(fields(),bad));
  }
});

test("expired or invalid requests are rejected before the operator can issue a grant", async t => {
  const {publicConfig,privateConfig} = await generateKeys();
  for (const invalid of [{username:" "},{challenge:"abc"},{expires:0},{expires:Date.now()+86_500_000},
    {expires:NaN},{userId:123},{storeName:"bad\nname"},{deviceId:"a".repeat(513)},
    {licenseId:"\u202efake"},{password:"synthetic"}]) {
    await assert.rejects(createRequest({...fields(),...invalid},publicConfig));
  }
  const info = fields();
  const request = await createRequest(info,publicConfig);
  t.mock.method(Date, "now", () => info.expires);
  await assert.rejects(openRequest(request,privateConfig));
  await assert.rejects(signResponse(request,privateConfig));
});

test("encrypted key exports round-trip and reject modified vaults or the wrong passphrase", async () => {
  const {publicConfig,privateConfig} = await generateKeys();
  const pass = "فحص محلي للاختبارات فقط 01";
  await assert.rejects(lockKeys(privateConfig,"short"));
  const encrypted = await lockKeys(privateConfig,pass);
  const vault = JSON.parse(encrypted);
  assert.equal(vault.schema,"alkarna-recovery-vault");
  assert.equal(encrypted.includes(privateConfig.signing.d),false);
  assert.equal(encrypted.includes(privateConfig.decryption.d),false);
  const unlocked = await unlockKeys("\n"+encrypted+"\n",pass);
  assert.deepEqual(await publicFromPrivate(unlocked),publicConfig);
  const request = await createRequest(fields(),publicConfig);
  assert.equal(await verifyResponse(request,await signResponse(request,unlocked),publicConfig),true);
  await assert.rejects(unlockKeys(encrypted,pass+"!"));
  for (const patch of [{version:2},{iterations:2},{iv:""},{box:change(vault.box,5)}]) {
    await assert.rejects(unlockKeys(JSON.stringify({...vault,...patch}),pass));
  }
});
