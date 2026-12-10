"use client";

import Image from "next/image";
import { useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { ArrowUpLeft, KeyRound, Mail, MessageCircle, ShieldCheck, Smartphone } from "lucide-react";
import { requestAldeemEmployeeCodeAction, signInAldeemEmployeeWithPasswordAction, verifyAldeemEmployeeCodeAction } from "@/app/actions/aldeem-people";
import s from "./employee-login.module.css";

/** Sign-in for Aldeem employees: their mobile and a WhatsApp code, or the email and password the owner gave them */
export function AldeemEmployeeLogin() {
  const router = useRouter();
  const lock = useRef(false);
  const [method, setMethod] = useState<"phone" | "email">("phone");
  const [phone, setPhone] = useState("");
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (lock.current) return;
    const form = new FormData(event.currentTarget);
    // Checked here so every message reads in Arabic whatever the browser language
    const field = (name: string) => String(form.get(name) ?? "").trim();
    const problem = method === "email"
      ? !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(field("email")) ? "اكتب البريد الإلكتروني الصحيح" : !field("password") ? "اكتب كلمة المرور" : ""
      : !sent ? (field("phone").replace(/[^0-9٠-٩۰-۹]/g, "").length < 9 ? "اكتب رقم الجوال المسجل في ملفك" : "")
      : !/^[0-9٠-٩۰-۹]{6}$/.test(field("code")) ? "الرمز ستة أرقام" : "";
    if (problem) { setError(problem); setNotice(""); return; }
    lock.current = true; setBusy(true); setError(""); setNotice("");
    try {
      if (method === "email") {
        const result = await signInAldeemEmployeeWithPasswordAction(String(form.get("email") ?? ""), String(form.get("password") ?? ""));
        if (!result.ok) { setError(result.message); return; }
        router.replace(result.redirectTo); router.refresh();
      } else if (!sent) {
        const value = String(form.get("phone") ?? "");
        const result = await requestAldeemEmployeeCodeAction(value);
        if (!result.ok) { setError(result.message); return; }
        setPhone(value); setSent(true); setNotice(result.message);
      } else {
        const result = await verifyAldeemEmployeeCodeAction(phone, String(form.get("code") ?? ""));
        if (!result.ok) { setError(result.message); return; }
        router.replace(result.redirectTo); router.refresh();
      }
    } catch { setError("تعذر الاتصال حاول مجددًا"); }
    finally { lock.current = false; setBusy(false); }
  }

  return <main className={s.page} dir="rtl">
    <section className={s.story}>
      <div className={s.logo}><Image src="/aldeem/logo.webp" alt="" width={389} height={73} priority /></div>
      <span className={s.kicker}>مساحة فريق الديم</span>
      <h1>صفحتك في الديم<br /><em>بكل ما يخص عملك</em></h1>
      <p>تدخل برمز يصلك على واتساب أو بالبريد وكلمة المرور من مدير الحساب، وتظهر لك الصفحات التي حددها لك، وطلباتك تصل لمديرك المباشر للاعتماد</p>
      <ul>
        <li><ShieldCheck size={18} />رمز جديد لكل دخول أو كلمة مرور خاصة بك</li>
        <li><MessageCircle size={18} />الرمز يصل على رقم جوالك المسجل في ملفك</li>
      </ul>
    </section>
    <section className={s.panel} aria-labelledby="employee-login-title">
      <div className={s.mark}>{method === "email" ? <Mail aria-hidden="true" /> : <Smartphone aria-hidden="true" />}</div>
      <p className={s.eyebrow}>دخول الموظفين</p>
      <div className={s.methods} role="group" aria-label="طريقة الدخول">
        <button type="button" aria-pressed={method === "phone"} disabled={busy} onClick={() => { setMethod("phone"); setError(""); }}><Smartphone size={16} aria-hidden="true" />رقم الجوال</button>
        <button type="button" aria-pressed={method === "email"} disabled={busy} onClick={() => { setMethod("email"); setError(""); setSent(false); }}><KeyRound size={16} aria-hidden="true" />البريد وكلمة المرور</button>
      </div>
      <h2 id="employee-login-title">{method === "email" ? "ادخل بالبريد وكلمة المرور" : sent ? "أدخل الرمز" : "سجّل دخولك برقم جوالك"}</h2>
      <p className={s.hint}>{method === "email" ? "البريد وكلمة المرور التي حددها لك مدير الحساب" : sent ? `أرسلنا رمزًا من ستة أرقام إلى واتساب ${phone}` : "استخدم رقم الجوال المسجل في ملفك لدى الديم"}</p>
      <form method="post" onSubmit={submit} aria-busy={busy} noValidate>
        {method === "email" ? <>
          <label>البريد الإلكتروني<input name="email" type="email" autoComplete="username" required maxLength={160} dir="ltr" placeholder="name@example.com" disabled={busy} /></label>
          <label>كلمة المرور<input name="password" type="password" autoComplete="current-password" required maxLength={72} dir="ltr" disabled={busy} /></label>
        </> : !sent ? <label>رقم الجوال<input name="phone" type="tel" inputMode="tel" autoComplete="tel" required maxLength={30} dir="ltr" placeholder="05xxxxxxxx" disabled={busy} /></label>
          : <label>رمز الدخول<input name="code" inputMode="numeric" autoComplete="one-time-code" required minLength={6} maxLength={6} dir="ltr" placeholder="••••••" disabled={busy} autoFocus /></label>}
        {notice && <p className={s.notice} role="status">{notice}</p>}
        {error && <p className={s.error} role="alert">{error}</p>}
        <button className={s.submit} disabled={busy} type="submit">{busy ? "جار التحقق" : method === "email" || sent ? "الدخول إلى صفحتي" : "أرسل رمز واتساب"}<ArrowUpLeft aria-hidden="true" /></button>
        {method === "phone" && sent && <button type="button" className={s.link} disabled={busy} onClick={() => { setSent(false); setNotice(""); setError(""); }}>تغيير الرقم أو طلب رمز جديد</button>}
      </form>
      <p className={s.foot}>{method === "email" ? "نسيت كلمة المرور؟ يحدد لك مدير الحساب كلمة جديدة" : "لا يصلك الرمز؟ تأكد من تفعيل دخولك لدى مدير الحساب"}</p>
    </section>
  </main>;
}
