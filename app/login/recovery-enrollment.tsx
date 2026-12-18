"use client";
import { useState, type FormEvent } from "react";
import { useI18n } from "../i18n/provider";

type Settings={configured:boolean;fingerprint:string|null};
async function api(action:string,options:Record<string,unknown>={}){
  const r=await fetch("/api/recovery",{method:"POST",cache:"no-store",credentials:"same-origin",redirect:"error",
    headers:{"content-type":"application/json","x-alkarna-recovery":"1"},
    body:JSON.stringify({action,...options}),signal:AbortSignal.timeout(10000)});
  if(!r.ok)throw Error(String(r.status));
  return await r.json();
}

export function RecoveryEnrollment(){
  const {locale}=useI18n();
  const t=(ar:string,fr:string)=>locale==="ar"?ar:fr;
  const [info,setInfo]=useState<Settings>(),[config,setConfig]=useState<unknown>(),[tag,setTag]=useState("");
  const [busy,setBusy]=useState(false),[error,setError]=useState("");
  async function load(){
    if(info||busy)return;
    setBusy(true);setError("");
    try{setInfo(await api("authority-info"))}
    catch{setError(t("ادخل بحساب المالك على جهاز مفعّل لإعداد الاسترجاع.","Connectez-vous comme propriétaire sur un appareil activé."))}
    finally{setBusy(false)}
  }
  async function select(file:File){
    setBusy(true);setConfig(undefined);setTag("");setError("");
    try{
      if(!/\.json$/i.test(file.name)||file.size>2048)throw Error();
      const {normalizePublicConfig}=await import("../../lib/recovery-protocol.mjs");
      const parsed=await normalizePublicConfig(await file.text());
      const hash=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(JSON.stringify(parsed)));
      const fingerprint=Array.from(new Uint8Array(hash).slice(0,8),x=>x.toString(16).padStart(2,"0")).join("").toUpperCase();
      setConfig(parsed);setTag(fingerprint);
    }catch{setError(t("اختر ملف الربط العام PUBLIC بصيغة JSON فقط.","Choisissez uniquement le fichier de liaison PUBLIC au format JSON."))}
    finally{setBusy(false)}
  }
  async function submit(e:FormEvent<HTMLFormElement>){
    e.preventDefault();
    if(!config||!tag||busy)return;
    const form=e.currentTarget;
    const password=String(new FormData(form).get("password")||"");
    form.reset();setError("");setBusy(true);
    try{
      const r=await api("enroll",{password,publicConfig:config,fingerprint:tag});
      setInfo({configured:true,fingerprint:r.fingerprint});setConfig(undefined);setTag("");
    }catch(ex){
      setError(ex instanceof Error&&ex.message==="429"?t("انتظر دقيقة ثم أعد المحاولة.","Réessayez dans une minute."):
        t("تعذّر الربط. تحقق من كلمة مرور المالك وحالة التفعيل.","Vérifiez le mot de passe du propriétaire et l’activation."));
    }finally{setBusy(false)}
  }
  return <details className="license-section" onToggle={e=>{if(e.currentTarget.open)void load()}}>
    <summary style={{cursor:"pointer"}}>{t("استرجاع كلمة المرور دون إنترنت","Récupération du mot de passe hors ligne")}</summary>
    {info?.configured&&<p>{t("تم إعداد الاسترجاع. بصمة الأداة","Récupération configurée. Empreinte de l’outil")} <bdi dir="ltr">{info.fingerprint}</bdi></p>}
    {info&&!info.configured&&<div style={{display:"grid",gap:9}}>
      <p>{t("اختر ملف الربط العام PUBLIC من أداة الاسترجاع الموثوقة. لا تستخدم ملف المفاتيح الخاص.","Choisissez le fichier PUBLIC de votre outil de récupération. Ne sélectionnez jamais votre coffre privé.")}</p>
      <input type="file" accept=".json" disabled={busy} onChange={e=>{
        const f=e.currentTarget.files?.[0];e.currentTarget.value="";if(f)void select(f);
      }}/>
      {config!=null&&<form onSubmit={submit} style={{display:"grid",gap:9}}>
        <strong dir="ltr">{tag}</strong>
        <label><input required type="checkbox" style={{width:"auto",marginInlineEnd:6}}/>
          {t("طابقت البصمة مع أداة الدعم. أوافق على اعتمادها لاسترجاع حسابات هذا الجهاز. الربط لمرة واحدة.",
            "Empreinte vérifiée. J’autorise cet outil à réinitialiser les comptes de cet appareil. Liaison unique.")}</label>
        <label>{t("كلمة مرور المالك الحالية","Mot de passe actuel du propriétaire")}<input required type="password" name="password" autoComplete="current-password" disabled={busy}/></label>
        <button className="primary" disabled={busy} type="submit">{t("اعتماد أداة الاسترجاع","Autoriser l’outil")}</button>
      </form>}
    </div>}
    {busy&&<p role="status">{t("جارٍ التحقق…","Vérification…")}</p>}
    {error&&<p role="alert" className="login-error">{error}</p>}
  </details>;
}
