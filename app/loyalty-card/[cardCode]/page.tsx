import { isReadingLanguage, translateCode } from "@/lib/i18n/reading-languages";
import { CouponCardView } from "@/components/coupons/coupon-card-view";
import { readCouponCard } from "@/lib/data/coupons-public";
import { createBarndaksaQrPayload } from "@/lib/loyalty/secure-qr-payload";
import { publicLoyaltyLanguage } from "@/lib/loyalty/public-language";
import { NorwegianLayer } from "@/components/i18n/norwegian-layer";
import { stampMilestoneCopy } from "@/lib/loyalty/stamp-milestone-display";
import { getBrandDisplayLanguage, getBrandLanguage } from "@/lib/data/brand-language";
import { InterfaceLanguageArea, InterfaceLanguageStart } from "@/components/i18n/interface-language";
import { englishLoyaltyCopy } from "@/lib/loyalty/localize-public-copy";
import { notFound, redirect } from "next/navigation";
import { PublicLoyaltyCardView } from "@/components/loyalty/public-loyalty-card-view";
import { getLoyaltyCardViewByCode } from "@/lib/data/loyalty-cards";
import { getPublicLoyaltyBySlug } from "@/lib/data/loyalty";
import { getPublicCafeFeatureCodesBySlug } from "@/lib/data/feature-entitlements";
import { featureCodesAllow } from "@/lib/platform/feature-gates";
import { getBusinessCopy } from "@/lib/platform/business-copy";

type Props = {
  params: Promise<{ cardCode: string }>;
  searchParams?: Promise<{ back?: string; lang?: string | string[]; coupon?: string | string[] }>;
};

export const dynamic = "force-dynamic";

export default async function LoyaltyCardPage({ params, searchParams }: Props) {
  const { cardCode } = await params;
  const query = searchParams ? await searchParams : {};
  // A prepaid coupon card opens here with its secret key (2026-12-06): the QR, coupons left, meals and requests
  if (typeof query.coupon === "string") {
    const coupon = await readCouponCard(query.coupon);
    if (!coupon || coupon.cardCode.toUpperCase() !== decodeURIComponent(cardCode).toUpperCase()) notFound();
    // The card wears the brand's own loyalty colours, and opens in the brand's first language or the one this device chose
    const [design, couponLanguage] = await Promise.all([getLoyaltyCardViewByCode(coupon.cardCode).catch(() => null), getBrandLanguage(coupon.cafeId).catch(() => "ar")]);
    const colors = design ? { background: design.program.cardBackground, foreground: design.program.cardForeground, accent: design.program.cardAccent } : null;
    const chosen = query.lang === "en" || query.lang === "ar" ? query.lang : null;
    return <InterfaceLanguageStart initialChoice={chosen} firstLanguage={couponLanguage === "en" ? "en" : "ar"}>
      <CouponCardView token={query.coupon} card={coupon} brandName={coupon.brand.name} colors={colors}
        qr={createBarndaksaQrPayload("loyalty-card", coupon.cardCode)} logoUrl={`/api/wallet/brand/${encodeURIComponent(coupon.brand.slug)}/logo`} /></InterfaceLanguageStart>;
  }
  const view = await getLoyaltyCardViewByCode(cardCode);

  if (!view) notFound();
  // Static Rast card codes identify cards; they never authorize a public customer-data read.
  const displayLanguage = await getBrandDisplayLanguage(view.card.cafeId);
  const firstLanguage = publicLoyaltyLanguage(undefined, displayLanguage);
  const language = publicLoyaltyLanguage(query.lang, displayLanguage);
  const en = language !== "ar";
  if (view.cafeSlug === "rast") redirect(en ? "/loyalty/rast?lang=en" : "/loyalty/rast");
  // The points balance is shown through the authenticated membership page.
  if (view.program.pointsProgram?.mode === "points") {
    const options = new URLSearchParams();
    if (view.card.branchId) options.set("branch", view.card.branchId);
    if (language !== firstLanguage || language === "tr") options.set("lang", language);
    redirect(`/loyalty/${encodeURIComponent(view.cafeSlug)}${options.size ? "?" + options : ""}`);
  }

  const { card, program, cafeSlug, cafeName, businessCategory } = view;
  const copy = getBusinessCopy(businessCategory);
  const [features, loyaltyRules] = cafeSlug
    ? await Promise.all([
        getPublicCafeFeatureCodesBySlug(cafeSlug).catch(() => []),
        getPublicLoyaltyBySlug(cafeSlug).catch(() => null),
      ])
    : [[], null];
  if (!featureCodesAllow(features, "loyalty")) notFound();

  // A Norwegian brand reads this Arabic card view in Norwegian, its own wording translated too (user's word of 2026-12-06)
  const reading = isReadingLanguage(displayLanguage) ? displayLanguage : null;
  const norwegian = Boolean(reading) && reading !== "tr" && query.lang !== "ar";
  const target = displayLanguage === "tr" && en ? language : norwegian && reading ? translateCode(reading) : null;
  const translate = target ? await englishLoyaltyCopy([program.cardTitle, program.cardSubtitle, program.rewardName, program.terms], target) : (value: string) => value;
  const required = Math.max(1, Number(program.purchasesRequired || 7));
  const lit = Math.min(required, Number(card.stampsInCycle || 0));
  const backHref = query?.back || (cafeSlug ? `/c/${cafeSlug}/account` : "/");
  const cafeHref = cafeSlug ? `/c/${cafeSlug}` : "/";

  const view_ = (
    <PublicLoyaltyCardView
      language={displayLanguage === "tr" ? language : "ar"}
      showLanguageSwitch={displayLanguage === "tr"}
      cardCode={card.cardCode}
      displayNumber={card.displayNumber}
      cafeName={cafeName}
      cafeHref={cafeHref}
      backHref={backHref}
      cardTitle={translate(program.cardTitle)}
      cardSubtitle={translate(program.cardSubtitle)}
      rewardName={translate(program.rewardName)}
      stampMilestone={stampMilestoneCopy(program.stampMilestone, card.issuedStampMilestone, displayLanguage === "tr" ? language : "ar")?.summary}
      terms={translate(program.terms)}
      required={required}
      lit={lit}
      availableRewards={card.availableRewards}
      loyaltyUnitLit={copy.loyaltyUnitLit}
      loyaltyUnitPlural={copy.loyaltyUnitPlural}
      cardDesign={program.cardDesign}
      pointsEnabled={Boolean(loyaltyRules?.settings.enabled)}
    />
  );
  if (displayLanguage === "tr") return <NorwegianLayer language="tr" active={false}>{view_}</NorwegianLayer>;
  return norwegian && reading ? <InterfaceLanguageArea initialChoice={reading} firstLanguage={reading}>{view_}</InterfaceLanguageArea> : view_;
}
