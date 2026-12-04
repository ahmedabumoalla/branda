"use client";

import Image from "next/image";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { InterfaceLanguageToggle, useInterfaceLanguage } from "@/components/i18n/interface-language";
import s from "./guides-page.module.css";

type Pair = readonly [string, string];

/** The three short tutorials, in the order an owner needs them. The same files the dashboard's own guide plays. */
const guides: { id: string; src: string; title: Pair; text: Pair }[] = [
  { id: "setup", src: "/guides/owner-loyalty-setup-20261118.mp4",
    title: ["تجهيز حسابك وبطاقة الولاء", "Setting up your account and loyalty card"],
    text: ["كيف تضبط المكافأة وعدد الأختام وتجهز بطاقتك من لوحة التحكم", "How to set the reward and the stamps and prepare your card from the dashboard"] },
  { id: "cashier", src: "/guides/cashier-loyalty-20261118.mp4",
    title: ["كيف يسجل الموظف الختم", "How the cashier adds a stamp"],
    text: ["أضف الموظف من إدارة الموظفين ثم يفتح رابط دخول الموظفين ويسجل الأختام ويصرف المكافآت", "Add your employee under cashier management, then they open the cashier link, add stamps and redeem rewards"] },
  { id: "customer", src: "/guides/customer-loyalty-card-20261119.mp4",
    title: ["كيف يحمل العميل بطاقته", "How a customer gets the card"],
    text: ["يمسح العميل باركود الولاء ويسجل برقم جواله ويضيف البطاقة إلى محفظة جواله", "The customer scans your loyalty code, signs up with a mobile number and adds the card to the phone wallet"] },
];

/**
 * One public page for the three tutorials. User's word of 2026-12-01: an owner whose account is activated gets
 * one message with this link, in place of three video messages. It carries both languages itself.
 */
export function GuidesPage() {
  const english = useInterfaceLanguage() === "en";
  const t = (text: Pair) => text[english ? 1 : 0];
  return <div className={s.page} dir={english ? "ltr" : "rtl"} lang={english ? "en" : "ar"}>
    <header className={s.header}><div className={s.bar}>
      <Link href="/" aria-label={t(["برندة الرئيسية", "Branda home"])}><Image src="/brand/barndaksa-logo-brown.png" alt="برندة" width={104} height={44} priority unoptimized /></Link>
      <div className={s.actions}><InterfaceLanguageToggle responsive /><Link href="/login" className={s.enter}>{t(["دخول الحساب", "Sign in"])}<ArrowRight size={16} aria-hidden="true" /></Link></div>
    </div></header>

    <main className={s.main}>
      <section className={s.intro}>
        <span className={s.eyebrow}>{t(["برندة", "BRANDA"])}</span>
        <h1>{t(["ابدأ حسابك في ثلاثة مقاطع", "Start your account in three short videos"])}</h1>
        <p>{t(["كل مقطع دقيقة تقريبًا: تجهيز الحساب ثم عمل الموظف ثم تجربة العميل", "Each video is about a minute: your account, then the cashier, then your customer"])}</p>
      </section>

      <ol className={s.list}>{guides.map((guide, index) => <li key={guide.id} className={s.card}>
        <div className={s.frame}>
          {/* Only the start of the file is read before play, enough to show the first picture instead of a black box */}
          <video controls preload="metadata" playsInline aria-label={t(guide.title)}><source src={`${guide.src}#t=0.5`} type="video/mp4" /></video>
        </div>
        <div className={s.copy}>
          <span className={s.step}>{english ? `${index + 1} of 3` : `${index + 1} من 3`}</span>
          <h2>{t(guide.title)}</h2>
          <p>{t(guide.text)}</p>
        </div>
      </li>)}</ol>

      <section className={s.next}>
        <div>
          <h2>{t(["جاهز تبدأ", "Ready to start"])}</h2>
          <p>{t(["ادخل حسابك برقم جوالك، وإذا احتجت مساعدة في أي خطوة رد على رسالتنا في واتساب", "Sign in with your mobile number, and reply to our WhatsApp message if you need help with any step"])}</p>
        </div>
        <Link href="/login" className={s.enter}>{t(["دخول الحساب", "Sign in"])}<ArrowRight size={16} aria-hidden="true" /></Link>
      </section>
    </main>

    <footer className={s.footer}>
      <span>© 2026 {t(["برندة", "Branda"])}</span>
      <nav aria-label={t(["روابط", "Links"])}><Link href="/">{t(["الصفحة الرئيسية", "Home page"])}</Link><Link href="/terms">{t(["الشروط والأحكام", "Terms and conditions"])}</Link><Link href="/privacy">{t(["سياسة الخصوصية", "Privacy policy"])}</Link></nav>
    </footer>
  </div>;
}
