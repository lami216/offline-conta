import { createHash,randomBytes,timingSafeEqual } from "node:crypto";
import { normalizeUsername,hashPassword,verifyPasswordHash, type Principal } from "./auth.ts";
import { getDeviceId, getLicenseStatus, type LicenseInfo } from "./license.ts";
import { activityNotice } from "./activity.ts";
import { transferState, type SqliteDatabase } from "./sqlite.ts";
import { createRequest, verifyResponse, normalizePublicConfig, type RecoveryPublicConfig } from "./recovery-protocol.mjs";
import { recoveryAuthority } from "./recovery-authority.ts";
import { serviceConfig } from "./unified-access.ts";

type Input=Record<string,unknown>;
type Ticket={request_text:string;user_id:string;binding:string;created:number;expires:number;attempts:number;proof:string|null;until_ms:number};
const ttl=6*3600000;
const digest=(v:string)=>createHash("sha256").update(v).digest("hex");
const same=(a:string,b:string)=>a.length===b.length&&timingSafeEqual(Buffer.from(a,"hex"),Buffer.from(b,"hex"));
const reply=(data:object,status=200)=>Response.json(data,{status,headers:{"Cache-Control":"no-store, private"}});
const fail=(error:string,status=400)=>reply({error},status);
const text=(v:unknown,max=256)=>typeof v==="string"&&v.length<=max?v:"";
const normal=(v:unknown)=>normalizeUsername(text(v));
const valid=(row:Ticket|undefined,now=Date.now())=>Boolean(row&&row.created<=now&&row.expires>now&&row.expires-row.created===ttl&&row.attempts<8);

function ensure(db:SqliteDatabase){
  db.native.exec(`
    CREATE TABLE IF NOT EXISTS recovery_authority(
      id INTEGER PRIMARY KEY CHECK(id=1), public_json TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS recovery_pending(
      id INTEGER PRIMARY KEY CHECK(id=1),request_text TEXT NOT NULL,user_id TEXT NOT NULL,
      binding TEXT NOT NULL,created INTEGER NOT NULL,expires INTEGER NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0,proof TEXT,until_ms INTEGER NOT NULL DEFAULT 0
    );
    CREATE TRIGGER IF NOT EXISTS recovery_account_removed AFTER DELETE ON users
      BEGIN DELETE FROM recovery_pending WHERE user_id=json_extract(OLD.data_json,'$.id'); END;
    CREATE TRIGGER IF NOT EXISTS recovery_account_changed AFTER UPDATE ON users
      BEGIN DELETE FROM recovery_pending WHERE user_id=json_extract(OLD.data_json,'$.id'); END;
  `);
}
function pending(db:SqliteDatabase){
  return db.native.prepare("SELECT * FROM recovery_pending WHERE id=1").get() as Ticket|undefined;
}
async function authority(db:SqliteDatabase){
  const value=(db.native.prepare("SELECT public_json FROM recovery_authority WHERE id=1").get() as {public_json:string}|undefined)?.public_json;
  return value?normalizePublicConfig(value):recoveryAuthority?normalizePublicConfig(recoveryAuthority):null;
}
function bind(license:LicenseInfo,user:Input,request:string,config:RecoveryPublicConfig){
  return digest(JSON.stringify([license.deviceId,license.storeId,license.licenseId,user.id,user.usernameNormalized,
    user.passwordHash,user.recoveryEpoch,user.owner,user.permissions,request,config]));
}
const shortId=(cfg:RecoveryPublicConfig)=>digest(JSON.stringify(cfg)).slice(0,16).toUpperCase();
const rates=new Map<string,number[]>();
function limited(key:string,n:number){
  const now=Date.now(),recent=(rates.get(key)??[]).filter(t=>t>now-60000);
  if(recent.length>=n)return true;
  rates.set(key,[...recent,now]);return false;
}
async function enrollment(db:SqliteDatabase,b:Input,principal:Principal|null){
  if(!principal||principal.principalType==="local")return fail("invalid",403);
  const id=principal.principalType==="owner"?"owner":principal.userId;
  return db.transaction(async()=>{
    if(transferState(db.native))return fail("unavailable",409);
    const users=db.collection("users");
    const user=await users.findOne({id,isActive:true});
    if(!user||!user.passwordHash)return fail("invalid",403);
    // Only the owner, or the single user administrator of a legacy shop without an owner.
    if(!user.owner){
      const all=await users.find().toArray();
      const managers=all.filter(u=>u.isActive&&Array.isArray(u.permissions)&&u.permissions.includes("settings.users.manage"));
      if(all.some(u=>u.owner)||managers.length!==1||managers[0].id!==id)return fail("invalid",403);
    }
    ensure(db);
    const config=await authority(db);
    if(b.action==="authority-info")return reply({configured:!!config,fingerprint:config?shortId(config):null});
    if(config)return fail("setup",409);
    if(limited("enroll",5))return fail("limited",429);
    if(!verifyPasswordHash(text(b.password,1024),String(user.passwordHash)))return fail("invalid",403);
    const cfg=await normalizePublicConfig(b.publicConfig);
    if(b.fingerprint!==shortId(cfg))return fail("invalid");
    db.native.prepare("INSERT INTO recovery_authority(id,public_json) VALUES(1,?)").run(JSON.stringify(cfg));
    await activityNotice(db,{type:"system",name:"إعداد استرجاع كلمة المرور"},"recovery.enroll","user",id,null,
      {id,username:user.username},shortId(cfg));
    return reply({ok:true,fingerprint:shortId(cfg)});
  });
}
async function online(b:Input){
  const cfg=serviceConfig();
  if(!cfg)return fail("unavailable",503);
  const action=String(b.action).slice(7);
  if(!["request","status","reset"].includes(action))return fail("invalid");
  const args:Input={platform:"windows",action,deviceId:await getDeviceId(),deviceKey:cfg.deviceKey};
  if(action==="request"){
    args.username=text(b.username,80).trim();args.role="device";
    if(!args.username||args.username==="0000")return fail("invalid");
  }else{
    if(!/^[a-f0-9-]{36}$/i.test(text(b.requestId))||!/^[a-f0-9]{64}$/.test(text(b.token)))return fail("invalid");
    args.requestId=b.requestId;args.token=b.token;
    if(action==="reset"){
      if(!text(b.newPassword))return fail("password");
      args.newPassword=b.newPassword;
    }
  }
  try{
    const response=await fetch(cfg.origin+"/v7/device/recovery",{method:"POST",cache:"no-store",redirect:"error",
      headers:{"content-type":"application/json"},body:JSON.stringify(args),signal:AbortSignal.timeout(12000)});
    if(response.status===429)return fail("limited",429);
    if(response.status===409)return fail("retry",409);
    if(response.status===403)return fail("expired",403);
    if(!response.ok)return fail(response.status===400?"invalid":"unavailable",response.status===400?400:503);
    const result=await response.json();
    if(action==="reset")return result.ok===true&&result.status==="reset"?reply({ok:true}):fail("unavailable",503);
    const {status,expiresIn,requestId,token}=result;
    if(action==="request"&&status==="pending"&&/^[a-f0-9-]{36}$/i.test(requestId)&&/^[a-f0-9]{64}$/.test(token))
      return reply({status,requestId,token,expiresIn},202);
    if(action==="status"&&["pending","approved","expired","rejected"].includes(status))return reply({status,expiresIn});
  }catch{}
  return fail("unavailable",503);
}

export async function recover(db:SqliteDatabase,b:Input,principal:Principal|null){
  if(process.env.ALKARNA_DESKTOP!=="1")return fail("unavailable",403);
  const action=text(b.action,30);
  const transfer=transferState(db.native);
  if(action.startsWith("online-"))return transfer==="frozen"?fail("unavailable",409):online(b);
  const hasUsers=!transfer&&await db.collection("users").countDocuments()>0;
  const license=hasUsers?await getLicenseStatus():null;
  if(action==="info"&&(!license?.valid||transfer))return reply({online:!!serviceConfig()&&transfer!=="frozen",offline:false});
  if(!license?.valid||transfer)return fail("unavailable",403);
  if(action==="enroll"||action==="authority-info")return enrollment(db,b,principal);
  const lic=license.license;
  return db.transaction(async()=>{
    if(transferState(db.native))return fail("unavailable",409);
    ensure(db);
    const config=await authority(db);
    const row=pending(db);
    const users=db.collection("users");
    const target=row?await users.findOne({id:row.user_id,isActive:true}):null;
    const active=!!config&&!!target&&!!row&&valid(row)&&
      bind(lic,target,row.request_text,config)===row.binding;
    if(action==="info")return reply({online:!!serviceConfig(),offline:!!config,offlineSetup:!config,
      ...(active&&row?{active:{requestText:row.request_text,expires:row.expires}}:{})});
    if(!config)return fail("setup",409);
    if(action==="offline-request"){
      const username=normal(b.username);
      if(!username||username==="0000")return fail("invalid");
      if(limited("create",8))return fail("limited",429);
      const user=await users.findOne({usernameNormalized:username,isActive:true});
      if(!user||!user.passwordHash)return fail("invalid");
      const created=Date.now(),expires=created+ttl;
      const requestText=await createRequest({deviceId:lic.deviceId,licenseId:lic.licenseId,storeId:lic.storeId,
        storeName:lic.storeName,userId:String(user.id),username:String(user.username),expires},config);
      db.native.prepare("INSERT OR REPLACE INTO recovery_pending(id,request_text,user_id,binding,created,expires) VALUES(1,?,?,?,?,?)")
        .run(requestText,String(user.id),bind(lic,user,requestText,config),created,expires);
      return reply({requestText,expires});
    }
    if(!row||!target||!active)return fail(row&&row.attempts>=8?"limited":"expired",403);
    if(action==="offline-verify"){
      if(!await verifyResponse(row.request_text,text(b.responseText,1024),config)){
        db.native.prepare("UPDATE recovery_pending SET attempts=attempts+1 WHERE id=1").run();
        return fail(row.attempts>=7?"limited":"invalid",403);
      }
      const grant=randomBytes(32).toString("hex");
      db.native.prepare("UPDATE recovery_pending SET proof=?,until_ms=? WHERE id=1")
        .run(digest(grant),Math.min(row.expires,Date.now()+300000));
      return reply({status:"approved",grant});
    }
    if(action!=="offline-reset")return fail("invalid");
    if(!row.proof||Date.now()>=row.until_ms||!same(row.proof,digest(text(b.grant))))return fail("expired",403);
    const password=text(b.newPassword);
    if(password.length<4||!password.trim())return fail("password");
    const update={passwordHash:hashPassword(password),recoveryEpoch:randomBytes(20).toString("hex"),updatedAt:new Date()};
    const result=await users.updateOne({id:row.user_id,isActive:true,passwordHash:target.passwordHash},{$set:update});
    if(!result.matchedCount)throw Error("Recovery no longer current");
    db.native.prepare("DELETE FROM recovery_pending WHERE id=1").run();
    await activityNotice(db,{type:"system",name:"استرجاع كلمة المرور"},"users.update","user",row.user_id,target,
      {...target,updatedAt:update.updatedAt,passwordChanged:true},String(target.username));
    return reply({ok:true});
  });
}
