"use client";

import { useEffect, useState } from "react";
import { Copy, KeyRound, LogIn, ShieldCheck, UserRoundX } from "lucide-react";
import { AldeemDialog } from "@/components/aldeem/people/dialog";
import { useAldeemConfirm } from "@/components/aldeem/use-confirm";
import { readAldeemSupplierPortalStateAction, revokeAldeemSupplierPortalAction, setAldeemSupplierPortalLoginAction } from "@/app/actions/aldeem-supplier-portal";
import { ALDEEM_SUPPLIER_LOGIN, type SupplierPortalState } from "@/lib/aldeem/supplier-portal";
import p from "@/components/aldeem/people/people.module.css";
import f from "@/components/aldeem/people/form.module.css";
import s from "./suppliers.module.css";

const validEmail = (value: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());

/** «دخول المورد لصفحته»: the email and password the supplier signs in with, set from its record. Saving needs «تعديل» on
 *  «الموردون وحساباتهم» and the database checks it again; nothing is sent to the supplier, the password is handed over by hand */
export function SupplierPortalAccess({ supplier, onClose }: { supplier: { id: string; name: string; email?: string }; onClose: () => void }) {
  const [state, setState] = useState<SupplierPortalState | null>(null);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);
  const [shown, setShown] = useState<{ email: string; password: string } | null>(null);
  const [ask, confirmWindow] = useAldeemConfirm();
  useEffect(() => {
    let live = true;
    readAldeemSupplierPortalStateAction(supplier.id).then(result => {
      if (!live) return;
      if (!result.ok) { setMessage({ text: result.message, error: true }); return; }
      setState(result.data);
      setEmail(result.data.email ?? supplier.email ?? "");
    }, () => { if (live) setMessage({ text: "تعذر الاتصال", error: true }); });
    return () => { live = false; };
  }, [supplier.id, supplier.email]);

  // A strong password made in the browser, shown once for the owner to hand over
  const generate = () => {
    const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";
    const bytes = crypto.getRandomValues(new Uint8Array(12));
    let value = Array.from(bytes, byte => alphabet[byte % alphabet.length]).join("");
    if (!/\d/.test(value)) value = value.slice(0, 11) + String(bytes[0] % 10);
    setPassword(value);
  };
  async function save() {
    if (busy || !validEmail(email) || password.length < 8) return;
    setBusy(true); setMessage(null);
    try {
      const result = await setAldeemSupplierPortalLoginAction(supplier.id, email.trim(), password);
      if (!result.ok) { setMessage({ text: result.message, error: true }); return; }
      setState(result.data); setShown({ email: email.trim().toLowerCase(), password }); setPassword("");
      setMessage({ text: "تم حفظ دخول المورد ويدخل من رابط بوابة الموردين", error: false });
    } catch { setMessage({ text: "تعذر الاتصال حاول مجددًا", error: true }); }
    finally { setBusy(false); }
  }
  async function revoke() {
    if (busy || !await ask(`إيقاف الدخول يمنع ${supplier.name} من فتح صفحته حتى تعيد تفعيله هل تتابع؟`, "إيقاف الدخول")) return;
    setBusy(true); setMessage(null);
    try {
      const result = await revokeAldeemSupplierPortalAction(supplier.id);
      if (!result.ok) { setMessage({ text: result.message, error: true }); return; }
      setState(result.data); setShown(null);
      setMessage({ text: "تم إيقاف دخول المورد", error: false });
    } catch { setMessage({ text: "تعذر الاتصال حاول مجددًا", error: true }); }
    finally { setBusy(false); }
  }
  function copy(text: string, done: string) {
    const manual = () => setMessage({ text: `تعذر النسخ انسخه يدويًا ${text}`, error: true });
    if (!navigator.clipboard) { manual(); return; }
    navigator.clipboard.writeText(text).then(() => setMessage({ text: done, error: false }), manual);
  }
  const link = typeof window === "undefined" ? ALDEEM_SUPPLIER_LOGIN : window.location.origin + ALDEEM_SUPPLIER_LOGIN;
  const emailInvalid = email.trim() !== "" && !validEmail(email);

  return <AldeemDialog open title={`دخول ${supplier.name} لصفحته`} subtitle="يرى المورد أوامر الشراء وفواتيره ومرتجعاته ودفعاته ورصيده وكشف حسابه وأصنافه وخصوماته فقط"
    icon={state?.enabled ? <ShieldCheck size={20} /> : <LogIn size={20} />} size="md" onClose={() => { if (!busy) onClose(); }}
    footer={<div className={p.formActions}>
      <button type="button" className={p.primary} disabled={busy || !state || !validEmail(email) || password.length < 8 || !state.supplierActive} onClick={() => void save()}>
        <KeyRound size={16} aria-hidden="true" />{busy ? "جار الحفظ" : state?.enabled ? "حفظ البريد وكلمة المرور" : "تفعيل الدخول"}</button>
      {state?.enabled && <button type="button" className={p.secondary} disabled={busy} onClick={() => void revoke()}><UserRoundX size={16} aria-hidden="true" />إيقاف الدخول</button>}
      <button type="button" className={p.secondary} disabled={busy} onClick={onClose}>إغلاق</button>
    </div>}>
    {confirmWindow}
    <div className={f.form}>
      {!state ? !message && <div className={p.skeleton} style={{ height: 120 }} role="status" aria-label="جار التحميل" aria-busy="true" />
        : <p className={s.portalState} data-active={state.enabled}>{state.enabled ? `الدخول مفعّل بالبريد ${state.email}` : state.email ? "الدخول موقوف ويعود بحفظ كلمة مرور جديدة" : "لم يُفعّل دخول هذا المورد بعد"}
          {!state.supplierActive && <span>المورد موقوف في ملفه فعّله أولًا</span>}</p>}
      <div className={f.grid}>
        <label className={`${f.field} ${f.wide}`}><span className={f.label}>البريد الإلكتروني<em data-required="true">مطلوب</em></span>
          <input type="email" dir="ltr" autoComplete="off" maxLength={160} value={email} disabled={busy || !state} aria-invalid={emailInvalid} onChange={event => setEmail(event.target.value)} placeholder="supplier@example.com" />
          {emailInvalid && <small className={f.invalid} role="alert">اكتب بريدًا إلكترونيًا صحيحًا</small>}</label>
        <label className={`${f.field} ${f.wide}`}><span className={f.label}>كلمة المرور<em data-required="true">مطلوب</em></span>
          <span className={s.passwordRow}><input type="text" dir="ltr" autoComplete="new-password" maxLength={72} value={password} disabled={busy || !state} aria-invalid={password.length > 0 && password.length < 8} onChange={event => setPassword(event.target.value)} />
            <button type="button" className={p.secondary} disabled={busy || !state} onClick={generate}><KeyRound size={15} aria-hidden="true" />توليد</button></span>
          {password.length > 0 && password.length < 8 ? <small className={f.invalid} role="alert">كلمة المرور 8 خانات على الأقل</small>
            : <small className={f.hint}>{state?.enabled ? "اكتب كلمة مرور جديدة لتغييرها فالحالية لا تُعرض" : "تظهر هنا مرة واحدة سلّمها للمورد بنفسك فلا تُرسل في رسالة من برندة"}</small>}</label>
      </div>
      {shown && <div className={s.handover}>
        <strong>سلّم المورد بيانات دخوله</strong>
        <span dir="ltr">{shown.email}</span><span dir="ltr">{shown.password}</span>
        <button type="button" className={p.secondary} onClick={() => copy(`${link}\n${shown.email}\n${shown.password}`, "تم نسخ الرابط والبريد وكلمة المرور")}><Copy size={15} aria-hidden="true" />نسخ بيانات الدخول</button>
      </div>}
      <div className={s.linkRow}><span>رابط بوابة الموردين</span><code dir="ltr">{link}</code>
        <button type="button" className={p.secondary} onClick={() => copy(link, "تم نسخ رابط الدخول")}><Copy size={15} aria-hidden="true" />نسخ الرابط</button></div>
      {message && <p className={message.error ? p.error : p.notice} role={message.error ? "alert" : "status"}>{message.text}</p>}
    </div>
  </AldeemDialog>;
}
