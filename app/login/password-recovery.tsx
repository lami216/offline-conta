"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { Check, ClipboardPaste, Copy, FileDown, FileUp, QrCode, X } from "lucide-react";
import { useI18n } from "../i18n/provider";
import styles from "./password-recovery.module.css";

type LocalRequest = { requestText: string; expires: number };
type OnlineTicket = { requestId: string; token: string };
type Info = { offline: boolean; online: boolean; offlineSetup?: boolean; active?: LocalRequest };
type Stage =
  | { step: "loading" | "failed" | "done" }
  | { step: "request"; online: boolean }
  | { step: "exchange"; request: LocalRequest }
  | { step: "pending"; ticket: OnlineTicket }
  | { step: "reset"; grant: string; ticket?: never }
  | { step: "reset"; ticket: OnlineTicket; grant?: never };
type Reply = Partial<Info & LocalRequest & OnlineTicket> & {
  error?: string; status?: string; grant?: string; ok?: boolean;
};
type Props = { initialUsername: string; initialCode?: string; onClose: () => void };
type QR = { render: (text: string) => HTMLCanvasElement; read: (file: File) => Promise<string> };

// Load only the bundled, same-origin decoder and encoder on demand.
let qrReady: Promise<QR> | undefined;
async function loadQR(): Promise<QR> {
  const host = window as Window & { AlkarnaQR?: QR };
  if (host.AlkarnaQR) return host.AlkarnaQR;
  if (!qrReady) {
    qrReady = (async () => {
      for (const filename of ["qrcode.js", "jsQR.js", "recovery-qr.js"]) {
        await new Promise<void>((resolve, reject) => {
          const script = document.createElement("script");
          script.src = "/recovery/" + filename;
          script.onload = () => resolve();
          script.onerror = () => reject(new Error("QR"));
          document.head.append(script);
        });
      }
      if (!host.AlkarnaQR) throw new Error("QR");
      return host.AlkarnaQR;
    })().catch(error => { qrReady = undefined; throw error; });
  }
  return qrReady;
}

async function call(action: string, fields: Record<string, string> = {}, signal?: AbortSignal): Promise<Reply> {
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (signal?.aborted) return { error: "unavailable" };
  signal?.addEventListener("abort", abort, { once: true });
  const timer = window.setTimeout(abort, 17000);
  try {
    const response = await fetch("/api/recovery", {
      method: "POST", cache: "no-store", credentials: "same-origin", redirect: "error",
      headers: { "content-type": "application/json", "x-alkarna-recovery": "1" },
      body: JSON.stringify({ action, ...fields }), signal: controller.signal,
    });
    const data = await response.json();
    if (data && typeof data === "object" && !Array.isArray(data) && response.ok) return data;
    return { error: typeof data?.error === "string" ? data.error : "unavailable" };
  } catch {
    return { error: "unavailable" };
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", abort);
  }
}

function saveRequest(text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: "text/plain;charset=utf-8" }));
  const link = document.createElement("a");
  link.download = "AlKarna-Request.txt";
  link.href = url;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}
const compact = (text: string) => text.replace(/\s/g, "");

export function PasswordRecovery({ initialUsername, initialCode, onClose }: Props) {
  const { locale } = useI18n();
  const tr = (ar: string, fr: string) => locale === "ar" ? ar : fr;
  const [info, setInfo] = useState<Info>();
  const [stage, setStage] = useState<Stage>({ step: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [username, setUsername] = useState(initialUsername === "0000" ? "" : initialUsername);
  const [responseText, setResponseText] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [showQR, setShowQR] = useState(false);
  const work = useRef(false);
  const requestBox = useRef<HTMLTextAreaElement>(null);
  const responseBox = useRef<HTMLTextAreaElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const qrDialog = useRef<HTMLDialogElement>(null);
  const qrBox = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const controller = new AbortController();
    async function start() {
      const data = await call("info", {}, controller.signal);
      if (controller.signal.aborted) return;
      if (data.error || typeof data.offline !== "boolean" || typeof data.online !== "boolean") {
        setStage({ step: "failed" }); setError(data.error || "unavailable"); return;
      }
      setInfo({ offline: data.offline, online: data.online, offlineSetup: data.offlineSetup, active: data.active });
      if (data.offline && data.active?.requestText) {
        if (initialCode) {
          const reply = await call("offline-verify", { responseText: compact(initialCode) }, controller.signal);
          if (controller.signal.aborted) return;
          if (reply.status === "approved" && reply.grant) {
            setStage({ step: "reset", grant: reply.grant }); return;
          }
          setError(reply.error || "invalid");
        }
        setStage({ step: "exchange", request: data.active });
      } else {
        if (initialCode) setError(data.offlineSetup ? "setup" : "missing");
        setStage({ step: "request", online: !data.offline });
      }
    }
    void start();
    return () => controller.abort();
  }, [initialCode, attempt]);

  useEffect(() => {
    const request = info?.active;
    if (!request) return;
    const timer = window.setTimeout(() => {
      setInfo(old => old && { ...old, active: undefined });
      if (stage.step === "exchange" && stage.request === request) {
        setShowQR(false);
        setResponseText("");
        setStage({ step: "request", online: false });
        setError("expired");
      }
    }, Math.max(0, request.expires - Date.now()));
    return () => window.clearTimeout(timer);
  }, [info?.active, stage]);

  useEffect(() => {
    if (stage.step !== "pending") return;
    const controller = new AbortController();
    const ticket = stage.ticket;
    let timer: number;
    async function poll() {
      const result = await call("online-status", ticket, controller.signal);
      if (controller.signal.aborted) return;
      if (result.status === "approved") {
        setError(""); setStage({ step: "reset", ticket }); return;
      }
      const reason = result.error || result.status || "unavailable";
      if (["expired", "rejected", "invalid", "missing"].includes(reason)) {
        setStage({ step: "request", online: true }); setError(reason); return;
      }
      setError(reason === "pending" ? "" : reason);
      timer = window.setTimeout(poll, reason === "pending" ? 5000 : 15000);
    }
    timer = window.setTimeout(poll, 4500);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [stage]);

  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 2000);
    return () => window.clearTimeout(timer);
  }, [copied]);

  useEffect(() => {
    if (!showQR || stage.step !== "exchange") return;
    let active = true;
    const dialog = qrDialog.current;
    const target = qrBox.current;
    if (!target || !dialog) return;
    dialog.showModal();
    loadQR().then(qr => {
      if (active) target.replaceChildren(qr.render(stage.request.requestText));
    }).catch(() => {
      if (active) { setError("qr"); setShowQR(false); }
    });
    return () => { active = false; target.replaceChildren(); dialog.close(); };
  }, [showQR, stage]);

  async function run(action: () => Promise<void>) {
    if (work.current) return;
    work.current = true; setBusy(true); setError("");
    try { await action(); }
    catch { setError("unavailable"); }
    finally { work.current = false; setBusy(false); }
  }
  function startOver(online: boolean) {
    setError(""); setResponseText(""); setCopied(false); setStage({ step: "request", online });
  }
  async function ask(event: FormEvent) {
    event.preventDefault();
    if (stage.step !== "request" || !username.trim()) return;
    await run(async () => {
      const data = await call(stage.online ? "online-request" : "offline-request", { username: username.trim() });
      if (data.error) { setError(data.error); return; }
      if (stage.online && data.status === "pending" && data.requestId && data.token) {
        setStage({ step: "pending", ticket: { requestId: data.requestId, token: data.token } });
      } else if (!stage.online && data.requestText && data.expires) {
        const request = { requestText: data.requestText, expires: data.expires };
        setInfo(old => old && { ...old, active: request });
        setStage({ step: "exchange", request });
      } else setError("unavailable");
    });
  }
  async function checkResponse(raw: string) {
    const code = compact(raw);
    if (!/^AKR1\.[\w-]{86}$/.test(code)) { setError("invalid"); return; }
    const data = await call("offline-verify", { responseText: code });
    if (data.status === "approved" && data.grant) {
      setResponseText(""); setStage({ step: "reset", grant: data.grant });
    } else {
      if (data.error === "expired" || data.error === "limited") {
        setInfo(old => old && { ...old, active: undefined });
        startOver(false);
      }
      setError(data.error || "invalid");
    }
  }
  function loadResponse(getText: () => Promise<string>, failure: string) {
    void run(async () => {
      let value: string;
      try { value = await getText(); }
      catch { responseBox.current?.focus(); setError(failure); return; }
      if (value.length > 4096) { setError("invalid"); return; }
      setResponseText(value);
      await checkResponse(value);
    });
  }
  function openFile(file: File) {
    if (/^image\/(?:png|jpeg|webp)$/.test(file.type)) {
      loadResponse(async () => (await loadQR()).read(file), "qr");
    } else if (file.size <= 4096) {
      loadResponse(() => file.text(), "invalid");
    } else setError("invalid");
  }
  async function copyRequest(text: string) {
    setError("");
    try { await navigator.clipboard.writeText(text); setCopied(true); }
    catch { requestBox.current?.select(); setError("copy"); }
  }
  async function reset(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (stage.step !== "reset") return;
    const form = event.currentTarget;
    const values = new FormData(form);
    const newPassword = String(values.get("newPassword") ?? "");
    if (newPassword !== values.get("confirmation")) { setError("mismatch"); return; }
    await run(async () => {
      const result = stage.ticket
        ? await call("online-reset", { ...stage.ticket, newPassword })
        : await call("offline-reset", { grant: stage.grant, newPassword });
      form.reset();
      if (result.ok) { setStage({ step: "done" }); setInfo(undefined); return; }
      if (result.error === "expired" || result.error === "invalid") startOver(!!stage.ticket);
      setError(result.error || "retry");
    });
  }
  const messages: Record<string, string> = {
    missing: tr("لا يوجد طلب صالح. أنشئ طلبًا جديدًا من هذا الجهاز.", "Aucune demande valide. Créez une demande sur cet appareil."),
    invalid: tr("تحقق من بيانات الطلب والرمز وحاول مجددًا.", "Vérifiez la demande et le code, puis réessayez."),
    rejected: tr("رُفض الطلب. تواصل مع مسؤول التفعيل.", "Demande refusée. Contactez le responsable."),
    expired: tr("انتهت صلاحية الطلب. أنشئ طلبًا جديدًا.", "La demande a expiré. Créez-en une nouvelle."),
    limited: tr("محاولات كثيرة. انتظر قليلًا قبل المحاولة مجددًا.", "Trop de tentatives. Patientez avant de réessayer."),
    retry: tr("تعذّر تأكيد التغيير. جرّب تسجيل الدخول قبل طلب رمز آخر.", "Changement non confirmé. Essayez de vous connecter avant une nouvelle demande."),
    mismatch: tr("كلمتا المرور غير متطابقتين.", "Les mots de passe ne correspondent pas."),
    password: tr("تحقق من طول كلمة المرور الجديدة.", "Vérifiez la longueur du nouveau mot de passe."),
    setup: tr("لم يُجهّز استرجاع المستخدم المحلي. تواصل مع مسؤول التفعيل.", "La récupération locale reste à configurer. Contactez le responsable."),
    qr: tr("تعذّرت قراءة الرمز أو عرضه. استخدم النص أو الملف.", "Code QR indisponible. Utilisez le texte ou le fichier."),
    copy: tr("حدّد النص وانسخه يدويًا.", "Sélectionnez et copiez le texte manuellement."),
    paste: tr("الصق الرمز داخل الخانة مباشرة.", "Collez le code directement dans le champ."),
    unavailable: tr("تعذّر الاتصال. تحقق من الاتصال وحاول مجددًا.", "Connexion impossible. Vérifiez la connexion et réessayez."),
  };
  const again = tr("العودة لتسجيل الدخول", "Retour à la connexion");
  const wait = tr("لحظة من فضلك…", "Un instant…");
  return <section className={styles.recovery} aria-label={tr("استرجاع كلمة المرور", "Récupération du mot de passe")}>
    <h2>{stage.step === "reset" ? tr("تعيين كلمة مرور جديدة", "Nouveau mot de passe") : tr("استرجاع كلمة المرور", "Récupération du mot de passe")}</h2>
    {stage.step === "loading" && <p role="status">{wait}</p>}
    {stage.step === "failed" && <button className={styles.outline} type="button" onClick={() => {
      setError(""); setStage({ step: "loading" }); setAttempt(attempt + 1);
    }}>{tr("إعادة المحاولة", "Réessayer")}</button>}
    {stage.step === "request" && info && <>
      {info.offline && info.online && <div className={styles.tabs} role="group" aria-label={tr("كلمة المرور المطلوبة", "Mot de passe à réinitialiser")}>
        <button type="button" aria-pressed={!stage.online} disabled={busy} onClick={() => startOver(false)}>{tr("مستخدم الجهاز", "Utilisateur local")}</button>
        <button type="button" aria-pressed={stage.online} disabled={busy} onClick={() => startOver(true)}>{tr("حساب المتجر", "Compte du magasin")}</button>
      </div>}
      {info.offlineSetup && error !== "setup" && <p>{messages.setup}</p>}
      {(info.offline || info.online) ? <form onSubmit={ask}>
        <p>{stage.online ? tr("اطلب موافقة مسؤول التفعيل من جهاز معتمد لتغيير كلمة مرور تسجيل الأجهزة.", "Demandez une autorisation depuis un appareil approuvé pour réinitialiser le mot de passe du magasin.") :
          tr("أدخل اسم المستخدم على هذا الجهاز لإنشاء طلب مشفّر دون إنترنت.", "Saisissez le nom d’utilisateur local pour créer une demande chiffrée hors ligne.")}</p>
        <label>{stage.online ? tr("اسم حساب المتجر", "Compte du magasin") : tr("اسم المستخدم", "Nom d’utilisateur")}
          <input name="username" autoComplete="off" autoCapitalize="none" spellCheck={false} maxLength={stage.online ? 80 : 256}
            value={username} onChange={e => setUsername(e.target.value)} readOnly={busy} required />
        </label>
        {!stage.online && info.active && <p>{tr("إنشاء طلب جديد يلغي الرمز السابق.", "Une nouvelle demande invalide le code précédent.")}</p>}
        <button className={styles.primary} disabled={busy || !username.trim()}>{busy ? wait : stage.online ? tr("إرسال الطلب", "Envoyer la demande") : tr("إنشاء طلب الاسترجاع", "Créer la demande")}</button>
        {!stage.online && info.active && <button type="button" disabled={busy} className={styles.outline} onClick={() => {
          if (info.active) { setError(""); setStage({ step: "exchange", request: info.active }); }
        }}>{tr("متابعة الطلب السابق", "Reprendre la demande")}</button>}
      </form> : !info.offlineSetup && <p>{tr("لا تتوفر طريقة استرجاع على هذا الجهاز. تواصل مع مسؤول التفعيل.", "Aucun moyen de récupération disponible. Contactez le responsable.")}</p>}
    </>}
    {stage.step === "pending" && <div className={styles.notice} role="status">
      <strong>{tr("بانتظار موافقة مسؤول التفعيل", "En attente d’approbation")}</strong>
      <bdi dir="ltr">{stage.ticket.requestId.slice(0, 8)}</bdi>
      <p>{tr("طابق رقم الطلب مع المسؤول وأبقِ الصفحة مفتوحة. إذا لم يكن جهازك معتمدًا، تواصل معه مباشرة.", "Confirmez ce numéro avec le responsable. Gardez cette fenêtre ouverte. Si l’appareil n’est pas approuvé, contactez-le directement.")}</p>
    </div>}
    {stage.step === "exchange" && <>
      <div className={styles.codes}>
        <strong>{tr("طلب الاسترجاع المشفّر", "Demande chiffrée")}</strong>
        <p>{tr("أرسله إلى مسؤول التفعيل فقط. ينتهي في ", "Envoyez-la au responsable uniquement. Expire le ")}
          <bdi>{new Date(stage.request.expires).toLocaleString(locale === "ar" ? "ar-u-nu-latn" : "fr-FR",
            { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</bdi>
        </p>
        <textarea ref={requestBox} readOnly value={stage.request.requestText} rows={2} dir="ltr" spellCheck={false}
          autoComplete="off" onFocus={e => e.currentTarget.select()} aria-label={tr("نص الطلب", "Texte de la demande")} />
        <div className={styles.line}>
          <button type="button" className={styles.outline} onClick={() => void copyRequest(stage.request.requestText)}>
            {copied ? <Check/> : <Copy/>}{copied ? tr("تم النسخ", "Copié") : tr("نسخ", "Copier")}</button>
          <button type="button" className={styles.outline} onClick={() => saveRequest(stage.request.requestText)}><FileDown/>{tr("حفظ ملف", "Fichier")}</button>
          <button type="button" className={styles.outline} onClick={() => setShowQR(true)}><QrCode/>QR</button>
        </div>
        {showQR && <dialog ref={qrDialog} className={styles.qr} onCancel={() => setShowQR(false)} aria-label={tr("رمز الطلب", "QR de la demande")}>
          <div className={styles.qrTitle}><strong>{tr("صوّر رمز الطلب كاملًا", "Photographiez tout le code QR")}</strong>
            <button className={styles.outline} type="button" aria-label={tr("إغلاق", "Fermer")} onClick={() => setShowQR(false)}><X/></button></div>
          <div ref={qrBox}>{wait}</div>
        </dialog>}
      </div>
      <form onSubmit={e => { e.preventDefault(); void run(() => checkResponse(responseText)); }}>
        <label>{tr("رمز الاسترجاع", "Code de récupération")}
          <textarea ref={responseBox} dir="ltr" rows={2} value={responseText} readOnly={busy} required maxLength={4096}
            placeholder={tr("الصق الرمز الذي وصلك", "Collez le code reçu")} autoComplete="off" autoCapitalize="none" spellCheck={false}
            onChange={e => { setResponseText(e.target.value); setError(""); }}
            onPaste={event => {
              const content = event.clipboardData.getData("text");
              if (/^AKR1\.[\w-]{86}$/.test(compact(content))) {
                event.preventDefault(); loadResponse(async () => content, "paste");
              }
            }} />
        </label>
        <input type="file" hidden ref={fileInput} accept=".txt,text/plain,image/png,image/jpeg,image/webp"
          onChange={event => { const file = event.target.files?.[0]; event.target.value = ""; if (file) openFile(file); }} />
        <div className={styles.line}>
          <button type="button" disabled={busy} className={styles.outline} onClick={() => loadResponse(() => navigator.clipboard.readText(), "paste")}>
            <ClipboardPaste/>{tr("لصق", "Coller")}</button>
          <button type="button" disabled={busy} className={styles.outline} onClick={() => fileInput.current?.click()}>
            <FileUp/>{tr("ملف أو صورة QR", "Fichier ou image QR")}</button>
        </div>
        <button className={styles.primary} disabled={busy || !responseText.trim()}>{busy ? wait : tr("التحقق من الرمز", "Vérifier le code")}</button>
      </form>
      <button type="button" disabled={busy} className={styles.link} onClick={() => startOver(false)}>{tr("طلب جديد أو حساب آخر", "Nouvelle demande ou autre compte")}</button>
    </>}
    {stage.step === "reset" && <form autoComplete="off" onSubmit={reset}>
      <p>{stage.ticket ? tr("ستتغيّر كلمة مرور تسجيل الأجهزة لهذا المتجر.", "Le mot de passe de connexion des appareils de ce magasin sera modifié.") :
        tr("تتغيّر كلمة مرور المستخدم المحلي فقط. الحد الأدنى أربعة أحرف.", "Seul le mot de passe local changera. Quatre caractères minimum.")}</p>
      <label>{tr("كلمة المرور الجديدة", "Nouveau mot de passe")}
        <input type="password" name="newPassword" required autoComplete="new-password" readOnly={busy} minLength={stage.ticket ? 1 : 4} maxLength={256} /></label>
      <label>{tr("تأكيد كلمة المرور", "Confirmer le mot de passe")}
        <input type="password" name="confirmation" required autoComplete="new-password" readOnly={busy} minLength={stage.ticket ? 1 : 4} maxLength={256} /></label>
      <button className={styles.primary} disabled={busy}>{busy ? wait : tr("حفظ كلمة المرور", "Enregistrer")}</button>
    </form>}
    {error && <p role="alert" className="login-error">{messages[error] || messages.unavailable}</p>}
    {stage.step === "done" && <div className={styles.notice} role="status">
      <strong>{tr("تم تغيير كلمة المرور", "Mot de passe modifié")}</strong>
      <p>{tr("سجّل الدخول بكلمة المرور الجديدة.", "Reconnectez-vous avec le nouveau mot de passe.")}</p>
    </div>}
    <button type="button" className={stage.step === "done" ? styles.primary : styles.link} disabled={busy} onClick={onClose}>{again}</button>
  </section>;
}
