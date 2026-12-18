import assert from "node:assert/strict";
import test from "node:test";
import { sqliteHarness } from "./sqlite-harness.mjs";

test("single sign-in only offers a store for a missing local name and issues recovery-bound sessions",async t=>{
  const harness=await sqliteHarness();
  t.after(()=>harness.close());
  process.env.ALKARNA_DESKTOP="1";
  process.env.ALKARNA_USER_DATA=harness.directory;
  const {POST}=await import("../app/api/auth/login/route.ts");
  const {hashPassword,getPrincipalFromRequest}=await import("../lib/auth.ts");
  const origin="http://127.0.0.1:3219";
  const signIn=(username,password,extra={})=>POST(new Request(origin+"/api/auth/login",{
    method:"POST",body:new URLSearchParams({username,password}),
    headers:{origin,host:"127.0.0.1:3219","x-alkarna-login-ui":"1","x-alkarna-store-candidate":"1",...extra}
  }));
  const users=harness.db.collection("users"),passwordHash=hashPassword("example-123");
  for(const name of ["cashier","disabled","owner"]){
    await users.insertOne({id:name,username:name,usernameNormalized:name,owner:name==="owner",isActive:name!=="disabled",
      passwordHash,recoveryEpoch:"example-epoch",permissions:["pos.view"]});
  }
  t.mock.method(globalThis,"fetch",()=>{assert.fail("local authentication must not make any network requests")});
  for(const [username,password,extra,field,offer] of [
    ["unknown","example-123",{},"username",true],
    ["unknown","example-123",{"x-alkarna-store-candidate":"0"},"username"],
    ["0000","response",{},"username"],
    ["    ","example-123",{},"username"],
    ["unknown","",{},"username"],
    ["  DiSaBlEd ","example-123",{},"username"],
    ["  CASHIER ","wrong",{},"password"],
    ["owner","wrong",{},"password"],
  ]){
    const response=await signIn(username,password,extra);
    assert.equal(response.status,401);
    assert.equal(response.headers.has("set-cookie"),false);
    const body=await response.json();
    assert.equal(body.storeCandidate,offer);
    assert.equal(body.field,field);
    assert.equal(body.ok,false);
  }
  const legacy=await signIn("unknown","example-123",{"x-alkarna-login-ui":"0"});
  assert.equal(legacy.status,303);
  for(const name of ["cashier","owner"]){
    const signedIn=await signIn(name,"example-123");
    assert.equal(signedIn.status,200);
    const cookie=signedIn.headers.get("set-cookie").split(";")[0];
    const session=JSON.parse(Buffer.from(cookie.split("=")[1].split(".")[0],"base64url"));
    assert.equal(session.recoveryEpoch,"example-epoch");
    const principal=await getPrincipalFromRequest(new Request(origin,{headers:{cookie}}));
    assert.equal(principal.principalType,name==="owner"?"owner":"user");
    if(name!=="owner")assert.equal(principal.username,name);
  }
});
