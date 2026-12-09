import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireOwnerCafeContext } from "@/lib/data/cafes";
import { getPlatformPlans } from "@/lib/data/admin";
import { roundMoney } from "@/lib/finance/barndaksa-finance";
import { calculateSubscriptionAmount, calculateSubscriptionPricing, sanitizeDurationMonths } from "@/lib/platform/subscription-durations";
import type { PendingSubscription, SubscriptionRecord } from "@/lib/platform/subscription";
import type { BankSubscriptionRequest, BankTransferDetails, CurrentSubscription, SubscriptionUpgradeCredit } from "@/lib/platform/subscription-bank";
import { isCurrentSubscription } from "@/lib/platform/active-subscription";
import { planOfferedTo, plansOfferedTo } from "@/lib/platform/brand-plans";
import { maySubscribeAndPay } from "@/lib/platform/maintenance-payers";

/** Snapshot time accompanies server subscription data for stable hydration. */
export function getSubscriptionReferenceTime() { return Date.now(); }

function mapDbStatusToPaymentStatus(status: string): SubscriptionRecord["paymentStatus"] {
  if (status === "active" || status === "trialing") return "paid";
  if (status === "past_due") return "pending";
  return "failed";
}

function mapDbRowToRecord(row: Record<string, unknown>): SubscriptionRecord {
  const plan = row.platform_plans as { name: string } | null;
  const status = row.status as string;
  return {
    id: row.id as string,
    planId: row.plan_id as string,
    planName: plan?.name ?? (row.plan_id as string),
    amount: Number(row.amount_sar),
    paymentStatus: mapDbStatusToPaymentStatus(status),
    createdAt: row.created_at as string,
    paidAt: status === "active" || status === "trialing" ? ((row.started_at as string) ?? (row.created_at as string)) : undefined,
    paymentMethodLabel: (row.payment_method_label as string) ?? undefined,
  };
}

function normalizeCoupon(code?: string | null) {
  const value = code?.trim().toUpperCase() ?? "";
  return value || null;
}

export type SubscriptionCouponPreview = {
  ok: boolean;
  message: string;
  code?: string;
  discountPercent?: number;
  discountAmount?: number;
  totalAmount?: number;
  representativeName?: string;
};

export async function getOwnerSubscriptionHistory(): Promise<SubscriptionRecord[]> {
  const cafe = await requireOwnerCafeContext();
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("subscriptions")
    .select("*, platform_plans(name)")
    .eq("cafe_id", cafe.id)
    .in("status", ["active", "trialing", "cancelled", "expired"])
    .order("created_at", { ascending: false });

  if (error) throw error;
  return (data ?? []).map(mapDbRowToRecord).filter((record) => record.paymentStatus !== "pending");
}

export async function getOwnerPendingSubscription(): Promise<PendingSubscription | null> {
  return null;
}

async function previewCouponForPlan(planId: string, planAmount: number, couponCode?: string | null, durationMonths = 1): Promise<SubscriptionCouponPreview> {
  const code = normalizeCoupon(couponCode);
  if (!code) {
    return { ok: true, message: "بدون كوبون", totalAmount: planAmount };
  }

  const admin = createAdminClient();

  const { data: platformCoupon, error: platformCouponError } = await admin
    .from("platform_discount_coupons")
    .select("id, code, title, discount_percent, eligible_plan_ids, eligible_duration_months, active, valid_from, valid_until, max_redemptions, redeemed_count")
    .eq("code", code)
    .eq("active", true)
    .maybeSingle();

  if (platformCouponError && platformCouponError.code !== "42P01") throw platformCouponError;

  if (platformCoupon) {
    if (Array.isArray(platformCoupon.eligible_duration_months) && !platformCoupon.eligible_duration_months.includes(durationMonths)) return { ok: false, message: "الكوبون لا يشمل مدة الاشتراك المختارة" };
    const now = Date.now();
    const validFrom = platformCoupon.valid_from ? new Date(String(platformCoupon.valid_from)).getTime() : null;
    const validUntil = platformCoupon.valid_until ? new Date(String(platformCoupon.valid_until)).getTime() : null;
    if (validFrom && now < validFrom) return { ok: false, message: "كوبون الخصم لم يبدأ بعد" };
    if (validUntil && now > validUntil) return { ok: false, message: "انتهت صلاحية كوبون الخصم" };
    const maxRedemptions = platformCoupon.max_redemptions == null ? null : Number(platformCoupon.max_redemptions);
    if (maxRedemptions && Number(platformCoupon.redeemed_count ?? 0) >= maxRedemptions) {
      return { ok: false, message: "تم استهلاك عدد مرات الكوبون" };
    }
    const eligible = Array.isArray(platformCoupon.eligible_plan_ids) ? (platformCoupon.eligible_plan_ids as string[]) : [];
    if (eligible.length && !eligible.includes(planId)) {
      return { ok: false, message: "الكوبون غير متاح لهذه الباقة" };
    }
    const discountPercent = Number(platformCoupon.discount_percent ?? 0);
    const discountAmount = roundMoney(planAmount * discountPercent / 100);
    return {
      ok: true,
      message: discountPercent > 0 ? `تم تطبيق خصم منصة ${discountPercent}%` : "تم تطبيق كوبون المنصة",
      code,
      discountPercent,
      discountAmount,
      totalAmount: Math.max(0, roundMoney(planAmount - discountAmount)),
    };
  }

  const cafe = await requireOwnerCafeContext();
  const { data: previousPaid } = await admin
    .from("subscriptions")
    .select("id")
    .eq("cafe_id", cafe.id)
    .gt("amount_sar", 0)
    .in("status", ["active", "trialing"])
    .limit(1)
    .maybeSingle();

  if (previousPaid) {
    return { ok: false, message: "كوبون المندوب يستخدم مرة واحدة لأول اشتراك مدفوع فقط استخدم كوبون خصم المنصة للتجديد أو الترقية" };
  }

  const { data, error } = await admin
    .from("representative_coupons")
    .select("id, code, discount_percent, eligible_plan_ids, active, valid_from, valid_until, platform_representatives(full_name, active)")
    .eq("code", code)
    .eq("active", true)
    .maybeSingle();

  if (error) throw error;
  if (!data) {
    return { ok: false, message: "كوبون الخصم غير صالح" };
  }

  const rep = data.platform_representatives as { full_name?: string; active?: boolean } | null;
  if (rep?.active === false) {
    return { ok: false, message: "كوبون الخصم غير مفعل" };
  }

  const eligible = Array.isArray(data.eligible_plan_ids) ? (data.eligible_plan_ids as string[]) : [];
  if (eligible.length && !eligible.includes(planId)) {
    return { ok: false, message: "الكوبون غير متاح لهذه الباقة" };
  }

  const discountPercent = Number(data.discount_percent ?? 0);
  const discountAmount = roundMoney(planAmount * discountPercent / 100);
  return {
    ok: true,
    message: discountPercent > 0 ? `تم تطبيق خصم مندوب ${discountPercent}% لأول اشتراك مدفوع` : "تم ربط الكوبون بدون خصم مالي",
    code,
    discountPercent,
    discountAmount,
    totalAmount: Math.max(0, roundMoney(planAmount - discountAmount)),
    representativeName: rep?.full_name,
  };
}

export async function validateOwnerPlanCoupon(planId: string, couponCode?: string | null, durationMonths = 1) {
  await requireOwnerCafeContext();
  const plans = await getPlatformPlans();
  const plan = plans.find((item) => item.id === planId && item.active);
  if (!plan) throw new Error("الباقة غير موجودة");
  const amount = calculateSubscriptionAmount(plan, sanitizeDurationMonths(durationMonths));
  return previewCouponForPlan(plan.id, amount, couponCode, durationMonths);
}

export async function startOwnerPlanCheckout(planId: string, couponCode?: string | null, durationMonths = 1): Promise<string> {
  const cafe = await requireOwnerCafeContext();
  const plans = await getPlatformPlans();
  const plan = plans.find((item) => item.id === planId && item.active);
  if (!plan) throw new Error("الباقة غير موجودة");

  const selectedDurationMonths = sanitizeDurationMonths(durationMonths);
  const pricing = calculateSubscriptionPricing(plan, selectedDurationMonths);
  const baseAmount = pricing.totalAmount;
  const coupon = await previewCouponForPlan(plan.id, baseAmount, couponCode, selectedDurationMonths);
  if (!coupon.ok) throw new Error(coupon.message);

  const supabase = createAdminClient();
  const normalizedCoupon = normalizeCoupon(coupon.code);

  const { data: platformCouponRow } = normalizedCoupon
    ? await supabase
        .from("platform_discount_coupons")
        .select("id")
        .eq("code", normalizedCoupon)
        .eq("active", true)
        .maybeSingle()
    : { data: null } as { data: null };

  const { data: couponRow } = normalizedCoupon && !platformCouponRow
    ? await supabase
        .from("representative_coupons")
        .select("id, representative_id")
        .eq("code", normalizedCoupon)
        .eq("active", true)
        .maybeSingle()
    : { data: null } as { data: null };

  if (couponRow) {
    await supabase
      .from("brand_referrals")
      .upsert(
        {
          cafe_id: cafe.id,
          representative_id: couponRow.representative_id,
          coupon_id: couponRow.id,
        },
        { onConflict: "cafe_id", ignoreDuplicates: true }
      );
    await supabase
      .from("cafes")
      .update({ representative_id: couponRow.representative_id, referral_coupon_id: couponRow.id, referral_started_at: new Date().toISOString() })
      .eq("id", cafe.id)
      .is("referral_coupon_id", null);
  }

  await supabase
    .from("subscriptions")
    .update({ status: "cancelled", cancelled_at: new Date().toISOString() })
    .eq("cafe_id", cafe.id)
    .eq("status", "past_due");

  const { data, error } = await supabase
    .from("subscriptions")
    .insert({
      cafe_id: cafe.id,
      plan_id: planId,
      status: "past_due",
      amount_sar: coupon.totalAmount ?? baseAmount,
      base_amount_sar: plan.id === "finance" ? pricing.baseAmount : baseAmount,
      discount_amount_sar: (plan.id === "finance" ? pricing.discountAmount : 0) + (coupon.discountAmount ?? 0),
      coupon_code_snapshot: normalizedCoupon,
      platform_coupon_id: platformCouponRow?.id ?? null,
      representative_id: couponRow?.representative_id ?? null,
      plan_name_snapshot: plan.name,
      duration_unit: "month",
      duration_count: selectedDurationMonths,
      activation_source: "brand_card_checkout",
      payment_provider: "pending",
      payment_method_label: "بانتظار اختيار بوابة الدفع",
    })
    .select("id")
    .single();

  if (error) throw error;
  return data.id as string;
}

// An owner may check payment status, but cannot activate a subscription.
export async function completeOwnerPlanPayment(subscriptionId?: string): Promise<boolean> {
  const cafe = await requireOwnerCafeContext();
  if (!subscriptionId) return false;
  const supabase = await createClient();
  const { data, error } = await supabase.from("subscriptions").select("id")
    .eq("cafe_id", cafe.id).eq("id", subscriptionId).eq("status", "active").maybeSingle();
  if (error) throw error;
  return Boolean(data);
}

export async function failOwnerPlanPayment(): Promise<void> {
  const cafe = await requireOwnerCafeContext();
  const supabase = createAdminClient();
  const { error } = await supabase
    .from("subscriptions")
    .update({ status: "cancelled", cancelled_at: new Date().toISOString() })
    .eq("cafe_id", cafe.id)
    .eq("status", "past_due");

  if (error) throw error;
}

export async function getAvailablePlans() {
  const cafe = await requireOwnerCafeContext();
  const plans = await getPlatformPlans();
  return plansOfferedTo(cafe.id, plans.filter((plan) => plan.active));
}

export async function getOwnerActiveSubscription() {
  return getOwnerPendingSubscription();
}

export async function getOwnerSubscriptionRequests() {
  const cafe = await requireOwnerCafeContext();
  const supabase = await createClient();
  const { data, error } = await supabase.from("subscription_payment_requests")
    .select("id,plan_id,plan_name,amount_sar,duration_count,status,payment_method,receipt_channel,receipt_storage_path,created_at,admin_response,coupon_code_snapshot,annual_discount_amount_sar,coupon_discount_amount_sar,base_amount_sar,upgrade_credit_amount_sar,upgrade_credit_snapshot,upgrade_extension_seconds,checkout_group")
    .eq("cafe_id", cafe.id).order("created_at", { ascending: false }).order("id").limit(30);
  if (error) throw error;
  return (data ?? []).map((row): BankSubscriptionRequest => ({
    id: String(row.id), planId: String(row.plan_id), planName: String(row.plan_name), amount: Number(row.amount_sar),
    couponCode: row.coupon_code_snapshot ? String(row.coupon_code_snapshot) : undefined,
    upgradeCreditAmount: Number(row.upgrade_credit_amount_sar ?? 0), upgradeCredits: (row.upgrade_credit_snapshot ?? []) as SubscriptionUpgradeCredit[],
    extendedDays: Number(row.upgrade_extension_seconds ?? 0) / 86400,
    annualDiscountAmount: Number(row.annual_discount_amount_sar ?? 0), couponDiscountAmount: Number(row.coupon_discount_amount_sar ?? 0), baseAmount: Number(row.base_amount_sar),
    durationMonths: Number(row.duration_count), status: String(row.status), receiptChannel: row.receipt_channel === "whatsapp" ? "whatsapp" : "upload",
    receiptStoragePath: row.receipt_storage_path ? String(row.receipt_storage_path) : undefined,
    createdAt: String(row.created_at), adminResponse: row.admin_response ? String(row.admin_response) : undefined,
    paymentMethod: row.payment_method ? String(row.payment_method) : undefined,
    checkoutGroup: row.checkout_group ? String(row.checkout_group) : undefined,
  }));
}

export async function getCurrentOwnerSubscription(): Promise<CurrentSubscription | null> {
  return (await getCurrentOwnerSubscriptions())[0] ?? null;
}

export async function getCurrentOwnerSubscriptions(): Promise<CurrentSubscription[]> {
  const cafe = await requireOwnerCafeContext();
  const supabase = await createClient();
  const { data, error } = await supabase.from("subscriptions").select("id,plan_id,status,started_at,expires_at,activation_source,platform_plans(name,active)")
    .eq("cafe_id", cafe.id).in("status", ["active", "trialing"]).order("created_at", { ascending: false });
  if (error) throw error;
  return (data ?? []).flatMap(row => {
    const plan = row.platform_plans as unknown as { name: string; active: boolean } | null;
    if (!isCurrentSubscription({ ...row, platform_plans: plan })) return [];
    return [{ id: String(row.id), planId: String(row.plan_id), planName: plan?.name, status: String(row.status), startedAt: row.activation_source === "admin_prepared_trial" ? null : row.started_at ? String(row.started_at) : null, expiresAt: row.expires_at ? String(row.expires_at) : null, awaitingOwnerDelivery: row.activation_source === "admin_prepared_trial" && row.status === "trialing" }];
  });
}

export async function getBankTransferDetails(): Promise<BankTransferDetails | null> {
  await requireOwnerCafeContext();
  const supabase = createAdminClient();
  const { data, error } = await supabase.from("platform_settings").select("subscription_bank_details").eq("id", "default").single();
  if (error) throw error;
  const details = data?.subscription_bank_details as Partial<BankTransferDetails> | null;
  if (!details?.beneficiary || !details.bankName || !details.iban) return null;
  return { beneficiary: details.beneficiary, bankName: details.bankName, iban: details.iban, accountNumber: details.accountNumber ?? "" };
}

const bankQuoteErrors: Record<string, string> = {
  "Coupon invalid": "الكوبون غير صالح أو غير مفعل",
  "Coupon scheduled": "لم تبدأ صلاحية الكوبون بعد",
  "Coupon expired": "انتهت صلاحية الكوبون",
  "Coupon plan unavailable": "الكوبون لا يشمل الباقة المختارة",
  "Coupon duration unavailable": "الكوبون لا يشمل مدة الاشتراك المختارة",
  "Coupon exhausted": "اكتمل حد استخدام الكوبون أو حجز في طلبات قيد المراجعة",
  "Plan unavailable": "الباقة غير متاحة اختر باقة أخرى",
  "Invalid duration": "اختر مدة اشتراك صحيحة",
};
export type BankSubscriptionQuote = { baseAmount: number; annualDiscountAmount: number; couponDiscountAmount: number; totalAmount: number; couponCode: string | null; upgradeCreditAmount?: number; upgradeCredits?: SubscriptionUpgradeCredit[]; extendedDays?: number; extendedSeconds?: number; upgradeExtraCreditAmount?: number };
export async function previewOwnerBankSubscription(planId: string, durationMonths: number, couponCode?: string): Promise<BankSubscriptionQuote> {
  const cafe = await requireOwnerCafeContext();
  if (!maySubscribeAndPay(cafe.id, cafe.role)) throw new Error("معاينة طلب الاشتراك متاحة من حساب المالك");
  if (!planOfferedTo(cafe.id, planId)) throw new Error("الباقة غير متاحة");
  sanitizeDurationMonths(durationMonths);
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("quote_bank_subscription_for_brand", { p_cafe_id: cafe.id, p_plan_id: planId, p_duration_months: durationMonths, p_coupon_code: normalizeCoupon(couponCode) });
  if (error) throw new Error(bankQuoteErrors[error.message] ?? "تعذر احتساب السعر حاول مجددًا");
  return data as BankSubscriptionQuote;
}

export async function createOwnerBankRequest(planId: string, durationMonths: number, couponCode?: string, expectedTotalAmount?: number, expectedUpgradeCreditAmount?: number, expectedExtensionSeconds?: number): Promise<BankSubscriptionRequest[]> {
  const cafe = await requireOwnerCafeContext();
  if (!maySubscribeAndPay(cafe.id, cafe.role)) throw new Error("طلب الاشتراك متاح من حساب المالك أنهِ وضع الصيانة وسجّل بحساب المالك لإنشاء الطلب");
  if (!planId || !Number.isInteger(durationMonths) || durationMonths < 1 || durationMonths > 12) throw new Error("اختر باقة ومدة صحيحة");
  if (!planOfferedTo(cafe.id, planId)) throw new Error("الباقة غير متاحة");
  const supabase = await createClient();
  // Payment is by card only since 2026-12-08: an unpaid request for another plan or price gives way to the new one
  const { data: open } = await supabase.from("subscription_payment_requests").select("id").eq("cafe_id", cafe.id).eq("status", "awaiting_receipt").limit(1).maybeSingle();
  if (open?.id) await cancelOwnerOpenRequest(open.id);
  const { error } = await supabase.rpc("create_bank_subscription_request_for_brand", { p_cafe_id: cafe.id, p_plan_id: planId, p_duration_months: durationMonths, p_coupon_code: normalizeCoupon(couponCode), p_expected_total_amount: expectedTotalAmount ?? null, p_expected_upgrade_credit_amount: expectedUpgradeCreditAmount ?? null, p_expected_extension_seconds: expectedExtensionSeconds ?? null });
  if (error) {
    const reasons: Record<string, string> = {
      ...bankQuoteErrors,
      "Quote changed": "تغير مبلغ الاشتراك حدّث احتساب السعر ثم تابع",
      "An open request already exists": "لديك طلب اشتراك مفتوح بالفعل حدّث الصفحة لمتابعته",
      "Plan unavailable": "هذه الباقة غير متاحة للاشتراك حاليًا اختر باقة أخرى أو حدّث الصفحة",
      "Duration unavailable": "المدة المختارة غير متاحة لهذه الباقة اختر مدة أخرى",
      "Invalid duration": "اختر مدة اشتراك صحيحة ثم تابع",
      "Unauthorized": "انتهت جلسة الدخول سجّل الدخول إلى حساب المالك ثم حاول مجددًا",
      "Forbidden": "تعذر التحقق من ملكية الحساب سجّل الدخول إلى حساب المالك ثم حاول مجددًا",
    };
    console.error("[createOwnerBankRequest]", { code: error.code, message: error.message });
    throw new Error(reasons[error.message] ?? "تعذر إنشاء طلب الاشتراك الآن حاول مجددًا أو تواصل مع الدعم");
  }
  return getOwnerSubscriptionRequests();
}

// The owner drops a request still waiting for payment, to choose another plan or duration. A card payment already
// made for it is settled first, so a paid request is never cancelled. A payment that completes after this finds the
// request closed and is refunded by the settlement (REFUSALS in lib/payments/card-settlement.ts)
export async function cancelOwnerOpenRequest(requestId: string) {
  const cafe = await requireOwnerCafeContext();
  // The owner, or a platform administrator inside the brand's maintenance workspace (the database checks both)
  if (cafe.role !== "owner" && cafe.role !== "platform_admin") throw new Error("تغيير الطلب متاح من حساب المالك");
  if (!/^[0-9a-f-]{36}$/i.test(requestId)) throw new Error("حدّث الصفحة ثم حاول مجددًا");
  const { settleOwnerCardRequest } = await import("@/lib/data/subscription-card");
  const state = await settleOwnerCardRequest(requestId).catch(() => null);
  if (state === "paid") return getOwnerSubscriptionRequests();
  // The table is closed to the service role: the owner's own session calls the database function
  const supabase = await createClient();
  // One of several plans paid together: the whole checkout gives way
  const { data: row } = await supabase.from("subscription_payment_requests").select("checkout_group").eq("id", requestId).eq("cafe_id", cafe.id).maybeSingle();
  const { data, error } = row?.checkout_group
    ? await supabase.rpc("owner_cancel_subscription_checkout", { p_group: String(row.checkout_group) })
    : await supabase.rpc("owner_cancel_subscription_request", { p_request_id: requestId });
  if (error) console.error("[cancelOwnerOpenRequest]", { code: error.code, message: error.message });
  if (error || data !== true) throw new Error("الطلب غير متاح للإلغاء حدّث الصفحة");
  return getOwnerSubscriptionRequests();
}

export type SubscriptionCheckoutItem = { planId: string; months: number };

/**
 * Several plans in one card payment (owner's word of 2026-12-08). Each plan becomes its own request, priced by the
 * database exactly as a single plan is, all tied by one checkout group that one payment pays. A single plan keeps
 * createOwnerBankRequest. `expectedTotal` is the total the owner saw; if the server's prices differ nothing is created
 */
export async function createOwnerSubscriptionCheckout(items: SubscriptionCheckoutItem[], expectedTotal: number): Promise<BankSubscriptionRequest[]> {
  const cafe = await requireOwnerCafeContext();
  if (!maySubscribeAndPay(cafe.id, cafe.role)) throw new Error("طلب الاشتراك متاح من حساب المالك أنهِ وضع الصيانة وسجّل بحساب المالك لإنشاء الطلب");
  const list = Array.isArray(items) ? items.map(item => ({ planId: String(item?.planId ?? "").slice(0, 100), months: Number(item?.months) })) : [];
  if (list.length < 2 || list.length > 6 || list.some(item => !item.planId || !Number.isInteger(item.months) || item.months < 1 || item.months > 12)
    || new Set(list.map(item => item.planId)).size !== list.length || !Number.isFinite(expectedTotal)) throw new Error("اختر الباقات ومدة كل باقة من جديد");
  if (list.some(item => !planOfferedTo(cafe.id, item.planId))) throw new Error("الباقة غير متاحة");
  const supabase = await createClient();
  // As on the single path: an unpaid request gives way, after a card payment already made for it is settled
  const { data: open } = await supabase.from("subscription_payment_requests").select("id").eq("cafe_id", cafe.id).eq("status", "awaiting_receipt").limit(1).maybeSingle();
  if (open?.id) await cancelOwnerOpenRequest(open.id);
  const { error } = await supabase.rpc("create_subscription_checkout_for_brand", { p_cafe_id: cafe.id, p_items: list, p_expected_total: Math.round(expectedTotal * 100) / 100 });
  if (error) {
    const reasons: Record<string, string> = {
      ...bankQuoteErrors,
      "Quote changed": "تغيرت أسعار الباقات حدّث احتساب السعر ثم تابع",
      "An open request already exists": "لديك طلب اشتراك قيد المعالجة حدّث الصفحة لمتابعته",
      "Duration unavailable": "مدة إحدى الباقات غير متاحة اختر مدة أخرى",
      "Coupon single plan": "الكوبون يطبق عند اختيار باقة واحدة",
      "Duplicate plan": "كل باقة تضاف مرة واحدة",
      "One upgrade bundle": "اختر باقة ترقية واحدة",
      "Bundle covers plan": "باقة الترقية تشمل باقة أخرى في طلبك أزلها ثم تابع",
      "Nothing due": "رصيد باقاتك يغطي إحدى الباقات بالكامل اطلبها وحدها",
      "Invalid checkout": "اختر الباقات ومدة كل باقة من جديد",
      "Unauthorized": "انتهت جلسة الدخول سجّل الدخول إلى حساب المالك ثم حاول مجددًا",
      "Forbidden": "تعذر التحقق من ملكية الحساب سجّل الدخول إلى حساب المالك ثم حاول مجددًا",
    };
    console.error("[createOwnerSubscriptionCheckout]", { code: error.code, message: error.message });
    throw new Error(reasons[error.message] ?? "تعذر إنشاء طلب الاشتراك الآن حاول مجددًا أو تواصل مع الدعم");
  }
  return getOwnerSubscriptionRequests();
}

export async function submitOwnerBankReceipt(requestId: string, formData?: FormData) {
  const cafe = await requireOwnerCafeContext();
  if (cafe.role !== "owner" || !/^[0-9a-f-]{36}$/i.test(requestId)) throw new Error("طلب غير صالح");
  const supabase = await createClient();
  const { data: request, error: lookupError } = await supabase.from("subscription_payment_requests").select("id,status")
    .eq("id", requestId).eq("cafe_id", cafe.id).eq("status", "awaiting_receipt").maybeSingle();
  if (lookupError || !request) throw new Error("الطلب غير متاح لإرسال الإيصال");
  if (!formData) {
    const { error } = await supabase.rpc("submit_subscription_whatsapp_receipt", { p_request_id: requestId });
    if (error) throw new Error("تعذر إرسال الطلب للمراجعة");
  } else {
    const file = formData.get("receipt");
    if (!(file instanceof File) || file.size === 0 || file.size > 5 * 1024 * 1024) throw new Error("اختر إيصالًا بحد أقصى 5 ميجابايت");
    const bytes = Buffer.from(await file.arrayBuffer());
    const kind = bytes.subarray(0, 5).toString("ascii") === "%PDF-" ? "pdf"
      : bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff ? "jpg"
      : bytes.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10])) ? "png" : null;
    if (!kind) throw new Error("صيغة الإيصال غير مدعومة استخدم PDF أو JPG أو PNG");
    const storagePath = `${cafe.id}/${requestId}/${crypto.randomUUID()}.${kind}`;
    const { error: uploadError } = await supabase.storage.from("subscription-receipts").upload(storagePath, bytes, { contentType: kind === "pdf" ? "application/pdf" : kind === "jpg" ? "image/jpeg" : "image/png", upsert: false });
    if (uploadError) throw new Error("تعذر رفع الإيصال حاول مجددًا");
    const { error } = await supabase.rpc("attach_subscription_payment_receipt", { p_request_id: requestId, p_storage_path: storagePath });
    if (error) {
      await supabase.storage.from("subscription-receipts").remove([storagePath]);
      throw new Error("تعذر إرفاق الإيصال بالطلب حاول مجددًا");
    }
  }
  return getOwnerSubscriptionRequests();
}
