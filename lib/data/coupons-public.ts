import "server-only";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/admin";
import { couponsOpenFor } from "@/lib/coupons/access";
import type { CouponCard } from "@/lib/coupons/types";
import { couponProductImages } from "@/lib/data/coupon-images";
import { after } from "next/server";
import { sendCouponOrderToOwner } from "@/lib/coupons/whatsapp";
import { notifyCouponRequest } from "@/lib/coupons/push";

/**
 * The customer's side of prepaid coupons (2026-12-06), kept apart from the owner and staff code so the public card page
 * and the wallet routes carry nothing else: the deployment sits near its size limit.
 */
const ARABIC = /[؀-ۿ]/;
function reason(error: { message?: string } | null | undefined, fallback: string) {
  const message = error?.message ?? "";
  return ARABIC.test(message) ? message.replace(/^.*?:\s*/, "").trim() : fallback;
}

export async function requestCouponMeal(token: string, subscriptionId: string, productIds: string[]) {
  if (!/^[a-f0-9]{48}$/.test(token)) throw new Error("الرابط غير صالح");
  const { data, error } = await createAdminClient().rpc("coupon_public_request_items", {
    p_token: token, p_subscription: z.string().uuid().parse(subscriptionId), p_products: z.array(z.string().uuid()).min(1).max(10).parse(productIds), p_request_key: randomUUID(),
  });
  if (error) throw new Error(reason(error, "تعذر إرسال الطلب حاول مجددًا"));
  const request = data as { cafeId?: string; itemName?: string; customerName?: string; cost?: number; repeated?: boolean } | null;
  // The brand's devices hear of it on their lock screen, after the customer already has the answer
  if (request?.cafeId && !request.repeated) {
    const notice = { itemName: String(request.itemName ?? ""), customerName: String(request.customerName ?? "عميل"), cost: Number(request.cost ?? 1) };
    after(() => notifyCouponRequest(String(request.cafeId), notice).catch(() => undefined));
    after(() => sendCouponOrderToOwner(String(request.cafeId), notice).catch(() => undefined));
  }
}

/** The card's own page, reached by its secret link */
export async function readCouponCard(token: string): Promise<(CouponCard & { brand: { name: string; slug: string } }) | null> {
  if (!/^[a-f0-9]{48}$/.test(token)) return null;
  const db = createAdminClient();
  const { data, error } = await db.rpc("coupon_public_card", { p_token: token });
  if (error || !data) return null;
  const card = data as CouponCard;
  const { data: cafe } = await db.from("cafes").select("name,slug").eq("id", card.cafeId).is("deleted_at", null).maybeSingle();
  if (!cafe || !(await couponsOpenFor(card.cafeId))) return null;
  const images = await couponProductImages(card.cafeId, [card.current, ...card.others].flatMap(item => item.items.map(meal => meal.productId)));
  const withImages = (subscription: CouponCard["current"]) => ({ ...subscription, items: subscription.items.map(meal => ({ ...meal, image: images.get(meal.productId) ?? meal.image ?? null })) });
  return { ...card, current: withImages(card.current), others: card.others.map(withImages), brand: { name: String(cafe.name ?? ""), slug: String(cafe.slug ?? "") } };
}
