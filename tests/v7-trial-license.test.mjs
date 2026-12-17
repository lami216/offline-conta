import test from "node:test";
import assert from "node:assert/strict";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {generateKeyPairSync,sign,createPublicKey} from "node:crypto";
import {canonicalLicensePayloadV2,verifyLicenseFile} from "../lib/license.ts";
import {V7_TRIAL_PUBLIC_KEY} from "../lib/v7-trial-key.ts";

test("isolated trial only accepts a signed device-bound temporary license up to 30 days",async t=>{
  const deviceId="AKD-1111-2222-3333-4444-5555";
  const root=join(tmpdir(),"Conta-V7-Trial");
  const env={ALKARNA_DESKTOP:"1",ALKARNA_V7_TRIAL:"1",ALKARNA_USER_DATA:root,
    ALKARNA_DATABASE_PATH:join(root,"data","alkarna.sqlite"),ALKARNA_LICENSE_STATE_PATH:join(root,"config","state-v2.json")};
  for(const [k,v] of Object.entries(env)){
    const prior=process.env[k];process.env[k]=v;
    t.after(()=>{if(prior===undefined)delete process.env[k];else process.env[k]=prior});
  }
  assert.equal(createPublicKey({format:"jwk",key:V7_TRIAL_PUBLIC_KEY}).asymmetricKeyType,"ec");
  const {privateKey,publicKey}=generateKeyPairSync("ec",{namedCurve:"P-256"});
  const fixture=publicKey.export({format:"jwk"});
  const issue=(changes={},keyId="alkarna-v7-trial")=>{
    const payload={licenseId:"l",storeId:"s",customerName:"Demo",storeName:"Test",deviceId,edition:"desktop",
      type:"temporary",durationSeconds:30*86400,activationMode:"single-install",notes:"",...changes};
    const signature=sign("sha256",Buffer.from(canonicalLicensePayloadV2(payload)),{key:privateKey,dsaEncoding:"ieee-p1363"}).toString("base64url");
    return JSON.stringify({schema:"alkarna-license",version:2,algorithm:"ECDSA_P256_SHA256",keyId,payload,signature});
  };
  const valid=issue();
  await assert.rejects(verifyLicenseFile(valid,deviceId));
  const original={...V7_TRIAL_PUBLIC_KEY};
  // Modify only the ephemeral test process, never a public-key file.
  Object.assign(V7_TRIAL_PUBLIC_KEY,fixture);
  t.after(()=>Object.assign(V7_TRIAL_PUBLIC_KEY,original));
  assert.equal((await verifyLicenseFile(valid,deviceId)).keyId,"alkarna-v7-trial");
  for(const changes of [{type:"perpetual",durationSeconds:null},{durationSeconds:0},{durationSeconds:30*86400+1},{edition:"mobile"},{activationMode:"multi"}])
    await assert.rejects(verifyLicenseFile(issue(changes),deviceId));
  await assert.rejects(verifyLicenseFile(valid,deviceId+"0"));
  await assert.rejects(verifyLicenseFile(valid.replace("Demo","Fake"),deviceId));
  for(const key of Object.keys(env)){
    process.env[key]="unsafe";
    await assert.rejects(verifyLicenseFile(valid,deviceId));
    process.env[key]=env[key];
  }
  const regular=issue({type:"perpetual",durationSeconds:null},"alkarna-license-v2");
  await verifyLicenseFile(regular,deviceId,{"alkarna-license-v2":fixture});
  process.env.ALKARNA_V7_TRIAL="0";
  await verifyLicenseFile(regular,deviceId,{"alkarna-license-v2":fixture});
});
