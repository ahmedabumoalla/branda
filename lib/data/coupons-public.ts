import "server-only";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/admin";
import { couponsEnabled } from "@/lib/coupons/config";
import type { CouponCard } from "@/lib/coupons/types";

/**
 * The customer's side of prepaid coupons (2026-12-06), kept apart from the owner and staff code so the public card page
 * and the wallet routes carry nothing else: the deployment sits near its size limit.
 */
const ARABIC = /[؀-ۿ]/;
function reason(error: { message?: string } | null | undefined, fallback: string) {
  const message = error?.message ?? "";
  return ARABIC.test(message) ? message.replace(/^.*?:\s*/, "").trim() : fallback;
}

export async function requestCouponMeal(token: string, subscriptionId: string, productId: string) {
  if (!/^[a-f0-9]{48}$/.test(token)) throw new Error("الرابط غير صالح");
  const { error } = await createAdminClient().rpc("coupon_public_request", {
    p_token: token, p_subscription: z.string().uuid().parse(subscriptionId), p_product: z.string().uuid().parse(productId), p_request_key: randomUUID(),
  });
  if (error) throw new Error(reason(error, "تعذر إرسال الطلب حاول مجددًا"));
}

/** The card's own page, reached by its secret link */
export async function readCouponCard(token: string): Promise<(CouponCard & { brand: { name: string; slug: string } }) | null> {
  if (!/^[a-f0-9]{48}$/.test(token)) return null;
  const db = createAdminClient();
  const { data, error } = await db.rpc("coupon_public_card", { p_token: token });
  if (error || !data) return null;
  const card = data as CouponCard;
  const { data: cafe } = await db.from("cafes").select("name,slug").eq("id", card.cafeId).is("deleted_at", null).maybeSingle();
  if (!cafe || !couponsEnabled(card.cafeId)) return null;
  return { ...card, brand: { name: String(cafe.name ?? ""), slug: String(cafe.slug ?? "") } };
}

/**
 * The wallet routes accept the coupon card's secret key as the customer's key to that one card, as the card's own
 * page does, so a customer without a membership session can still save the pass
 */
export async function couponWalletMember(cardCode: string, token: string | null) {
  if (!token) return null;
  const card = await readCouponCard(token);
  if (!card || card.cardCode.toUpperCase() !== cardCode.trim().toUpperCase()) return null;
  const { loadWalletMemberByCode } = await import("@/lib/data/loyalty-experience");
  return loadWalletMemberByCode(card.cardCode);
}
