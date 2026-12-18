"use client";
import { type FormEvent, type ReactNode, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useI18n } from "../i18n/provider";
import { translateApiError } from "../i18n/api-errors";
import { OfflinePanel, WaitingForCloud, useAccess, useRemoteLogin } from "./device-access";
import { PasswordRecovery } from "./password-recovery";

export function LoginForm({exitButton,deviceEntry=false}:{exitButton:ReactNode;deviceEntry?:boolean}) {
  const {t,locale}=useI18n();
  const {info:access,failed,retry}=useAccess(deviceEntry),remote=useRemoteLogin();
  const [offline,setOffline]=useState(false),[offerStore,setOfferStore]=useState(false);
  const [recovery,setRecovery]=useState<{initialUsername:string;initialCode?:string}>();
  const loading=deviceEntry&&!access;
  const server=access?.transfer==="cloud"||!!access?.online&&access.setup;
  const canOfferStore=deviceEntry&&!!access?.online&&!access.setup&&!access.transfer;
  const [username,setUsername]=useState(""),[password,setPassword]=useState(""),[error,setError]=useState(""),[submitting,setSubmitting]=useState(false);
  const usernameRef=useRef<HTMLInputElement>(null),passwordRef=useRef<HTMLInputElement>(null),router=useRouter();
  const active=useRef(false);
  useEffect(()=>{if(!error)return;const timer=window.setTimeout(()=>setError(""),2800);return()=>window.clearTimeout(timer)},[error]);
  function clearEntry(){
    setUsername("");setPassword("");setError("");setOfferStore(false);remote.clear();
  }
  function startRecovery(initialCode?:string){
    setRecovery({initialUsername:username.trim()==="0000"?"":username.trim(),initialCode});
    clearEntry();
  }
  async function loginOnline(){
    if(active.current)return;
    active.current=true;setSubmitting(true);setOfferStore(false);setPassword("");setError("");
    try{await remote.login(username,password)}
    finally{active.current=false;setSubmitting(false)}
  }
  async function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(loading||submitting||remote.confirming||active.current||offerStore)return;
    if(!access?.transfer&&deviceEntry&&username==="0000"&&!password){clearEntry();setOffline(true);return}
    if(deviceEntry&&username.trim()==="0000"&&password){startRecovery(password);return}
    if(server)return loginOnline();
    active.current=true;setSubmitting(true);setError("");remote.clear();
    try {
      const body=new FormData();body.set("username",username);body.set("password",password);
      const headers=new Headers({"x-alkarna-login-ui":"1"});
      if(canOfferStore)headers.set("x-alkarna-store-candidate","1");
      const response=await fetch("/api/auth/login",{method:"POST",headers,body,redirect:"error",signal:AbortSignal.timeout(15000)});
      const result=await response.json() as {ok:boolean;field?:"username"|"password";error?:string;storeCandidate?:boolean};
      if(response.ok&&result.ok){router.replace("/");router.refresh();return}
      if(canOfferStore&&response.status===401&&result.ok===false&&result.storeCandidate===true&&result.field==="username"){
        setOfferStore(true);return;
      }
      setError(translateApiError(locale,result.error??"تعذر تسجيل الدخول"));
      if(result.field==="username"){setUsername("");requestAnimationFrame(()=>usernameRef.current?.focus())}
      else if(result.field==="password"){setPassword("");requestAnimationFrame(()=>passwordRef.current?.focus())}
    } catch {setError(t("تعذر الاتصال بالتطبيق"))} finally {active.current=false;setSubmitting(false)}
  }
  if(access?.transfer==="frozen")return <><WaitingForCloud/>{exitButton}</>;
  if(offline)return <OfflinePanel back={()=>setOffline(false)}/>;
  if(recovery)return <PasswordRecovery {...recovery} onClose={()=>setRecovery(undefined)}/>;
  if(offerStore)return <>
    <p className="login-title">{locale==="ar"?"لم نجد هذا الاسم على الجهاز":"Nom introuvable sur cet appareil"}</p>
    <strong style={{textAlign:"center",overflowWrap:"anywhere"}}><bdi>{username}</bdi></strong>
    <p style={{margin:0,fontSize:13,lineHeight:1.7}}>{locale==="ar"?"إذا كان هذا حساب المتجر، هل تريد إرسال اسم المستخدم وكلمة المرور إلى خادم المتجر عبر الإنترنت؟":"S’agit-il du compte du magasin ? Envoyer le nom d’utilisateur et le mot de passe au serveur du magasin par Internet ?"}</p>
    <div className="login-actions">
      <button type="button" className="login-exit" onClick={()=>{setOfferStore(false);requestAnimationFrame(()=>usernameRef.current?.select())}}>{locale==="ar"?"تصحيح الاسم":"Corriger le nom"}</button>
      <button type="button" className="login-submit" onClick={()=>void loginOnline()}>{locale==="ar"?"دخول عبر الإنترنت":"Connexion en ligne"}</button>
    </div>
  </>;
  return <>
    {deviceEntry&&<p className="login-title">{t("تسجيل الدخول")}</p>}
    {loading&&(failed?<div role="alert">
      <p>{locale==="ar"?"تعذّر تحديد طريقة الدخول على هذا الجهاز.":"Impossible de déterminer le mode de connexion de cet appareil."}</p>
      <button type="button" className="soft" onClick={retry}>{locale==="ar"?"إعادة المحاولة":"Réessayer"}</button>
    </div>:<p role="status">{locale==="ar"?"جارٍ التحقق من إعدادات الجهاز…":"Vérification des paramètres de l’appareil…"}</p>)}
    {access?.transfer==="cloud"&&<p role="status">{access.shopName} · {locale==="ar"?"تعدد الأجهزة مُفعّل. سجّل الدخول عبر الإنترنت.":"Mode en ligne actif. Connectez-vous."}</p>}
    {remote.message}
    {!remote.confirming&&<form onSubmit={submit}>
      <label>{t("اسم المستخدم")}<input ref={usernameRef} name="username" required disabled={loading} readOnly={submitting} autoCapitalize="none" spellCheck={false} autoComplete={server?"off":"username"} value={username} onChange={event=>setUsername(event.target.value)}/></label>
      <label>{t("كلمة المرور")}<input ref={passwordRef} name="password" type="password" disabled={loading} readOnly={submitting} required={!!access?.transfer||!deviceEntry||username!=="0000"} autoComplete={server?"off":"current-password"} value={password} onChange={event=>setPassword(event.target.value)}/></label>
      {deviceEntry&&<button type="button" disabled={loading||submitting} onClick={()=>startRecovery()} style={{justifySelf:"start",padding:0,border:0,background:"none",color:"#145b47",fontSize:12,fontWeight:700}}>{locale==="ar"?"نسيت كلمة المرور؟":"Mot de passe oublié ?"}</button>}
      {error&&<p className="login-error" role="alert">{error}</p>}
      <div className="login-actions"><button className="login-submit" type="submit" disabled={submitting||loading}>{submitting?t("جارٍ الدخول..."):t("تسجيل الدخول")}</button>{exitButton}</div>
    </form>}
  </>;
}
