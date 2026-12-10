"use client";

import Image from "next/image";
import { useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { ArrowUpLeft, FileText, ScrollText, Truck } from "lucide-react";
import { signInAldeemSupplierAction } from "@/app/actions/aldeem-supplier-portal";
import s from "@/components/aldeem/people/employee-login.module.css";

/** Suppliers sign in with the email and password Aldeem's purchasing team gave them; nothing is sent to them */
export function AldeemSupplierLogin() {
  const router = useRouter();
  const lock = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (lock.current) return;
    const form = new FormData(event.currentTarget);
    const email = String(form.get("email") ?? "").trim(), password = String(form.get("password") ?? "");
    // Checked here so every message reads in Arabic whatever the browser language
    const problem = !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? "اكتب البريد الإلكتروني الصحيح" : !password ? "اكتب كلمة المرور" : "";
    if (problem) { setError(problem); return; }
    lock.current = true; setBusy(true); setError("");
    try {
      const result = await signInAldeemSupplierAction(email, password);
      if (!result.ok) { setError(result.message); return; }
      router.replace(result.redirectTo); router.refresh();
    } catch { setError("تعذر الاتصال حاول مجددًا"); }
    finally { lock.current = false; setBusy(false); }
  }

  return <main className={s.page} dir="rtl">
    <section className={s.story}>
      <div className={s.logo}><Image src="/aldeem/logo.webp" alt="" width={389} height={73} priority /></div>
      <span className={s.kicker}>بوابة موردي الديم</span>
      <h1>حسابك مع الديم<br /><em>واضح في صفحة واحدة</em></h1>
      <p>تتابع أوامر الشراء الصادرة لك وفواتيرك ومرتجعاتها والدفعات المسددة ورصيدك وكشف حسابك والخصومات المتفق عليها</p>
      <ul>
        <li><FileText size={18} />أوامر الشراء والفواتير بتفاصيل أصنافها</li>
        <li><ScrollText size={18} />كشف حساب ورصيد محدث من دفاتر الديم</li>
      </ul>
    </section>
    <section className={s.panel} aria-labelledby="supplier-login-title">
      <div className={s.mark}><Truck aria-hidden="true" /></div>
      <p className={s.eyebrow}>دخول الموردين</p>
      <h2 id="supplier-login-title">ادخل بالبريد وكلمة المرور</h2>
      <p className={s.hint}>البريد وكلمة المرور التي سلّمها لك فريق المشتريات في الديم</p>
      {/* method post: a press before the page finishes loading submits natively, and a GET would put the password in the address */}
      <form method="post" onSubmit={submit} aria-busy={busy} noValidate>
        <label>البريد الإلكتروني<input name="email" type="email" autoComplete="username" required maxLength={160} dir="ltr" placeholder="name@example.com" disabled={busy} /></label>
        <label>كلمة المرور<input name="password" type="password" autoComplete="current-password" required maxLength={72} dir="ltr" disabled={busy} /></label>
        {error && <p className={s.error} role="alert">{error}</p>}
        <button className={s.submit} disabled={busy} type="submit">{busy ? "جار التحقق" : "الدخول إلى صفحتي"}<ArrowUpLeft aria-hidden="true" /></button>
      </form>
      <p className={s.foot}>نسيت كلمة المرور؟ يحدد لك فريق المشتريات كلمة جديدة</p>
    </section>
  </main>;
}
