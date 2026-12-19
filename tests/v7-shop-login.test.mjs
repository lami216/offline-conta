import assert from "node:assert/strict";
import test from "node:test";
import { randomBytes } from "node:crypto";
import { enroll } from "../lib/unified-access.ts";

test("shop sign-in accepts a phone as both credentials and a short replacement on the same device",async t=>{
  const id="AKD-1111-2222-3333-4444-5555",phone="00220077";
  const config={origin:"http://127.0.0.1:48120",deviceKey:randomBytes(32).toString("hex"),keyHash:"test"};
  const env={ALKARNA_DESKTOP:"1",ALKARNA_TEST_DEVICE_ID:id,NODE_ENV:"test"};
  for(const [key,value] of Object.entries(env)){
    const old=process.env[key];
    process.env[key]=value;
    t.after(()=>{if(old===undefined)delete process.env[key];else process.env[key]=old});
  }
  const requests=[];
  let status=202;
  t.mock.method(globalThis,"fetch",async(url,options)=>{
    if(url===config.origin+"/v7/pos/start"){
      assert.equal(JSON.parse(options.body).ticket,"sample");
      return Response.json({ok:true},{headers:{"set-cookie":"ct7_pos=synthetic-cookie-never-returned; HttpOnly"}});
    }
    assert.equal(url,config.origin+"/v7/device/login");
    assert.equal(options.redirect,"error");
    assert.equal(options.cache,"no-store");
    requests.push(JSON.parse(options.body));
    return Response.json(status===200?{status:"approved",mode:"cloud",ticket:"sample",shopId:"synthetic",shopName:"Test"}:{status:"pending"},{status});
  });
  const login=async password=>{
    const result=await enroll(config,{username:phone,password},true);
    const payload=await result.json();
    assert.equal(payload.password,undefined);
    return {status:result.status,...payload};
  };
  assert.equal((await login("")).error,"credentials");
  assert.equal(requests.length,0);
  assert.equal((await login(phone)).status,"pending");
  status=401;
  assert.equal((await login(phone)).error,"credentials");
  status=200;
  assert.equal((await login("0")).status,"cloud");
  status=429;
  const limited=await login("0");
  assert.equal(limited.status,429);
  assert.equal(limited.error,"limited");
  assert.deepEqual(requests.map(b=>b.password),[phone,phone,"0","0"]);
  for(const body of requests){
    assert.equal(body.username,phone);
    assert.equal(body.platform,"windows");
    assert.equal(body.deviceId,id);
    assert.equal(body.deviceKey,config.deviceKey);
  }
});
