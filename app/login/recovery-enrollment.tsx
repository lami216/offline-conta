"use client";
import { useI18n } from "../i18n/provider";

export function RecoveryEnrollment(){
  const {locale}=useI18n();
  return <p className="muted">{locale==="ar"
    ?"لاسترجاع كلمة المرور، اختر «نسيت كلمة المرور؟» من شاشة الدخول وأرسل رمز الطلب إلى الدعم."
    :"Pour réinitialiser le mot de passe, choisissez « Mot de passe oublié ? » à la connexion et transmettez le code de demande au support."}</p>;
}
