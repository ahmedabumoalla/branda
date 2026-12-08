import "server-only";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireOwnerCafeContext } from "@/lib/data/cafes";
import { PAYMENT_METHODS } from "@/lib/coupons/config";
import { couponsOpenFor } from "@/lib/coupons/access";
import { couponProductImages } from "@/lib/data/coupon-images";
import { removeCouponPushDevice, saveCouponPushDevice } from "@/lib/coupons/push";
import { couponBrandSender, couponWhatsAppOn, sendCouponReplyToCustomer } from "@/lib/coupons/whatsapp";
import { after } from "next/server";
import type { CouponAdmin, CouponLogEntry, CouponPackageInput, CouponSubscription } from "@/lib/coupons/types";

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
  if (!(await couponsOpenFor(cafe.id))) throw new Error("الباقات والكوبونات غير مفعلة لهذا الحساب");
  return { cafeId: cafe.id, actorKind: cafe.role === "platform_admin" ? "admin" as const : "owner" as const, actorName: cafe.role === "platform_admin" ? "فريق برندة" : "المالك", cafe };
}


// Wallet passes follow coupon changes through the wallet job queue: a database trigger queues the sync, so these
// pages never carry the wallet code (deployment size, 2026-12-06)

export async function readCouponAdmin(): Promise<CouponAdmin> {
  const scope = await ownerScope();
  const { data, error } = await createAdminClient().rpc("coupon_admin_read", { p_cafe: scope.cafeId });
  if (error || !data) throw new Error("تعذر تحميل الباقات حاول مجددًا");
  const admin = data as CouponAdmin;
  const images = await couponProductImages(scope.cafeId, [...admin.products.map(product => product.id), ...admin.pending.flatMap(request => request.items.map(item => item.productId))]);
  return {
    ...admin,
    products: admin.products.map(product => ({ ...product, image: images.get(product.id) ?? product.image })),
    pending: admin.pending.map(request => ({ ...request, items: request.items.map(item => ({ ...item, image: images.get(item.productId) ?? null })) })),
  };
}

const packageSchema = z.object({
  id: z.string().uuid().optional(),
  name: z.string().trim().min(2, "أدخل اسم الباقة").max(80),
  price: z.coerce.number().min(0).max(1_000_000),
  coupons: z.coerce.number().int().min(1, "عدد الكوبونات من 1 إلى 500").max(500, "عدد الكوبونات من 1 إلى 500"),
  validityDays: z.coerce.number().int().min(1, "الصلاحية من يوم إلى 730 يومًا").max(730, "الصلاحية من يوم إلى 730 يومًا"),
  dailyLimit: z.coerce.number().int().min(1).max(50).nullable(),
  /** The brand's switch: 1 is one item per coupon, more lets one coupon cover that many items */
  maxItems: z.coerce.number().int().min(1).max(10).default(1),
  terms: z.string().trim().max(1000).default(""),
  status: z.enum(["draft", "active"]),
  items: z.array(z.object({ productId: z.string().uuid(), cost: z.coerce.number().int().min(1).max(20) })).min(1, "اختر منتجًا واحدًا على الأقل").max(100),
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
  return data as CouponSubscription;
}

export async function cancelCouponSubscription(subscriptionId: string, why: string) {
  const scope = await ownerScope();
  const { error } = await createAdminClient().rpc("coupon_cancel", { p_cafe: scope.cafeId, p_subscription: z.string().uuid().parse(subscriptionId), p_reason: why });
  if (error) throw new Error(reason(error, "تعذر إلغاء الباقة"));
}

/** Accept or refuse a meal a customer asked for: the owner from the dashboard, staff from their screen */
export async function decideCouponRequest(redemptionId: string, accept: boolean) {
  const scope = await ownerScope();
  const { data, error } = await createAdminClient().rpc("coupon_decide", {
    p_cafe: scope.cafeId, p_redemption: z.string().uuid().parse(redemptionId), p_accept: accept,
    p_actor_kind: scope.actorKind, p_actor: null, p_actor_name: scope.actorName, p_note: null,
  });
  if (error) throw new Error(reason(error, "تعذر حفظ الرد على الطلب"));
  // The customer hears the answer on WhatsApp when the brand turned it on and its own number is linked
  after(() => sendCouponReplyToCustomer(scope.cafeId, redemptionId).catch(() => undefined));
}

/** Lock-screen notices on this device for the owner or manager signed in */
export async function saveOwnerCouponPush(subscription: { endpoint: string; p256dh: string; auth: string }) {
  const scope = await ownerScope();
  await saveCouponPushDevice({ cafeId: scope.cafeId, actorKind: scope.actorKind, actorId: null, actorName: scope.actorName }, subscription);
}

export async function removeOwnerCouponPush(endpoint: string) {
  const scope = await ownerScope();
  await removeCouponPushDevice(scope.cafeId, endpoint);
}

/** The brand's redemption log: every meal given, asked, rejected or cancelled, newest first (user's word of 2026-12-06) */
export async function readCouponRedemptionLog(): Promise<CouponLogEntry[]> {
  const scope = await ownerScope();
  const { data, error } = await createAdminClient().rpc("coupon_redemption_log", { p_cafe: scope.cafeId, p_limit: 300 });
  if (error) throw new Error("تعذر تحميل سجل الصرف حاول مجددًا");
  return Array.isArray(data) ? data as CouponLogEntry[] : [];
}

/** The brand's switch for WhatsApp messages about coupon orders, and whether its own number is linked */
export async function readCouponWhatsApp(): Promise<{ on: boolean; linked: boolean }> {
  const scope = await ownerScope();
  const [on, sender] = await Promise.all([couponWhatsAppOn(scope.cafeId).catch(() => false), couponBrandSender(scope.cafeId).catch(() => null)]);
  return { on, linked: Boolean(sender) };
}

export async function saveCouponWhatsApp(on: boolean): Promise<boolean> {
  const scope = await ownerScope();
  const { data, error } = await createAdminClient().rpc("coupon_whatsapp_orders_save", { p_cafe: scope.cafeId, p_on: z.boolean().parse(on) });
  if (error) throw new Error("تعذر حفظ الإعداد حاول مجددًا");
  return data === true;
}

/** Coupons for every brand (user's word of 2026-12-07): a cashier screen carries the coupon panel, and refreshes it,
 * only for a brand that has a confirmed package or a live sold one. Any doubt leaves the panel out */
export async function couponsInUse(cafeId: string): Promise<boolean> {
  if (!(await couponsOpenFor(cafeId))) return false;
  try {
    const { data, error } = await createAdminClient().rpc("coupon_admin_read", { p_cafe: cafeId });
    if (error || !data) return false;
    const admin = data as CouponAdmin;
    return admin.packages.some(pack => pack.status === "active") || admin.subscriptions.some(row => row.live);
  } catch { return false; }
}
