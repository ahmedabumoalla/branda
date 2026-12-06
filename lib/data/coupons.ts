import "server-only";
import { randomUUID } from "node:crypto";
import { after } from "next/server";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireOwnerCafeContext } from "@/lib/data/cafes";
import { requireCashierSessionContext } from "@/lib/data/cashier";
import { couponsEnabled, PAYMENT_METHODS } from "@/lib/coupons/config";
import { parseBarndaksaQrPayload } from "@/lib/loyalty/secure-qr-payload";
import type { CouponAdmin, CouponCard, CouponLookup, CouponPackageInput, CouponSubscription } from "@/lib/coupons/types";

/**
 * Prepaid meal packages and coupons (user's word of 2026-12-06). The owner's pages and the staff screen reach the
 * private coupon tables only through these functions, after the owner or staff session has been checked here.
 */
const ARABIC = /[؀-ۿ]/;
function reason(error: { message?: string } | null | undefined, fallback: string) {
  const message = error?.message ?? "";
  return ARABIC.test(message) ? message.replace(/^.*?:\s*/, "").trim() : fallback;
}

async function ownerScope() {
  const cafe = await requireOwnerCafeContext();
  if (cafe.staff || !["owner", "manager", "platform_admin"].includes(cafe.role)) throw new Error("الباقات والكوبونات متاحة للمالك والمدير");
  if (!couponsEnabled(cafe.id)) throw new Error("الباقات والكوبونات غير مفعلة لهذا الحساب");
  return { cafeId: cafe.id, actorKind: cafe.role === "platform_admin" ? "admin" as const : "owner" as const, actorName: cafe.role === "platform_admin" ? "فريق برندة" : "المالك", cafe };
}

async function staffScope() {
  const session = await requireCashierSessionContext();
  if (!couponsEnabled(session.cafeId)) throw new Error("الكوبونات غير مفعلة لهذا الحساب");
  return { cafeId: session.cafeId, actorKind: "staff" as const, actorId: session.cashierId, actorName: session.cashierName };
}

/** Brings the customer's wallet pass up to date after a coupon changes, without delaying the answer */
function refreshWallet(cardCode: unknown) {
  if (typeof cardCode !== "string" || !cardCode) return;
  after(async () => {
    const { syncWalletCardByCode } = await import("@/lib/wallet");
    await syncWalletCardByCode(cardCode).catch(() => undefined);
  });
}

export async function readCouponAdmin(): Promise<CouponAdmin> {
  const scope = await ownerScope();
  const { data, error } = await createAdminClient().rpc("coupon_admin_read", { p_cafe: scope.cafeId });
  if (error || !data) throw new Error("تعذر تحميل الباقات حاول مجددًا");
  return data as CouponAdmin;
}

const packageSchema = z.object({
  id: z.string().uuid().optional(),
  name: z.string().trim().min(2, "أدخل اسم الباقة").max(80),
  price: z.coerce.number().min(0).max(1_000_000),
  coupons: z.coerce.number().int().min(1, "عدد الكوبونات من 1 إلى 500").max(500, "عدد الكوبونات من 1 إلى 500"),
  validityDays: z.coerce.number().int().min(1, "الصلاحية من يوم إلى 730 يومًا").max(730, "الصلاحية من يوم إلى 730 يومًا"),
  dailyLimit: z.coerce.number().int().min(1).max(50).nullable(),
  terms: z.string().trim().max(1000).default(""),
  status: z.enum(["draft", "active"]),
  items: z.array(z.object({ productId: z.string().uuid(), cost: z.coerce.number().int().min(1).max(20) })).min(1, "اختر وجبة واحدة على الأقل").max(100),
});

export async function saveCouponPackage(input: CouponPackageInput) {
  const scope = await ownerScope();
  const parsed = packageSchema.safeParse(input);
  if (!parsed.success) throw new Error(parsed.error.issues[0]?.message || "راجع بيانات الباقة");
  const { data, error } = await createAdminClient().rpc("coupon_package_save", { p_cafe: scope.cafeId, p_actor: null, p_package: parsed.data });
  if (error) throw new Error(reason(error, "تعذر حفظ الباقة حاول مجددًا"));
  return data as string;
}

export async function archiveCouponPackage(packageId: string) {
  const scope = await ownerScope();
  const { error } = await createAdminClient().rpc("coupon_package_archive", { p_cafe: scope.cafeId, p_package: z.string().uuid().parse(packageId) });
  if (error) throw new Error("تعذر إيقاف الباقة");
}

const issueSchema = z.object({
  packageId: z.string().uuid("اختر الباقة"),
  name: z.string().trim().min(2, "أدخل اسم العميل").max(120),
  phone: z.string().trim().min(6, "أدخل جوال العميل").max(30),
  amount: z.coerce.number().min(0, "أدخل المبلغ المدفوع").max(1_000_000),
  method: z.enum(Object.keys(PAYMENT_METHODS) as [keyof typeof PAYMENT_METHODS, ...(keyof typeof PAYMENT_METHODS)[]]),
  requestKey: z.string().uuid(),
});

export async function issueCouponPackage(input: z.input<typeof issueSchema>): Promise<CouponSubscription> {
  const scope = await ownerScope();
  const parsed = issueSchema.safeParse(input);
  if (!parsed.success) throw new Error(parsed.error.issues[0]?.message || "راجع بيانات الإصدار");
  const value = parsed.data;
  const { data, error } = await createAdminClient().rpc("coupon_issue", {
    p_cafe: scope.cafeId, p_actor_kind: scope.actorKind, p_actor: null, p_actor_name: scope.actorName, p_package: value.packageId,
    p_name: value.name, p_phone: value.phone, p_amount: value.amount, p_method: value.method, p_request_key: value.requestKey,
  });
  if (error || !data) throw new Error(reason(error, "تعذر إصدار الباقة تحقق من البيانات وأن برنامج الولاء مفعل"));
  refreshWallet((data as CouponSubscription).cardCode);
  return data as CouponSubscription;
}

export async function cancelCouponSubscription(subscriptionId: string, why: string) {
  const scope = await ownerScope();
  const { error } = await createAdminClient().rpc("coupon_cancel", { p_cafe: scope.cafeId, p_subscription: z.string().uuid().parse(subscriptionId), p_reason: why });
  if (error) throw new Error(reason(error, "تعذر إلغاء الباقة"));
}

/** Accept or refuse a meal a customer asked for: the owner from the dashboard, staff from their screen */
export async function decideCouponRequest(redemptionId: string, accept: boolean, by: "owner" | "staff") {
  const scope = by === "staff" ? await staffScope() : await ownerScope();
  const { data, error } = await createAdminClient().rpc("coupon_decide", {
    p_cafe: scope.cafeId, p_redemption: z.string().uuid().parse(redemptionId), p_accept: accept,
    p_actor_kind: scope.actorKind, p_actor: "actorId" in scope ? scope.actorId : null, p_actor_name: scope.actorName, p_note: null,
  });
  if (error) throw new Error(reason(error, "تعذر حفظ الرد على الطلب"));
  refreshWallet((data as { cardCode?: string } | null)?.cardCode);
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
  refreshWallet((data as { cardCode?: string } | null)?.cardCode);
  return data as { available: number };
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

export async function requestCouponMeal(token: string, subscriptionId: string, productId: string) {
  if (!/^[a-f0-9]{48}$/.test(token)) throw new Error("الرابط غير صالح");
  const { error } = await createAdminClient().rpc("coupon_public_request", {
    p_token: token, p_subscription: z.string().uuid().parse(subscriptionId), p_product: z.string().uuid().parse(productId), p_request_key: randomUUID(),
  });
  if (error) throw new Error(reason(error, "تعذر إرسال الطلب حاول مجددًا"));
}

/** Live coupons on a card for its wallet pass; nothing for brands without coupons */
export async function couponCardSummary(cafeId: string, cardId: string) {
  if (!couponsEnabled(cafeId)) return null;
  const { data } = await createAdminClient().rpc("coupon_card_summary", { p_card: cardId });
  return (data ?? null) as { available: number; total: number; packageName: string; expiresAt: string; token: string } | null;
}

/**
 * The wallet routes accept the coupon card's secret link as the customer's key to that one card, as the card's own
 * page does, so a customer without a membership session can still save the pass (2026-12-06)
 */
export async function couponWalletMember(cardCode: string, token: string | null) {
  if (!token) return null;
  const card = await readCouponCard(token);
  if (!card || card.cardCode.toUpperCase() !== cardCode.trim().toUpperCase()) return null;
  const { loadWalletMemberByCode } = await import("@/lib/data/loyalty-experience");
  return loadWalletMemberByCode(card.cardCode);
}
