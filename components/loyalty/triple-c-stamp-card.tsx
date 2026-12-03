import type { ReactNode } from "react";
import type { LoyaltyLanguage } from "@/lib/loyalty/customer-language";
import { RastQrCode } from "@/components/rast-loyalty/qr-code";
import { TRIPLE_C_CARD_SCENE, TRIPLE_C_LOGO, tripleCStampStrip } from "@/lib/loyalty/triple-c-card";
import s from "./triple-c-stamp-card.module.css";

type Props = {
  language?: LoyaltyLanguage;
  customerName?: string;
  stamps: number;
  required: number;
  rewardName: string;
  cardCode?: string;
  displayNumber?: string;
  preview?: boolean;
  details?: ReactNode;
};

export function TripleCStampCard({ language = "ar", customerName, stamps, required, rewardName, cardCode, displayNumber, preview, details }: Props) {
  const en = language === "en";
  const goal = Math.max(1, Math.min(100, Math.trunc(required) || 1));
  const collected = Math.max(0, Math.min(goal, Math.trunc(stamps) || 0));
  const stampImage = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(tripleCStampStrip(goal, collected))}`;
  return <article className={s.card} dir={en ? "ltr" : "rtl"} aria-label={en ? "Triple C loyalty card" : preview ? "معاينة بطاقة ولاء تريبل سي" : "بطاقة ولاء تريبل سي"}>
    <header className={s.header}>
      <div className={s.wordmark} dir="ltr">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img className={s.logo} src={TRIPLE_C_LOGO} width="70" height="46" alt="" />
        <b>TRIPLE C</b>
      </div>
      <span>{en ? (preview ? "Loyalty card preview" : "Loyalty card") : preview ? "معاينة بطاقة الولاء" : "بطاقة الولاء"}</span>
    </header>
    {customerName && <h2 className={s.customer}>{customerName}</h2>}
    <div className={s.scene} style={{ backgroundImage: `url("${TRIPLE_C_CARD_SCENE}")` }}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={stampImage} alt={en ? `${collected} of ${goal} stamps collected` : `${collected} من ${goal} أختام مكتملة`} width="375" height="144" />
    </div>
    <div className={s.balance}>
      <div><span>{en ? "Stamps" : "رصيد الأختام"}</span><strong dir="ltr">{collected} / {goal}</strong></div>
      <div><span>{en ? "Card reward" : "مكافأة البطاقة"}</span><strong>{en && rewardName === "منتج مجاني" ? "Free product" : rewardName}</strong></div>
    </div>
    {details}
    {cardCode && <div className={s.member}>
      <RastQrCode value={cardCode} label={en ? "Show this code to collect stamps" : "رمز بطاقتك لجمع الأختام عند الكاشير"} />
      <div><strong>{en ? "Collect your stamp" : "اجمع ختمك"}</strong><p>{en ? "Show this code to the cashier" : "اعرض هذا الرمز عند الكاشير"}</p><bdi>{displayNumber || cardCode}</bdi></div>
    </div>}
  </article>;
}
