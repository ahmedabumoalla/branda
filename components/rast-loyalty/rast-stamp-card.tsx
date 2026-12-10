import { publicLoyaltyLabel, type PublicLoyaltyLanguage } from "@/lib/loyalty/public-language";
import { loyaltyText } from "@/lib/loyalty/customer-language";
import { StampGlyph } from "./stamp-glyph";
import { stampLogoUrl, type LoyaltyStampStyle } from "@/lib/loyalty/stamp-style";
import { Check, Gift } from "lucide-react";
import type { CSSProperties, ReactNode } from "react";
import type { LoyaltyIdentity } from "@/lib/loyalty/experience-types";
import { RastBrand } from "./rast-brand";
import { RastQrCode } from "./qr-code";
import s from "./rast-loyalty.module.css";
import { SH_ROYAL_SLUG } from "@/lib/loyalty/approved-design";
import royal from "./sh-royal-card.module.css";
import { loyaltyCommunityName, loyaltyTheme } from "./loyalty-theme";
import { brandStampStyle } from "@/lib/loyalty/brand-stamp-artwork";
import { isFawaselStore } from "@/lib/commerce/fawasel-profile";
import { FawaselLoyaltyCard } from "@/components/store/fawasel-loyalty-card";
import { TRIPLE_C_SLUG } from "@/lib/loyalty/triple-c-card";
import { TripleCStampCard } from "@/components/loyalty/triple-c-stamp-card";
import { DHAM_MAX_STAMPS, DHAM_WALLET_COLORS, DHAM_WALLET_VERSION, isDhamWallet } from "@/lib/wallet/dham-design";

type Props = {
  milestone?: { label: string; status: string } | null;
  language?: PublicLoyaltyLanguage;
  identity: LoyaltyIdentity;
  customerName?: string;
  stamps: number;
  required: number;
  rewardName: string;
  cardCode?: string;
  displayNumber?: string;
  stampStyle?: LoyaltyStampStyle;
  preview?: boolean;
  details?: ReactNode;
};

export function RastStampCard({ language = "ar", identity, customerName, stamps, required, rewardName, cardCode, displayNumber, stampStyle, preview = false, details, milestone }: Props) {
  const en = language !== "ar";
  const t = (english: string) => publicLoyaltyLabel(language, english);
  const logoUrl = identity.logoDisplayUrl || identity.logoUrl;
  const stampLogo = logoUrl ? stampLogoUrl(identity.slug, identity.branchId) : null;
  const cardDetails = milestone
    ? <><div className={s.cardReward}><Gift aria-hidden="true" /><div><span>{milestone.status}</span><strong>{milestone.label}</strong></div></div>{details}</>
    : details;
  if (identity.slug === TRIPLE_C_SLUG && !identity.branchId) return <TripleCStampCard language={language === "tr" ? "en" : language} customerName={customerName} stamps={stamps} required={required} rewardName={loyaltyText(rewardName, language)} cardCode={cardCode} displayNumber={displayNumber} preview={preview} details={cardDetails} />;
  if (isFawaselStore(identity.slug)) return <FawaselLoyaltyCard language={language === "tr" ? "en" : language} background={identity.cardBackground} foreground={identity.cardForeground} accent={identity.cardAccent} stampStyle={brandStampStyle(identity.slug, stampStyle)} stampLogo={stampLogo} logoUrl={logoUrl} customerName={customerName} stamps={stamps} required={required} rewardName={rewardName} cardCode={cardCode} displayNumber={displayNumber} preview={preview} details={cardDetails} />;
  const goal = Math.max(1, Math.min(100, Math.trunc(required)));
  const collected = Math.max(0, Math.min(goal, Math.trunc(stamps)));
  const selectedStyle = brandStampStyle(identity.slug, stampStyle);
  const balanced = identity.slug !== "rast" && goal <= 10;
  const columns = Math.ceil(goal / Math.ceil(goal / 5));
  // DHAM's card on the web is its wallet card: the same colours, and the wallet's banner in place of the round stamps.
  const dham = isDhamWallet(identity.slug) && goal <= DHAM_MAX_STAMPS;
  const themed = dham ? { ...identity, cardBackground: DHAM_WALLET_COLORS.background, cardForeground: DHAM_WALLET_COLORS.foreground, cardAccent: DHAM_WALLET_COLORS.accent } : identity;
  const shRoyal = identity.slug === SH_ROYAL_SLUG && !identity.branchId;
  return <section className={shRoyal ? `${s.stampCard} ${royal.card}` : s.stampCard} style={loyaltyTheme(themed)} aria-label={en ? t("Loyalty card") : `${preview ? "معاينة بطاقة" : "بطاقة"} ${loyaltyCommunityName(identity)}`}>
    <div className={shRoyal ? royal.header : s.cardTop}>
      {shRoyal && identity.logoUrl
        // The original logo fills the masthead without the wallet banner padding.
        // eslint-disable-next-line @next/next/no-img-element
        ? <img className={royal.logo} src={identity.logoUrl} alt={identity.name} width={640} height={478} />
        : <RastBrand locale={language} identity={identity} light />}
      <span className={s.cardCaption}>{en ? (preview ? t("Card preview") : t("Loyalty card")) : preview ? "معاينة البطاقة" : identity.slug === "rast" ? "قهوة تجمعنا" : "زيارتك لها مكافأة"}</span></div>
    <div className={s.cardIdentity}><p>{customerName || (en ? t("Your loyalty card") : shRoyal ? "بطاقة الولاء" : `مكانك بين ${loyaltyCommunityName(identity)}`)}</p><span>{en ? t("Every visit brings you closer to your reward") : "كل زيارة تقرّبك من هديتك"}</span></div>
    <div className={s.stampHeading}><span>{en ? t("Visits") : "رصيد الزيارات"}</span><strong dir="ltr"><b>{collected}</b><span> / {goal}</span></strong></div>
    {dham
      // eslint-disable-next-line @next/next/no-img-element
      ? <img className={s.brandBanner} src={`/api/wallet/brand/${encodeURIComponent(identity.slug)}/banner?required=${goal}&earned=${collected}&v=${DHAM_WALLET_VERSION}`} width={1125} height={432} alt={language === "tr" ? `${goal} damgadan ${collected} tanesi toplandı` : en ? `${collected} of ${goal} stamps` : `${collected} من ${goal} أختام`} />
      : <ol className={`${s.stamps} ${goal > 10 ? s.manyStamps : ""} ${balanced ? s.balancedStamps : ""} ${shRoyal && balanced ? royal.visits : ""}`} data-plant-stamps={selectedStyle === "plant" ? true : undefined} style={balanced ? { "--stamp-columns": columns } as CSSProperties : selectedStyle === "plant" && goal <= 5 ? { gridTemplateColumns: `repeat(${goal}, minmax(0, 1fr))` } : undefined} aria-label={language === "tr" ? `${goal} damgadan ${collected} tanesi toplandı` : en ? `${collected} of ${goal} stamps` : `${collected} من ${goal} أختام مكتملة`}>
      {Array.from({ length: goal }, (_, index) => <li key={index} className={index < collected ? `${s.collected} ${shRoyal ? royal.earned : ""}` : ""} aria-label={language === "tr" ? `${index + 1}. damga, ${index < collected ? "toplandı" : "boş"}` : en ? `Stamp ${index + 1}, ${index < collected ? "collected" : "empty"}` : `الختم ${index + 1}${index < collected ? " مكتمل" : " لم يكتمل"}`}>
        <StampGlyph style={selectedStyle} logoUrl={logoUrl} stampLogo={stampLogo} />
        {index < collected && <Check className={s.stampCheck} aria-hidden="true" />}
      </li>)}
    </ol>}
    <div className={s.cardReward}><Gift aria-hidden="true" /><div><span>{en ? t("Reward for a full card") : "عند اكتمال الأختام"}</span><strong>{loyaltyText(rewardName, language)}</strong></div></div>
    {cardDetails}
    {cardCode ? <div className={s.memberQr}><RastQrCode value={cardCode} label={en ? t("Show this code to collect stamps") : "رمز بطاقتك لجمع الأختام عند الموظف"} /><div><strong>{en ? t("Collect your stamp") : "ختمك يبدأ من هنا"}</strong><p>{en ? t("Show this code to the cashier") : "اعرض الرمز للموظف عند زيارتك"}</p><span dir="ltr">{displayNumber || cardCode}</span></div></div> : null}
    <div className={s.cardFoot}><span>{identity.slug === "rast" ? "KAWAKIB COFFEE" : loyaltyText(identity.name, language)}</span><span>{en ? t("Every visit counts") : "لحظاتك لها مكافأة"}</span></div>
  </section>;
}
