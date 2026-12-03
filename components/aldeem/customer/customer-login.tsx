"use client";

import Image from "next/image";
import { useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { ArrowUpLeft, Gift, MessageCircle, Receipt, Smartphone } from "lucide-react";
import { requestAldeemCustomerCodeAction, verifyAldeemCustomerCodeAction } from "@/app/actions/aldeem-customer-portal";
import s from "@/components/aldeem/people/employee-login.module.css";

/** Aldeem customers sign in with their mobile and a WhatsApp code; an unknown number gets the same answer and no code */
export function AldeemCustomerLogin() {
  const router = useRouter();
  const lock = useRef(false);
  const [phone, setPhone] = useState("");
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (lock.current) return;
    const form = new FormData(event.currentTarget);
    lock.current = true; setBusy(true); setError(""); setNotice("");
    try {
      if (!sent) {
        const value = String(form.get("phone") ?? "");
        const result = await requestAldeemCustomerCodeAction(value);
        if (!result.ok) { setError(result.message); return; }
        setPhone(value); setSent(true); setNotice(result.message);
      } else {
        const result = await verifyAldeemCustomerCodeAction(phone, String(form.get("code") ?? ""));
        if (!result.ok) { setError(result.message); return; }
        router.replace(result.redirectTo); router.refresh();
      }
    } catch { setError("تعذر الاتصال حاول مجددًا"); }
    finally { lock.current = false; setBusy(false); }
  }

  return <main className={s.page} dir="rtl">
    <section className={s.story}>
      <div className={s.logo}><Image src="/aldeem/logo.webp" alt="" width={389} height={73} priority /></div>
      <span className={s.kicker}>صفحة عملاء الديم</span>
      <h1>نقاطك وفواتيرك<br /><em>في مكان واحد</em></h1>
      <p>تابع رصيد نقاطك وقيمتها، وأين اكتسبتها وأين استبدلتها، وكل فواتيرك من فروع الديم بتفاصيلها وضريبتها</p>
      <ul>
        <li><Gift size={18} />رصيد النقاط وقيمته وموعد انتهائه</li>
        <li><Receipt size={18} />فواتيرك الضريبية من كل الفروع</li>
        <li><MessageCircle size={18} />دخول برمز يصلك على واتساب</li>
      </ul>
    </section>
    <section className={s.panel} aria-labelledby="customer-login-title">
      <div className={s.mark}><Smartphone aria-hidden="true" /></div>
      <p className={s.eyebrow}>دخول العملاء</p>
      <h2 id="customer-login-title">{sent ? "أدخل الرمز" : "ادخل برقم جوالك"}</h2>
      <p className={s.hint}>{sent ? `أدخل الرمز المكون من ستة أرقام المرسل إلى واتساب ${phone}` : "رقم الجوال الذي تستخدمه عند الشراء من الديم"}</p>
      <form onSubmit={submit} aria-busy={busy}>
        {!sent ? <label>رقم الجوال<input name="phone" type="tel" inputMode="tel" autoComplete="tel" required maxLength={30} dir="ltr" placeholder="05xxxxxxxx" disabled={busy} /></label>
          : <label>رمز الدخول<input name="code" inputMode="numeric" autoComplete="one-time-code" required minLength={6} maxLength={6} dir="ltr" placeholder="••••••" disabled={busy} autoFocus /></label>}
        {notice && <p className={s.notice} role="status">{notice}</p>}
        {error && <p className={s.error} role="alert">{error}</p>}
        <button className={s.submit} disabled={busy} type="submit">{busy ? "جار التحقق" : sent ? "الدخول إلى صفحتي" : "أرسل رمز واتساب"}<ArrowUpLeft aria-hidden="true" /></button>
        {sent && <button type="button" className={s.link} disabled={busy} onClick={() => { setSent(false); setNotice(""); setError(""); }}>تغيير الرقم أو طلب رمز جديد</button>}
      </form>
      <p className={s.foot}>لا يصلك الرمز؟ تأكد أنه الرقم المسجل عند الشراء من الديم</p>
    </section>
  </main>;
}
