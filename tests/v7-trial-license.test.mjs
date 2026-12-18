import test from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { verifyLicenseFile, installOnlineLicense } from "../lib/license.ts";

test("the retired pilot issuer is never accepted, including with obsolete profile settings",async t=>{
  const deviceId="AKD-1111-2222-3333-4444-5555";
  const payload={licenseId:"pilot",storeId:"shop",customerName:"Test",storeName:"Test",deviceId,
    edition:"desktop",type:"temporary",durationSeconds:30*86400,activationMode:"single-install",notes:""};
  const text=JSON.stringify({schema:"alkarna-license",version:2,algorithm:"ECDSA_P256_SHA256",
    keyId:"alkarna-v7-trial",payload,signature:Buffer.alloc(64).toString("base64url")});
  const root=join(tmpdir(),"Conta-V7-Trial");
  const env={NODE_ENV:"test",ALKARNA_TEST_DEVICE_ID:deviceId,ALKARNA_DESKTOP:"1",ALKARNA_V7_TRIAL:"0",
    ALKARNA_USER_DATA:root,ALKARNA_LICENSE_DISABLE_REGISTRY:"1",ALKARNA_DATABASE_PATH:join(root,"data","alkarna.sqlite"),
    ALKARNA_LICENSE_STATE_PATH:join(root,"config","state-v2.json")};
  for(const [key,value] of Object.entries(env)){
    const prior=process.env[key];process.env[key]=value;
    t.after(()=>{if(prior===undefined)delete process.env[key];else process.env[key]=prior});
  }
  for(const profile of ["0","1"]){
    process.env.ALKARNA_V7_TRIAL=profile;
    await assert.rejects(verifyLicenseFile(text,deviceId),/غير مدعوم/);
    await assert.rejects(installOnlineLicense(text,"shop"),/ترخيص المتجر/);
  }
});
