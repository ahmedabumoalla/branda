import "server-only";
import { after } from "next/server";
import { sendCouponReplyToCustomer } from "@/lib/coupons/whatsapp";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireCashierSessionContext } from "@/lib/data/cashier";
import { couponsOpenFor } from "@/lib/coupons/access";
import { parseBarndaksaQrPayload } from "@/lib/loyalty/secure-qr-payload";
import { isLoyaltyDisplayNumber, normalizeLoyaltyDigits } from "@/lib/loyalty/read-identifier";
import type { CouponAdmin, CouponLookup } from "@/lib/coupons/types";
import { couponProductImages } from "@/lib/data/coupon-images";
import { removeCouponPushDevice, saveCouponPushDevice } from "@/lib/coupons/push";

/** The staff screen's side of prepaid coupons (2026-12-06): checked against the staff session before every call */
const ARABIC = /[\u0600-\u06FF]/;
function reason(error: { message?: string } | null | undefined, fallback: string) {
  const message = error?.message ?? "";
  return ARABIC.test(message) ? message.replace(/^.*?:\s*/, "").trim() : fallback;
}

async function staffScope() {
  const session = await requireCashierSessionContext();
  if (!(await couponsOpenFor(session.cafeId))) throw new Error("الكوبونات غير مفعلة لهذا الحساب");
  return { cafeId: session.cafeId, actorKind: "staff" as const, actorId: session.cashierId, actorName: session.cashierName };
}

export async function lookupCoupons(identifier: string): Promise<CouponLookup> {
  const scope = await staffScope();
  // A scanned card QR carries the card code inside the Barndaksa payload; typed codes and mobiles pass as they are
  const raw = normalizeLoyaltyDigits(identifier.trim().slice(0, 500));
  let value = parseBarndaksaQrPayload(raw, "loyalty-card") ?? (/^[a-z0-9-]{4,40}$/i.test(raw) && /[a-z]/i.test(raw) ? raw.toUpperCase() : raw);
  const db = createAdminClient();
  // The card's short number (1, 2, 3 …) reads the same card as on the stamp screen
  if (isLoyaltyDisplayNumber(value)) {
    const { data: card } = await db.from("loyalty_cards").select("card_code").eq("cafe_id", scope.cafeId).eq("display_number", Number(value)).maybeSingle();
    if (card?.card_code) value = String(card.card_code);
  }
  const { data, error } = await db.rpc("coupon_lookup", { p_cafe: scope.cafeId, p_identifier: value });
  if (error) throw new Error("تعذر البحث عن العميل");
  return (data ?? { found: false }) as CouponLookup;
}

export async function staffCouponRequests() {
  const scope = await staffScope();
  const { data, error } = await createAdminClient().rpc("coupon_admin_read", { p_cafe: scope.cafeId });
  if (error || !data) throw new Error("تعذر تحميل الطلبات");
  const pending = (data as CouponAdmin).pending;
  if (!pending.length) return pending;
  const images = await couponProductImages(scope.cafeId, pending.flatMap(request => request.items.map(item => item.productId)));
  return pending.map(request => ({ ...request, items: request.items.map(item => ({ ...item, image: images.get(item.productId) ?? null })) }));
}

export async function redeemCoupon(subscriptionId: string, productIds: string[], requestKey: string) {
  const scope = await staffScope();
  const { data, error } = await createAdminClient().rpc("coupon_redeem_items", {
    p_cafe: scope.cafeId, p_subscription: z.string().uuid().parse(subscriptionId), p_products: z.array(z.string().uuid()).min(1).max(10).parse(productIds),
    p_actor_kind: scope.actorKind, p_actor: scope.actorId, p_actor_name: scope.actorName, p_request_key: z.string().uuid().parse(requestKey),
  });
  if (error) throw new Error(reason(error, "تعذر صرف الكوبون"));
  return data as { available: number };
}

export async function decideCouponRequestAsStaff(redemptionId: string, accept: boolean) {
  const scope = await staffScope();
  const { error } = await createAdminClient().rpc("coupon_decide", {
    p_cafe: scope.cafeId, p_redemption: z.string().uuid().parse(redemptionId), p_accept: accept,
    p_actor_kind: scope.actorKind, p_actor: scope.actorId, p_actor_name: scope.actorName, p_note: null,
  });
  if (error) throw new Error(reason(error, "تعذر حفظ الرد على الطلب"));
  // The customer hears the answer on WhatsApp when the brand turned it on and its own number is linked
  after(() => sendCouponReplyToCustomer(scope.cafeId, redemptionId).catch(() => undefined));
}

/** Lock-screen notices on this device for the staff member signed in */
export async function saveStaffCouponPush(subscription: { endpoint: string; p256dh: string; auth: string }) {
  const scope = await staffScope();
  await saveCouponPushDevice({ cafeId: scope.cafeId, actorKind: "staff", actorId: scope.actorId ?? null, actorName: scope.actorName ?? "الموظف" }, subscription);
}

export async function removeStaffCouponPush(endpoint: string) {
  const scope = await staffScope();
  await removeCouponPushDevice(scope.cafeId, endpoint);
}
