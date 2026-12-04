"use client";

import Image from "next/image";
import { useState } from "react";
import { Coffee, Gift, QrCode, ReceiptText, ShoppingBag, Stamp } from "lucide-react";
import s from "./home-stamp-card.module.css";

type Translate = (ar: string, en: string) => string;
const TOTAL = 8;

/**
 * The hero's centrepiece: a loyalty card a visitor can stamp. It is an illustration of the product, not a live
 * account, and says so. The first stamps land one after another on load; after the first press each stamp lands at once.
 */
export function HomeStampCard({ t }: { t: Translate }) {
  const [stamps, setStamps] = useState(5);
  const [touched, setTouched] = useState(false);
  const full = stamps >= TOTAL;
  const press = () => { setTouched(true); setStamps(value => (value >= TOTAL ? 0 : value + 1)); };
  const trail = [
    [ShoppingBag, t("طلب من المنيو", "An order from the menu")],
    [ReceiptText, t("فاتورة من الكاشير", "An invoice at the counter")],
    [Stamp, t("ختم في البطاقة", "A stamp on the card")],
  ] as const;

  return <div className={s.stage}>
    <ol className={s.trail} aria-hidden="true">{trail.map(([Mark, label], index) => <li key={index}><span><Mark size={17} strokeWidth={1.7} /></span>{label}</li>)}</ol>

    <article className={s.card} data-full={full} data-intro={!touched} aria-label={t("عرض توضيحي لبطاقة ولاء", "An illustration of a loyalty card")}>
      <header className={s.cardHead}>
        <Image src="/marketing/home/branda-logo-dark.webp" alt="" width={86} height={36} unoptimized />
        <span>{t("بطاقة الولاء", "Loyalty card")}</span>
      </header>
      <div className={s.balance}>
        <span>{full ? t("مكافأتك جاهزة", "Your reward is ready") : t("رصيد الزيارات", "Visits")}</span>
        <strong dir="ltr"><bdi>{stamps}</bdi><small> / {TOTAL}</small></strong>
      </div>
      <ol className={s.grid} aria-hidden="true">{Array.from({ length: TOTAL }, (_, index) => {
        const Mark = index === TOTAL - 1 ? Gift : Coffee;
        return <li key={index} data-on={index < stamps} data-reward={index === TOTAL - 1} style={{ "--i": index } as React.CSSProperties}><Mark size={22} strokeWidth={1.6} /></li>;
      })}</ol>
      <footer className={s.cardFoot}>
        <QrCode size={34} strokeWidth={1.3} aria-hidden="true" />
        <p>{t("يمسحها عميلك ويضيفها لمحفظة جواله", "Your customer scans it and adds it to their phone wallet")}</p>
      </footer>
    </article>

    <div className={s.controls}>
      <button type="button" className={s.press} onClick={press}><Stamp size={18} strokeWidth={1.8} aria-hidden="true" />{full ? t("ابدأ بطاقة جديدة", "Start a new card") : t("جرّب وسجّل ختم", "Try it: add a stamp")}</button>
      <small>{t("عرض توضيحي", "Illustration")}</small>
    </div>
    <p className={s.live} role="status">{full ? t("اكتملت البطاقة والمكافأة جاهزة", "The card is full and the reward is ready") : t(`${stamps} من ${TOTAL} أختام`, `${stamps} of ${TOTAL} stamps`)}</p>
  </div>;
}
