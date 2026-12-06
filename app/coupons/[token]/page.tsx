import { notFound } from "next/navigation";
import { CouponCardView } from "@/components/coupons/coupon-card-view";
import { readCouponCard } from "@/lib/data/coupons";
import { createBarndaksaQrPayload } from "@/lib/loyalty/secure-qr-payload";

export const dynamic = "force-dynamic";

type Props = { params: Promise<{ token: string }> };

export async function generateMetadata() {
  return { title: "بطاقة الكوبونات", robots: { index: false, follow: false }, referrer: "no-referrer" as const };
}

/** The customer's coupon card, opened by the secret link the brand sent on WhatsApp (2026-12-06) */
export default async function CouponCardPage({ params }: Props) {
  const { token } = await params;
  const card = await readCouponCard(token);
  if (!card) notFound();
  return <CouponCardView token={token} card={card} brandName={card.brand.name}
    qr={createBarndaksaQrPayload("loyalty-card", card.cardCode)}
    logoUrl={`/api/wallet/brand/${encodeURIComponent(card.brand.slug)}/logo`} />;
}
