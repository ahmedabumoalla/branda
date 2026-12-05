"use client";

import Image from "next/image";
import { useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { ArrowUpLeft, HandCoins, MessageCircle, Smartphone, Truck } from "lucide-react";
import { requestAldeemFamilyCodeAction, verifyAldeemFamilyCodeAction } from "@/app/actions/aldeem-families";
import s from "@/components/aldeem/people/employee-login.module.css";

/** Productive families sign in with their registered mobile and a WhatsApp code; an unknown number gets the same answer */
export function AldeemFamilyLogin() {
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
    // Checked here so every message reads in Arabic whatever the browser language
    const field = (name: string) => String(form.get(name) ?? "").trim();
    const problem = !sent ? (field("phone").replace(/[^0-9٠-٩۰-۹]/g, "").length < 9 ? "اكتبي رقم جوال الأسرة المسجل" : "")
      : !/^[0-9٠-٩۰-۹]{6}$/.test(field("code")) ? "الرمز ستة أرقام" : "";
    if (problem) { setError(problem); setNotice(""); return; }
    lock.current = true; setBusy(true); setError(""); setNotice("");
    try {
      if (!sent) {
        const value = String(form.get("phone") ?? "");
        const result = await requestAldeemFamilyCodeAction(value);
        if (!result.ok) { setError(result.message); return; }
        setPhone(value); setSent(true); setNotice(result.message);
      } else {
        const result = await verifyAldeemFamilyCodeAction(phone, String(form.get("code") ?? ""));
        if (!result.ok) { setError(result.message); return; }
        router.replace(result.redirectTo); router.refresh();
      }
    } catch { setError("تعذر الاتصال حاول مجددًا"); }
    finally { lock.current = false; setBusy(false); }
  }

  return <main className={s.page} dir="rtl">
    <section className={s.story}>
      <div className={s.logo}><Image src="/aldeem/logo.webp" alt="" width={389} height={73} priority /></div>
      <span className={s.kicker}>صفحة الأسر المنتجة</span>
      <h1>منتجاتك في فروع الديم<br /><em>بكل وضوح</em></h1>
      <p>تابعي ما استلمته الفروع منك وما بيع منه في كل فرع ومرتجعاتك وتسوياتك وكشف حسابك بالتفصيل</p>
      <ul>
        <li><Truck size={18} />توريدك لكل فرع بالتاريخ والكمية</li>
        <li><HandCoins size={18} />المستحق لك والمسدد وكشف الحساب</li>
        <li><MessageCircle size={18} />دخول برمز يصلك على واتساب</li>
      </ul>
    </section>
    <section className={s.panel} aria-labelledby="family-login-title">
      <div className={s.mark}><Smartphone aria-hidden="true" /></div>
      <p className={s.eyebrow}>دخول الأسر المنتجة</p>
      <h2 id="family-login-title">{sent ? "أدخلي الرمز" : "ادخلي برقم جوال الأسرة"}</h2>
      <p className={s.hint}>{sent ? `أدخلي الرمز المكون من ستة أرقام المرسل إلى واتساب ${phone}` : "رقم الجوال المسجل للأسرة لدى الديم"}</p>
      <form onSubmit={submit} aria-busy={busy} noValidate>
        {!sent ? <label>رقم الجوال<input name="phone" type="tel" inputMode="tel" autoComplete="tel" required maxLength={30} dir="ltr" placeholder="05xxxxxxxx" disabled={busy} /></label>
          : <label>رمز الدخول<input name="code" inputMode="numeric" autoComplete="one-time-code" required minLength={6} maxLength={6} dir="ltr" placeholder="••••••" disabled={busy} autoFocus /></label>}
        {notice && <p className={s.notice} role="status">{notice}</p>}
        {error && <p className={s.error} role="alert">{error}</p>}
        <button className={s.submit} disabled={busy} type="submit">{busy ? "جار التحقق" : sent ? "الدخول إلى صفحتي" : "أرسل رمز واتساب"}<ArrowUpLeft aria-hidden="true" /></button>
        {sent && <button type="button" className={s.link} disabled={busy} onClick={() => { setSent(false); setNotice(""); setError(""); }}>تغيير الرقم أو طلب رمز جديد</button>}
      </form>
      <p className={s.foot}>لا يصلك الرمز؟ تأكدي أنه الرقم المسجل للأسرة لدى الديم</p>
    </section>
  </main>;
}
