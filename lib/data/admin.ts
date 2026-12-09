import { z } from "zod";
import { cache } from "react";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { requirePlatformAdmin } from "@/lib/data/cafes";
import { makeMaintenanceAccountNumber } from "@/lib/platform/maintenance";
import type {
  PlatformCafe,
  PlatformCustomer,
  PlatformOperation,
  PlatformPlan,
  PlanDurationUnit,
} from "@/lib/platform/admin-data";
import {
  getPlatformFeatureDefinition,
  platformFeatureIds,
  type PlatformFeatureId,
} from "@/lib/platform/feature-registry";
import { normalizeAdminPlanFeatures } from "@/lib/platform/feature-access";
import { getCafeServiceAccess } from "@/lib/data/feature-entitlements";
import { getAdminBrandSubscriptionStates, getAdminBrandSubscriptionSummary } from "@/lib/data/admin-brand-subscriptions";
import type { BrandFeatureOverride } from "@/lib/platform/feature-access";
import type { SubscriptionPaymentRequest, SubscriptionRequestPage } from "@/lib/platform/subscription";
import { BUSINESS_CATEGORIES } from "@/lib/platform/business-categories";
import { mapAdminWhatsAppSummary, type AdminWhatsAppConnectionRow } from "@/lib/whatsapp/admin-sender-summary";
import { normalizeErpModules } from "@/lib/platform/erp-modules";
import { getAdminBrandLogos } from "@/lib/data/admin-brand-logos";
import { getAdminDirectoryRows } from "@/lib/data/admin-directory-rows";


function normalizeCafeStatus(status: unknown): PlatformCafe["status"] {
  return String(status) === "active" ? "نشط" : "موقوف";
}

function categoryLabel(category: unknown) {
  const id = String(category ?? "cafes_coffee");
  return BUSINESS_CATEGORIES.find((item) => item.id === id)?.label ?? id;
}

type BrandDirectoryMetrics = {
  cafe_id: string; products_count: number; offers_count: number; branches_count: number;
  customers_count: number; orders_count: number; experience_submissions_count: number;
  experience_rewards_count: number; loyalty_cards_count: number; loyalty_stamps_count: number; support_tickets_count: number; total_revenue: number;
};

async function getBrandDirectoryMetrics(supabase: Awaited<ReturnType<typeof createClient>>, cafeIds: string[]) {
  const metrics = new Map<string, BrandDirectoryMetrics>();
  // Bounded batches avoid a request storm as the directory grows.
  for (let offset = 0; offset < cafeIds.length; offset += 100) {
    const { data, error } = await supabase.rpc("admin_brand_directory_metrics_v2", { p_cafe_ids: cafeIds.slice(offset, offset + 100) });
    if (error) throw error;
    for (const row of (data ?? []) as BrandDirectoryMetrics[]) metrics.set(String(row.cafe_id), row);
  }
  return metrics;
}

/** Only called after requirePlatformAdmin; provider status is read from saved metadata */
async function getBrandDirectoryWhatsApp(cafeIds: string[]) {
  const connections = new Map<string, AdminWhatsAppConnectionRow | null>();
  if (!cafeIds.length) return connections;
  try {
    const admin = createAdminClient();
    for (let offset = 0; offset < cafeIds.length; offset += 100) {
      const ids = cafeIds.slice(offset, offset + 100);
      const { data, error } = await admin.from("brand_marketing_connections")
        .select("cafe_id,status,requested_phone,verified_phone,instance_id,transactional_requested_at,updated_at")
        .in("cafe_id", ids);
      if (error) continue;
      for (const id of ids) connections.set(id, null);
      for (const row of (data ?? []) as AdminWhatsAppConnectionRow[]) {
        if (ids.includes(row.cafe_id)) connections.set(row.cafe_id, row);
      }
    }
  } catch { /* An unavailable read must never be presented as a confirmed Branda sender */ }
  return connections;
}

const featureOverrideSchema = z.object({
  featureId: z.string().min(1).max(80),
  override: z.enum(["default", "enabled", "disabled"]),
});

export type CafeFeatureOverrideInput = z.infer<typeof featureOverrideSchema>;

function mapFeatureOverride(row: Record<string, unknown>): BrandFeatureOverride | null {
  const featureId = String(row.feature_id ?? "");
  if (!platformFeatureIds.includes(featureId as PlatformFeatureId)) return null;
  return {
    featureId: featureId as PlatformFeatureId,
    enabled: Boolean(row.enabled),
  };
}

export async function getCafeFeatureOverrides(cafeId: string): Promise<BrandFeatureOverride[]> {
  const admin = createAdminClient();
  const { data, error } = await admin
    .from("brand_feature_overrides")
    .select("feature_id, enabled")
    .eq("cafe_id", cafeId)
    .order("feature_id");

  if (error) throw error;
  return (data ?? [])
    .map((row) => mapFeatureOverride(row as Record<string, unknown>))
    .filter((row): row is BrandFeatureOverride => Boolean(row));
}

async function getCafeFeatureOverridesByCafeIds(cafeIds: string[]) {
  if (!cafeIds.length) return new Map<string, BrandFeatureOverride[]>();

  const admin = createAdminClient();
  const data: Record<string, unknown>[] = [];
  for (let batch = 0; batch < cafeIds.length; batch += 100) {
    for (let offset = 0; ; offset += 500) {
      const result = await admin.from("brand_feature_overrides").select("cafe_id, feature_id, enabled")
        .in("cafe_id", cafeIds.slice(batch, batch + 100)).order("cafe_id").order("feature_id").range(offset, offset + 499);
      if (result.error) throw result.error;
      data.push(...(result.data ?? []));
      if ((result.data?.length ?? 0) < 500) break;
    }
  }

  const map = new Map<string, BrandFeatureOverride[]>();
  for (const row of (data ?? []) as Record<string, unknown>[]) {
    const cafeId = String(row.cafe_id ?? "");
    const override = mapFeatureOverride(row);
    if (!cafeId || !override) continue;
    const list = map.get(cafeId) ?? [];
    list.push(override);
    map.set(cafeId, list);
  }
  return map;
}

export async function saveCafeFeatureOverrides(
  cafeId: string,
  overrides: CafeFeatureOverrideInput[]
): Promise<BrandFeatureOverride[]> {
  const user = await requirePlatformAdmin();
  const parsed = z.array(featureOverrideSchema).max(platformFeatureIds.length).parse(overrides);
  const admin = createAdminClient();

  const { data: cafe, error: cafeError } = await admin
    .from("cafes")
    .select("id")
    .eq("id", cafeId)
    .is("deleted_at", null)
    .maybeSingle();

  if (cafeError) throw cafeError;
  if (!cafe) throw new Error("العلامة التجارية غير موجودة");

  const unique = new Map<PlatformFeatureId, CafeFeatureOverrideInput["override"]>();
  for (const item of parsed) {
    const definition = getPlatformFeatureDefinition(item.featureId);
    if (!definition) throw new Error("ميزة غير معروفة");
    if (!definition.packageAssignable) {
      throw new Error("هذه الميزة لا تقبل تجاوزًا يدويًا");
    }
    if (item.override === "enabled" && definition.status === "hidden") {
      throw new Error("لا يمكن تفعيل ميزة غير متاحة يدويًا");
    }
    unique.set(definition.id, item.override);
  }

  const defaultFeatureIds = [...unique.entries()]
    .filter(([, override]) => override === "default")
    .map(([featureId]) => featureId);

  if (defaultFeatureIds.length) {
    const { error } = await admin
      .from("brand_feature_overrides")
      .delete()
      .eq("cafe_id", cafeId)
      .in("feature_id", defaultFeatureIds);
    if (error) throw error;
  }

  const rows = [...unique.entries()]
    .filter(([, override]) => override !== "default")
    .map(([featureId, override]) => ({
      cafe_id: cafeId,
      feature_id: featureId,
      enabled: override === "enabled",
      updated_by: user.id,
    }));

  if (rows.length) {
    const { error } = await admin
      .from("brand_feature_overrides")
      .upsert(rows, { onConflict: "cafe_id,feature_id" });
    if (error) throw error;
  }

  return getCafeFeatureOverrides(cafeId);
}


const planSchema = z.object({
  id: z.string().min(1).max(60).regex(/^[a-z0-9_-]+$/),
  name: z.string().trim().min(1).max(80),
  priceMonthly: z.number().nonnegative().max(1000000),
  offerEnabled: z.boolean(),
  annualDiscountPercent: z.number().min(0).max(100).optional(),
  offerPrice: z.number().nonnegative().max(1000000).optional(),
  durationUnit: z.enum(["day", "month", "year"]),
  durationCount: z.number().int().positive().max(365),
  description: z.string().trim().max(500),
  active: z.boolean(),
  isDefault: z.boolean(),
  features: z.array(z.string()).max(40),
  categoryId: z.string().trim().max(80).optional(),
  maxOrdersMonthly: z.number().int().nonnegative().nullable().optional(),
  maxProductsMonthly: z.number().int().nonnegative().nullable().optional(),
  maxBranches: z.number().int().nonnegative().nullable().optional(),
  trialDays: z.number().int().nonnegative().max(365).nullable().optional(),
  freeAfterTrial: z.boolean().optional(),
  offerLabel: z.string().trim().max(80).nullable().optional(),
  offerEndsAt: z.string().trim().max(40).nullable().optional(),
  durationOptions: z.array(z.number().int()).max(4).optional(),
  erpModules: z.array(z.string().max(40)).max(60).nullable().optional(),
});

function normalizePlanCategoryId(value: unknown) {
  return String(value || "cafes_coffee");
}

function mapDbPlan(row: Record<string, unknown>, defaultPlanIds?: Set<string>): PlatformPlan {
  return {
    id: String(row.id),
    name: String(row.name),
    priceMonthly: Number(row.price_sar ?? 0),
    offerEnabled: Boolean(row.offer_enabled),
    annualDiscountPercent: Number(row.annual_discount_percent ?? 0),
    offerPrice: row.offer_price_sar == null ? undefined : Number(row.offer_price_sar),
    offerLabel: row.offer_label ? String(row.offer_label) : null,
    offerEndsAt: row.offer_ends_at ? String(row.offer_ends_at).slice(0, 10) : null,
    durationOptions: Array.isArray(row.duration_options) ? (row.duration_options as number[]).map(Number).filter((item) => [1, 3].includes(item)) : [1, 3],
    durationUnit: String(row.duration_unit ?? "month") as PlanDurationUnit,
    durationCount: Number(row.duration_count ?? 1),
    description: String(row.description ?? ""),
    active: Boolean(row.active),
    isDefault: defaultPlanIds?.has(String(row.id)) ?? false,
    isUpgradeBundle: Boolean(row.is_upgrade_bundle),
    features: Array.isArray(row.features) ? (row.features as PlatformPlan["features"]) : [],
    erpModules: normalizeErpModules(row.erp_modules),
    categoryId: normalizePlanCategoryId(row.category_id),
    maxOrdersMonthly: row.max_orders_monthly == null ? null : Number(row.max_orders_monthly),
    maxProductsMonthly: null,
    maxBranches: row.max_branches == null ? null : Number(row.max_branches),
    trialDays: row.trial_days == null ? null : Number(row.trial_days),
    freeAfterTrial: Boolean(row.free_after_trial),
  };
}

export const getPlatformPlans = cache(async (): Promise<PlatformPlan[]> => {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("platform_plans")
    .select("*")
    .eq("active", true)
    .order("sort_order");

  if (error) throw error;
  return (data ?? []).map((row) => mapDbPlan(row));
});

export async function getAdminPlatformPlans(): Promise<PlatformPlan[]> {
  await requirePlatformAdmin();
  const supabase = await createClient();

  const [{ data: plans, error }, { data: settings, error: settingsError }] = await Promise.all([
    supabase.from("platform_plans").select("*").order("sort_order"),
    supabase.from("platform_settings").select("default_plan_id").eq("id", "default").single(),
  ]);

  if (error) throw error;
  if (settingsError) throw settingsError;

  const defaultPlanIds = new Set<string>();
  if (settings.default_plan_id) defaultPlanIds.add(String(settings.default_plan_id));

  try {
    const admin = createAdminClient();
    const { data: categoryDefaults, error: defaultsError } = await admin
      .from("category_default_plans")
      .select("default_plan_id");

    if (defaultsError && defaultsError.code !== "42P01") throw defaultsError;
    for (const row of categoryDefaults ?? []) {
      if (row.default_plan_id) defaultPlanIds.add(String(row.default_plan_id));
    }
  } catch (error) {
    if ((error as { code?: string })?.code !== "42P01") throw error;
  }

  return (plans ?? []).map((row) => mapDbPlan(row, defaultPlanIds));
}

export async function getOwnerActivePlanId(): Promise<string> {
  const { requireOwnerCafeContext } = await import("@/lib/data/cafes");
  const cafe = await requireOwnerCafeContext();
  return (await getCafeServiceAccess(cafe.id)).planId;
}

export async function deletePlatformPlan(planId: string): Promise<string> {
  await requirePlatformAdmin();
  const id = planSchema.shape.id.parse(planId);
  if (id === "owner_trial_7d") {
    throw new Error("لا يمكن حذف باقة التجربة المخصصة للحسابات الجديدة");
  }

  const plans = await getAdminPlatformPlans();
  const target = plans.find((plan) => plan.id === id);
  // A retry after a lost response is safe when the row is already absent.
  if (!target) return id;
  if (target.isDefault) {
    throw new Error("لا يمكن حذف الباقة الأساسية عيّن باقة بديلة واحفظ التعديلات أولًا");
  }

  // Use the administrator's session so RLS and the audit trigger still apply.
  // Existing foreign keys also protect subscriptions, payments and defaults
  // if another request creates a reference after the check above.
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("platform_plans")
    .delete()
    .eq("id", id)
    .select("id");

  if (error?.code === "23503") {
    throw new Error("لا يمكن حذف الباقة لأنها مرتبطة باشتراكات أو طلبات دفع أو إعدادات أساسية");
  }
  if (error) throw error;
  if (data?.length !== 1 || data[0].id !== id) {
    throw new Error("لم يتم تأكيد حذف الباقة حدّث الصفحة ثم حاول مجددًا");
  }
  return id;
}

export async function savePlatformPlans(plans: PlatformPlan[]) {
  await requirePlatformAdmin();

  const parsed = z.array(planSchema).min(1).max(30).parse(plans).map(plan => ({
    ...plan,
    maxProductsMonthly: null,
    offerEnabled: false,
    freeAfterTrial: false,
    durationUnit: plan.priceMonthly > 0 ? "month" as const : (plan.trialDays ?? 0) > 0 ? "day" as const : plan.durationUnit,
    durationCount: plan.priceMonthly > 0 ? 1 : (plan.trialDays ?? 0) > 0 ? plan.trialDays! : plan.durationCount,
    durationOptions: [1, 3],
    annualDiscountPercent: plan.annualDiscountPercent,
    features: normalizeAdminPlanFeatures(plan.features),
  }));
  const defaults = parsed.filter((plan) => plan.isDefault && plan.active);
  if (parsed.some((plan) => plan.id === "finance" && plan.active && plan.priceMonthly <= 0)) {
    throw new Error("حدد سعر باقة برندة المالية قبل تفعيل الاشتراك فيها");
  }
  if (defaults.length < 1) {
    throw new Error("حدد باقة أساسية مفعلة واحدة على الأقل");
  }

  const defaultCategories = new Set<string>();
  for (const plan of defaults) {
    if (!plan.trialDays || plan.trialDays < 1) {
      throw new Error("حدد أيام التجربة للباقة الأساسية من يوم إلى 365 يومًا");
    }
    const categoryId = normalizePlanCategoryId(plan.categoryId);
    if (defaultCategories.has(categoryId)) {
      throw new Error("حدد باقة أساسية واحدة فقط لكل تصنيف");
    }
    defaultCategories.add(categoryId);
  }

  const supabase = await createClient();

  for (const plan of parsed) {
    const { error } = await supabase.rpc("admin_save_platform_plan", {
      p_id: plan.id,
      p_name: plan.name,
      p_price_sar: plan.priceMonthly,
      p_offer_enabled: plan.offerEnabled,
      p_offer_price_sar: plan.offerEnabled ? (plan.offerPrice ?? null) : null,
      p_duration_unit: plan.durationUnit,
      p_duration_count: plan.durationCount,
      p_description: plan.description,
      p_features: plan.features,
      p_active: plan.active,
      p_is_default: plan.isDefault,
      p_category_id: plan.categoryId ?? null,
      p_max_orders_monthly: plan.maxOrdersMonthly ?? null,
      p_max_products_monthly: plan.maxProductsMonthly ?? null,
      p_max_branches: plan.maxBranches ?? null,
      p_trial_days: plan.trialDays ?? null,
      p_free_after_trial: plan.freeAfterTrial ?? false,
    });

    const admin = createAdminClient();
    const normalizedDurationOptions = Array.from(new Set((plan.durationOptions?.length ? plan.durationOptions : [1, 3]).map(Number))).filter((item) => [1, 3].includes(item));
    const extraPayload = {
      annual_discount_percent: plan.annualDiscountPercent ?? 0,
      offer_label: plan.offerLabel || null,
      offer_ends_at: plan.offerEndsAt || null,
      duration_options: normalizedDurationOptions.length ? normalizedDurationOptions : [1, 3],
      erp_modules: normalizeErpModules(plan.erpModules),
    };

    if (error) {
      const { error: directError } = await admin
        .from("platform_plans")
        .upsert({
          id: plan.id,
          name: plan.name,
          price_sar: plan.priceMonthly,
          offer_enabled: plan.offerEnabled,
          offer_price_sar: plan.offerEnabled ? (plan.offerPrice ?? null) : null,
          duration_unit: plan.durationUnit,
          duration_count: plan.durationCount,
          description: plan.description,
          features: plan.features,
          active: plan.active,
          category_id: plan.categoryId ?? null,
          max_orders_monthly: plan.maxOrdersMonthly ?? null,
          max_products_monthly: plan.maxProductsMonthly ?? null,
          max_branches: plan.maxBranches ?? null,
          trial_days: plan.trialDays ?? null,
          free_after_trial: plan.freeAfterTrial ?? false,
          ...extraPayload,
        }, { onConflict: "id" });
      if (directError) throw directError;
    } else {
      const { error: extraError } = await admin.from("platform_plans").update(extraPayload).eq("id", plan.id);
      if (extraError) throw extraError;
    }
  }

  const admin = createAdminClient();
  for (const plan of defaults) {
    const { error } = await admin
      .from("category_default_plans")
      .upsert(
        {
          category_id: normalizePlanCategoryId(plan.categoryId),
          default_plan_id: plan.id,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "category_id" }
      );

    if (error && error.code !== "42P01") throw error;
  }

  if (defaults.some((plan) => normalizePlanCategoryId(plan.categoryId) === "cafes_coffee")) {
    const cafeDefault = defaults.find((plan) => normalizePlanCategoryId(plan.categoryId) === "cafes_coffee");
    if (cafeDefault) {
      await admin.from("platform_settings").update({ default_plan_id: cafeDefault.id }).eq("id", "default");
    }
  }
}

function mapRequest(row: Record<string, unknown>): SubscriptionPaymentRequest {
  const cafe = row.cafes as { name?: string; slug?: string; cafe_settings?: { owner_name?: string; owner_email?: string; owner_phone?: string } | { owner_name?: string; owner_email?: string; owner_phone?: string }[] } | null;
  const settings = Array.isArray(cafe?.cafe_settings) ? cafe.cafe_settings[0] : cafe?.cafe_settings;
  const branch = row.branches as { name?: string } | null;
  return {
    id: String(row.id),
    cafeId: String(row.cafe_id),
    cafeName: cafe?.name ?? "",
    cafeSlug: cafe?.slug,
    ownerName: settings?.owner_name,
    ownerEmail: settings?.owner_email,
    ownerPhone: settings?.owner_phone,
    planId: String(row.plan_id),
    planName: String(row.plan_name),
    baseAmount: Number(row.base_amount_sar),
    couponCode: row.coupon_code_snapshot ? String(row.coupon_code_snapshot) : undefined,
    amount: Number(row.amount_sar),
    upgradeCreditAmount: Number(row.upgrade_credit_amount_sar ?? 0),
    upgradeCredits: Array.isArray(row.upgrade_credit_snapshot) ? row.upgrade_credit_snapshot as NonNullable<SubscriptionPaymentRequest["upgradeCredits"]> : [],
    extendedDays: Number(row.upgrade_extension_seconds ?? 0) / 86400,
    durationUnit: String(row.duration_unit) as PlanDurationUnit,
    durationCount: Number(row.duration_count),
    paymentMethod: row.payment_method as SubscriptionPaymentRequest["paymentMethod"],
    branchId: row.branch_id ? String(row.branch_id) : undefined,
    branchName: branch?.name,
    receiptStoragePath: row.receipt_storage_path ? String(row.receipt_storage_path) : undefined,
    receiptChannel: row.receipt_channel === "whatsapp" ? "whatsapp" : "upload",
    status: row.status as SubscriptionPaymentRequest["status"],
    createdAt: String(row.created_at),
    adminResponse: row.admin_response ? String(row.admin_response) : undefined,
  };
}

export async function getAdminSubscriptionRequests(): Promise<SubscriptionPaymentRequest[]> {
  await requirePlatformAdmin();
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("subscription_payment_requests")
    .select("*, cafes(name)")
    .order("created_at", { ascending: false })
    .limit(50);

  if (error) throw error;
  return signSubscriptionReceipts(supabase, (data ?? []).map(mapRequest));
}

async function signSubscriptionReceipts(supabase: Awaited<ReturnType<typeof createClient>>, requests: SubscriptionPaymentRequest[]) {
  const paths = requests.flatMap(request => request.receiptStoragePath?.startsWith(`${request.cafeId}/${request.id}/`) && !request.receiptStoragePath.includes("..") ? [request.receiptStoragePath] : []);
  if (!paths.length) return requests;
  const signed = await supabase.storage.from("subscription-receipts").createSignedUrls(paths, 300);
  if (signed.error) return requests;
  const urls = new Map((signed.data ?? []).filter(row => !row.error).map(row => [row.path, row.signedUrl]));
  return requests.map(request => ({ ...request, receiptUrl: urls.get(request.receiptStoragePath ?? "") ?? undefined }));
}

export async function getAdminSubscriptionRequestPage(input: unknown = {}): Promise<SubscriptionRequestPage> {
  await requirePlatformAdmin();
  const { page, filter } = z.object({
    page: z.number().int().min(0).max(100000).default(0),
    filter: z.enum(["pending_review", "awaiting_receipt", "approved", "closed", "all"]).default("pending_review"),
  }).parse(input);
  const pageSize = 20;
  const supabase = await createClient();
  let query = supabase.from("subscription_payment_requests")
    .select("*, cafes(name,slug,cafe_settings(owner_name,owner_email,owner_phone))", { count: "exact" })
    .order("created_at", { ascending: false }).order("id", { ascending: false });
  if (filter === "closed") query = query.in("status", ["rejected", "cancelled"]);
  else if (filter !== "all") query = query.eq("status", filter);
  const { data, error, count } = await query.range(page * pageSize, (page + 1) * pageSize - 1);
  if (error) throw error;
  if (page > 0 && page * pageSize >= (count ?? 0)) {
    return getAdminSubscriptionRequestPage({ page: Math.max(0, Math.ceil((count ?? 0) / pageSize) - 1), filter });
  }
  return { requests: await signSubscriptionReceipts(supabase, (data ?? []).map(mapRequest)), total: count ?? 0, page, pageSize, filter };
}

export async function approveSubscriptionRequest(requestId: string) {
  await requirePlatformAdmin();
  const supabase = await createClient();
  const { error } = await supabase.rpc("admin_approve_subscription_request", {
    p_request_id: requestId,
  });
  if (error) throw error;
}

export async function rejectSubscriptionRequest(requestId: string, response: string) {
  await requirePlatformAdmin();
  const supabase = await createClient();
  const { error } = await supabase.rpc("admin_reject_subscription_request", {
    p_request_id: requestId,
    p_response: response.trim() || "تم رفض طلب الاشتراك",
  });
  if (error) throw error;
}

export async function getAdminCafes(cafeIdFilter?: string): Promise<PlatformCafe[]> {
  await requirePlatformAdmin();
  const supabase = await createClient();

  const [rows, onboarding, approvals] = await Promise.all([
    getAdminDirectoryRows(supabase, cafeIdFilter), supabase.rpc("admin_brand_onboarding_status"),
    supabase.rpc("admin_pending_signup_cafes", { p_cafe_id: cafeIdFilter ?? null }),
  ]);
  if (approvals.error || !Array.isArray(approvals.data)) throw new Error("تعذر تحميل حالة تفعيل الحسابات");
  const pendingIds = new Set<string>(approvals.data);
  if (onboarding.error) throw onboarding.error;
  const deliveryByCafe = new Map<string, PlatformCafe["ownerDelivery"]>(
    (Array.isArray(onboarding.data) ? onboarding.data : []).map((row: { cafeId: string } & NonNullable<PlatformCafe["ownerDelivery"]>) => [row.cafeId, { state: row.state, sentAt: row.sentAt, detailsReady: row.detailsReady, passwordReady: row.passwordReady }]),
  );

  const cafeIds = rows.map((row) => String(row.id)).filter(Boolean);
  const [featureOverridesByCafeId, subscriptionStates, metricsByCafeId, cancellations, whatsAppByCafeId, logosByCafeId] = await Promise.all([
    getCafeFeatureOverridesByCafeIds(cafeIds),
    getAdminBrandSubscriptionStates(cafeIds),
    getBrandDirectoryMetrics(supabase, cafeIds),
    (async () => {
      const data: Array<{ cafe_id: string; actor_id: string; actor_name: string; cancelled_at: string; origin: string; reason: string }> = [];
      for (let offset = 0; offset < cafeIds.length; offset += 100) {
        const result = await supabase.from("brand_account_cancellations").select("cafe_id,actor_id,actor_name,cancelled_at,origin,reason").in("cafe_id", cafeIds.slice(offset, offset + 100));
        if (result.error) throw result.error;
        data.push(...(result.data ?? []));
      }
      return data;
    })(),
    getBrandDirectoryWhatsApp(cafeIds),
    getAdminBrandLogos(supabase, rows),
  ]);
  const cancellationByCafe = new Map(cancellations.map(row => [row.cafe_id, { actorId: row.actor_id, actorName: row.actor_name, cancelledAt: row.cancelled_at, origin: "user" as const, reason: row.reason }]));

  return Promise.all(
    rows.map(async (row) => {
      const cafeId = String(row.id);
      const slug = String(row.slug);
      const settings = row.cafe_settings as Record<string, unknown> | null;
      const subscription = subscriptionStates.get(cafeId);
      if (!subscription) throw new Error("تعذر قراءة باقات العلامة حدّث الصفحة");

      const ownerMember = Array.isArray(row.cafe_members)
        ? (row.cafe_members as Record<string, unknown>[]).find(
            (item) => String(item.role) === "owner"
          )
        : null;
      const ownerProfile = ownerMember?.profiles as Record<string, unknown> | null | undefined;

      const metrics = metricsByCafeId.get(cafeId);
      if (!metrics) throw new Error("Brand directory metrics unavailable");
      const productsCount = Number(metrics.products_count);
      const offersCount = Number(metrics.offers_count);
      const branchesCount = Number(metrics.branches_count);
      const customersCount = Number(metrics.customers_count);
      const ordersCount = Number(metrics.orders_count);
      const experienceSubmissionsCount = Number(metrics.experience_submissions_count);
      const experienceRewardsCount = Number(metrics.experience_rewards_count);
      const loyaltyCardsCount = Number(metrics.loyalty_cards_count);
      const supportTicketsCount = Number(metrics.support_tickets_count);
      const totalRevenue = Number(metrics.total_revenue);

      return {
        id: cafeId,
        signupPending: pendingIds.has(cafeId),
        ownerUserId: row.owner_user_id ? String(row.owner_user_id) : undefined,
        slug,
        name: String(row.name ?? ""),
        nameEn: String(row.name_en ?? ""),
        businessCategory: String(row.business_category ?? "cafes_coffee"),
        businessCategoryLabel: row.business_category === "other" ? String(row.business_category_custom_name || "غير ذلك") : categoryLabel(row.business_category),
        ownerName: String(settings?.owner_name ?? ownerProfile?.full_name ?? ""),
        ownerEmail: String(settings?.owner_email ?? ownerProfile?.email ?? ""),
        ownerPhone: String(settings?.owner_phone ?? ""),
        phoneCountry: (row.phone_country ?? "SA") as import("@/lib/auth/brand-phone").BrandPhoneCountry,
        ownerDelivery: deliveryByCafe.get(cafeId),
        ownerLoginEmail: String(ownerProfile?.email ?? settings?.owner_email ?? ""),
        passwordAccessNote: "لا يمكن عرض كلمة المرور الأصلية؛ استخدم رابط إعادة التعيين أو تحديثها من لوحة الصيانة الآمنة",
        maintenanceAccountNumber: makeMaintenanceAccountNumber(cafeId, slug),
        logoUrl: logosByCafeId.get(cafeId)?.url ?? "",
        logoAssetId: logosByCafeId.get(cafeId)?.path,
        description: settings?.description ? String(settings.description) : undefined,
        instagram: settings?.instagram ? String(settings.instagram) : undefined,
        whatsapp: settings?.whatsapp ? String(settings.whatsapp) : undefined,
        whatsappSender: mapAdminWhatsAppSummary(cafeId, whatsAppByCafeId.get(cafeId), cancellationByCafe.has(cafeId) || !["active", "published"].includes(String(row.status))),
        taxNumber: settings?.tax_number ? String(settings.tax_number) : undefined,
        commercialRegister: settings?.commercial_register ? String(settings.commercial_register) : undefined,
        maroofCertificate: settings?.maroof_certificate ? String(settings.maroof_certificate) : undefined,
        ...subscription,
        status: cancellationByCafe.has(cafeId) ? "ملغى بطلب المستخدم" as const : normalizeCafeStatus(row.status),
        cancellation: cancellationByCafe.get(cafeId),
        totalRevenue,
        totalOrders: ordersCount,
        customersCount,
        productsCount,
        offersCount,
        branchesCount,
        experienceSubmissionsCount,
        experienceRewardsCount,
        loyaltyCardsCount,
        loyaltyStampsCount: Number(metrics.loyalty_stamps_count),
        supportTicketsCount,
        createdAt: String(row.created_at).slice(0, 10),
        publicUrl: `/c/${slug}`,
        customDomain: settings?.custom_domain as string | undefined,
        customDomainStatus: settings?.domain_status as PlatformCafe["customDomainStatus"],
        purchasedDomain: settings?.purchased_domain as string | undefined,
        purchasedDomainStatus: settings?.purchased_domain_status as PlatformCafe["purchasedDomainStatus"],
        purchasedDomainCreatedAt: settings?.purchased_domain_created_at
          ? String(settings.purchased_domain_created_at).slice(0, 10)
          : undefined,
        purchasedDomainConnectedAt: settings?.purchased_domain_connected_at
          ? String(settings.purchased_domain_connected_at).slice(0, 10)
          : undefined,
        featureOverrides: featureOverridesByCafeId.get(cafeId) ?? [],
      };
    })
  );
}

export async function getAdminCustomers(): Promise<PlatformCustomer[]> {
  await requirePlatformAdmin();
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("customer_profiles")
    .select("*, cafes(name, id)")
    .order("created_at", { ascending: false });
  if (error) throw error;
  return (data ?? []).map((row) => {
    const cafe = row.cafes as unknown as { name: string; id: string } | null;
    return {
      id: String(row.id),
      fullName: String(row.full_name),
      phone: String(row.phone),
      email: row.email ? String(row.email) : undefined,
      cafeId: cafe?.id ?? "",
      cafeName: cafe?.name ?? "",
      status: "نشط",
      totalSpent: 0,
      loyaltyPoints: 0,
      createdAt: String(row.created_at).slice(0, 10),
    };
  });
}

export async function getAdminOperations(): Promise<PlatformOperation[]> {
  await requirePlatformAdmin();
  const supabase = await createClient();
  const { data: orders } = await supabase
    .from("orders")
    .select("id, total, status, customer_name, created_at, cafes(name, id)")
    .order("created_at", { ascending: false })
    .limit(50);
  const operations: PlatformOperation[] = [];
  for (const row of orders ?? []) {
    const cafe = row.cafes as unknown as { name: string; id: string };
    operations.push({ id: String(row.id), cafeId: cafe.id, cafeName: cafe.name, customerName: String(row.customer_name), type: "طلب", title: `طلب ${row.id}`, amount: Number(row.total), status: String(row.status), createdAt: String(row.created_at).slice(0, 10) });
  }
  return operations.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function updateCafePlan(cafeId: string, planId: string) {
  await requirePlatformAdmin();
  z.string().uuid().parse(cafeId);
  planSchema.shape.id.parse(planId);
  const supabase = await createClient();
  const { error } = await supabase.rpc("admin_assign_plan_without_payment", {
    p_cafe_id: cafeId,
    p_plan_id: planId,
  });

  // Never turn a rejected atomic assignment into a service-role, unbounded grant.
  if (error) throw error;
}

export async function updateCafeStatus(cafeId: string, active: boolean) {
  await requirePlatformAdmin();
  const supabase = await createClient();
  const { error } = await supabase.from("cafes").update({ status: active ? "active" : "suspended" }).eq("id", cafeId);
  if (error) throw error;
}

export async function getAdminCafeSubscriptionSummary(cafeId: string) {
  return getAdminBrandSubscriptionSummary(cafeId);
}
