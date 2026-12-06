import "server-only";
import { readCouponCard } from "@/lib/data/coupons-public";
import { loadWalletMemberByCode } from "@/lib/data/loyalty-experience";

/**
 * The wallet routes accept the coupon card's secret key as the customer's key to that one card, as the card's own
 * page does, so a customer without a membership session can still save the pass. Kept out of coupons-public: the
 * wallet code brings the image library, and the card page must not carry it (deployment size, 2026-12-06)
 */
export async function couponWalletMember(cardCode: string, token: string | null) {
  if (!token) return null;
  const card = await readCouponCard(token);
  if (!card || card.cardCode.toUpperCase() !== cardCode.trim().toUpperCase()) return null;
  return loadWalletMemberByCode(card.cardCode);
}
