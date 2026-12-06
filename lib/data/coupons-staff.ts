import "server-only";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireCashierSessionContext } from "@/lib/data/cashier";
import { couponsEnabled } from "@/lib/coupons/config";
import { parseBarndaksaQrPayload } from "@/lib/loyalty/secure-qr-payload";
import type { CouponAdmin, CouponLookup } from "@/lib/coupons/types";

/** The staff screen's side of prepaid coupons (2026-12-06): checked against the staff session before every call */
const ARABIC = /[\u0600-\u06FF]/;
function reason(error: { message?: string } | null | undefined, fallback: string) {
  const message = error?.message ?? "";
  return ARABIC.test(message) ? message.replace(/^.*?:\s*/, "").trim() : fallback;
}

async function staffScope() {
  const session = await requireCashierSessionContext();
  if (!couponsEnabled(session.cafeId)) throw new Error("الكوبونات غير مفعلة لهذا الحساب");
  return { cafeId: session.cafeId, actorKind: "staff" as const, actorId: session.cashierId, actorName: session.cashierName };
}

export async function lookupCoupons(identifier: string): Promise<CouponLookup> {
  const scope = await staffScope();
  // A scanned card QR carries the card code inside the Barndaksa payload; typed codes and mobiles pass as they are
  const raw = identifier.trim().slice(0, 500);
  const value = parseBarndaksaQrPayload(raw, "loyalty-card") ?? (/^[a-z0-9-]{4,40}$/i.test(raw) && /[a-z]/i.test(raw) ? raw.toUpperCase() : raw);
  const { data, error } = await createAdminClient().rpc("coupon_lookup", { p_cafe: scope.cafeId, p_identifier: value });
  if (error) throw new Error("تعذر البحث عن العميل");
  return (data ?? { found: false }) as CouponLookup;
}

export async function staffCouponRequests() {
  const scope = await staffScope();
  const { data, error } = await createAdminClient().rpc("coupon_admin_read", { p_cafe: scope.cafeId });
  if (error || !data) throw new Error("تعذر تحميل الطلبات");
  return (data as CouponAdmin).pending;
}

export async function redeemCoupon(subscriptionId: string, productId: string, requestKey: string) {
  const scope = await staffScope();
  const { data, error } = await createAdminClient().rpc("coupon_redeem", {
    p_cafe: scope.cafeId, p_subscription: z.string().uuid().parse(subscriptionId), p_product: z.string().uuid().parse(productId),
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
}
