"use client";

import Image from "next/image";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { InterfaceLanguageToggle, useInterfaceLanguage } from "@/components/i18n/interface-language";
import { providerShort, type LegalDocument } from "@/lib/marketing/legal-content";
import s from "./legal-page.module.css";

/** The public terms, privacy and refund pages. They carry both languages themselves, so the page reader is not used here. */
export function LegalPage({ document, others }: { document: LegalDocument; others: readonly { href: string; title: readonly [string, string] }[] }) {
  const english = useInterfaceLanguage() === "en";
  const t = (text: readonly [string, string]) => text[english ? 1 : 0];
  return <div className={s.page} dir={english ? "ltr" : "rtl"} lang={english ? "en" : "ar"}>
    <header className={s.header}><div className={s.bar}>
      <Link href="/" aria-label={t(["برندة الرئيسية", "Branda home"])}><Image src="/brand/barndaksa-logo-brown.png" alt="برندة" width={104} height={44} priority unoptimized /></Link>
      <div className={s.actions}><InterfaceLanguageToggle responsive /><Link href="/" className={s.back}><ArrowRight size={16} aria-hidden="true" />{t(["الصفحة الرئيسية", "Home page"])}</Link></div>
    </div></header>

    <main className={s.main}>
      <section className={s.intro}>
        <span className={s.eyebrow}>{t(["برندة", "BRANDA"])}</span>
        <h1>{t(document.title)}</h1>
        <p>{t(document.intro)}</p>
        <small>{t(["آخر تحديث", "Last updated"])} <bdi>{t(document.updated)}</bdi></small>
      </section>

      <div className={s.layout}>
        <nav className={s.contents} aria-label={t(["محتويات الصفحة", "On this page"])}>
          <b>{t(["محتويات الصفحة", "On this page"])}</b>
          <ol>{document.sections.map(section => <li key={section.id}><a href={`#${section.id}`}>{t(section.title)}</a></li>)}</ol>
          {others.map(other => <Link key={other.href} href={other.href} className={s.other}>{t(other.title)}</Link>)}
        </nav>
        <div className={s.sections}>{document.sections.map(section => <section key={section.id} id={section.id}>
          <h2>{t(section.title)}</h2>
          <ul>{section.items.map(item => <li key={item[1]}>{t(item)}</li>)}</ul>
        </section>)}</div>
      </div>
    </main>

    <footer className={s.footer}>
      <span>© 2026 {t(["برندة", "Branda"])} · <bdi>{t(providerShort)}</bdi></span>
      <nav aria-label={t(["روابط قانونية", "Legal links"])}><Link href="/terms">{t(["الشروط والأحكام", "Terms and conditions"])}</Link><Link href="/privacy">{t(["سياسة الخصوصية", "Privacy policy"])}</Link><Link href="/refund">{t(["سياسة الاسترجاع والإلغاء", "Refund and cancellation policy"])}</Link><Link href="/#contact">{t(["تواصل معنا", "Contact"])}</Link></nav>
    </footer>
  </div>;
}
