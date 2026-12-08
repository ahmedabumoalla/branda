import "server-only";
import { cache } from "react";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { getCafeBySlug, requireOwnerCafeContext } from "@/lib/data/cafes";
import { getPublicCafeSettings } from "@/lib/data/settings";
import { getPublicCafeFeatureCodesBySlug, getOwnerFeatureCodes } from "@/lib/data/feature-entitlements";
import { featureCodesAllow } from "@/lib/platform/feature-gates";
import { getPublicLoyaltyProgramBySlug, getLoyaltyCardViewByCode, getCustomerLoyaltyCardViewForProfile, type CustomerLoyaltyCardView } from "@/lib/data/loyalty-cards";
import { getLoyaltyCustomerProfile } from "@/lib/auth/rast-loyalty-session";
import { requireCashierPermission } from "@/lib/data/cashier";
import { assertRastLoyaltyEntitlement } from "@/lib/data/rast-loyalty-access";
import { createBarndaksaQrPayload, parseBarndaksaQrPayload } from "@/lib/loyalty/secure-qr-payload";
import { getCustomerRewardInstances } from "@/lib/data/customer-rewards";
import { defaultLoyaltyExperience, type LoyaltyExperienceInput } from "@/lib/loyalty/experience-types";
import { resolveBranchGoogleMapsUrl } from "@/lib/maps/resolve-branch-location";
import type { WalletMember } from "@/lib/wallet/types";
import { couponsOpenFor } from "@/lib/coupons/access";
import { standaloneLogoVariant } from "@/lib/menu/logo-variants";
import { TRIPLE_C_SLUG, tripleCDisplayName } from "@/lib/loyalty/triple-c-card";
import { getLoyaltyBrandAppearance } from "@/lib/data/loyalty-identity";
import { loadPublicLoyaltyBrandSnapshot } from "@/lib/data/loyalty-brand-snapshot";
import { resolvePublishedStoragePathToUrl, storageBucketForLogo } from "@/lib/storage/resolve-storage-url";
import { isCashierLoyaltyCode, isLoyaltyDisplayNumber, normalizeLoyaltyDigits } from "@/lib/loyalty/read-identifier";
import { loadWalletBranchLocations } from "@/lib/data/wallet-branch-locations";
import { getNearbySchedule } from "@/lib/data/nearby-schedule";
import { scheduledNearbyMessage } from "@/lib/loyalty/nearby-schedule";
import { getLoyaltyBranch } from "@/lib/data/loyalty-branches";
import { branchIdentity, branchProgram } from "@/lib/loyalty/branch-appearance";
import { canChooseCutleryStamp, stampStyles } from "@/lib/loyalty/stamp-style";
import { getBrandCurrency } from "@/lib/data/brand-currency";
import { getBrandDisplayLanguage, getBrandLanguage } from "@/lib/data/brand-language";

export async function getLoyaltyExperience(cafeId: string) {
  const [{ data, error }, { data: category }, frontOffer] = await Promise.all([
    createAdminClient().from("cafe_loyalty_experience")
      .select("reward_validity_days,reward_kind,reward_discount_percent,nearby_message,branch_latitude,branch_longitude,offer_title,offer_body,offer_updated_at,updated_at").eq("cafe_id", cafeId).maybeSingle(),
    createAdminClient().from("cafes").select("business_category").eq("id", cafeId).maybeSingle(),
    createAdminClient().from("cafe_wallet_front_offers").select("offer").eq("cafe_id", cafeId).maybeSingle(),
  ]);
  if (error || frontOffer.error) throw new Error("إعدادات تجربة الولاء تحتاج إكمال تهيئة قاعدة البيانات");
  const nearbyDefault = category?.business_category === "hair_salons" ? "قريب منّا؟ حان وقت العناية بإطلالتك يسعدنا نشوفك" : defaultLoyaltyExperience.nearbyMessage;
  const offer = String(frontOffer.data?.offer ?? "");
  return data ? {
    frontOffer: offer,
    rewardValidityDays: Number(data.reward_validity_days), nearbyMessage: String(data.nearby_message === defaultLoyaltyExperience.nearbyMessage ? nearbyDefault : data.nearby_message),
    rewardKind: data.reward_kind as "product" | "discount" | "custom",
    rewardDiscountPercent: data.reward_discount_percent == null ? null : Number(data.reward_discount_percent),
    latitude: data.branch_latitude == null ? null : Number(data.branch_latitude),
    longitude: data.branch_longitude == null ? null : Number(data.branch_longitude),
    offerTitle: String(data.offer_title ?? ""), offerBody: String(data.offer_body ?? ""),
    offerUpdatedAt: data.offer_updated_at ? String(data.offer_updated_at) : null,
    updatedAt: String(data.updated_at),
  } : { ...defaultLoyaltyExperience, frontOffer: offer, nearbyMessage: nearbyDefault };
}

// Share public identity reads only within this render request, never across sessions.
export const getLoyaltyBrand = cache(async (slug: string) => {
  const snapshot = await loadPublicLoyaltyBrandSnapshot(slug);
  if (snapshot !== "session") return snapshot;
  // The snapshot exposes no private brand fields. Preserve the existing owner
  // and maintenance preview through the caller's authenticated RLS visibility.
  const features = await getPublicCafeFeatureCodesBySlug(slug);
  if (!featureCodesAllow(features, "loyalty")) return null;
  const [cafe, program, settings] = await Promise.all([
    getCafeBySlug(slug), getPublicLoyaltyProgramBySlug(slug), getPublicCafeSettings(slug),
  ]);
  if (!cafe || !program) return null;
  const appearance = await getLoyaltyBrandAppearance(cafe.id, slug);
  const source = settings?.logoAssetId || settings?.logoDataUrl || appearance.logoPath || appearance.logoUrl;
  const logoUrl = standaloneLogoVariant(cafe.id, source)
    || settings?.logoDataUrl
    || (appearance.logoPath ? await resolvePublishedStoragePathToUrl(storageBucketForLogo(), appearance.logoPath) : appearance.logoUrl)
    || (slug === "rast" ? "/menu-logos/kawakib-transparent-20261008.png" : null);
  return { cafeId: String(cafe.id), identity: { businessCategory: appearance.businessCategory, slug: String(cafe.slug), name: tripleCDisplayName(cafe.slug, String(cafe.name)), nameEn: String(cafe.name_en || (cafe.slug === TRIPLE_C_SLUG ? "TRIPLE C" : "")), logoUrl, logoDisplayUrl: logoUrl ? `/api/wallet/brand/${encodeURIComponent(slug)}/logo?v=brand-stamps-v1` : null, ...(slug === "rast" && !program.autoLogo ? {} : { cardBackground: program.cardBackground, cardForeground: program.cardForeground, cardAccent: program.cardAccent }) }, program };
});

export async function getLoyaltyMembership(slug: string, branchId?: string) {
  const brand = await getLoyaltyBrand(slug);
  if (!brand || !brand.program.enabled) return null;
  const profile = await getLoyaltyCustomerProfile(slug);
  if (!profile) return null;
  const [view, rewards] = await Promise.all([
    getCustomerLoyaltyCardViewForProfile(slug, String(profile.id), branchId),
    getCustomerRewardInstances(slug, String(profile.id)),
  ]);
  if (!view) return null;
  const availableRewards = rewards
    .filter((reward) => reward.loyaltyCardId === view.card.id && reward.sourceType === "loyalty" && reward.status === "available" && (!reward.expiresAt || Date.parse(reward.expiresAt) > Date.now()))
    .map((reward) => ({ ...reward, qrPayload: createBarndaksaQrPayload("customer-reward", reward.rewardCode) }));
  const branch = view.card.branchId ? await getLoyaltyBranch(view.card.cafeId, view.card.branchId, true) : null;
  return { ...view, identity: branch ? branchIdentity(brand.identity, branch) : brand.identity, ...(branch ? { program: branchProgram(view.program, branch), cafeName: branch.name } : {}), card: { ...view.card, availableRewards: availableRewards.length }, rewards: availableRewards, loadedAt: Date.now() };
}

// Only trusted wallet webservice callers may use this privileged snapshot.
export async function loadWalletMemberByCode(cardCode: string): Promise<WalletMember | null> {
  const view = await getLoyaltyCardViewByCode(cardCode);
  return view ? loadWalletMemberFromView(view) : null;
}

// Internal only: callers must obtain a fresh view and complete their access guard first.
async function loadWalletMemberFromView(view: CustomerLoyaltyCardView): Promise<WalletMember | null> {
  if (!view || !view.program.enabled) return null;
  const [brand, experience, branchLocations, { count, error }, nearbySchedule, currency, defaultLanguage, displayLanguage, coupons] = await Promise.all([
    getLoyaltyBrand(view.cafeSlug),
    getLoyaltyExperience(view.card.cafeId),
    loadWalletBranchLocations(view.card.cafeId),
    createAdminClient().from("customer_reward_instances").select("id", { count: "exact", head: true })
      .eq("cafe_id", view.card.cafeId).eq("loyalty_card_id", view.card.id).eq("status", "available")
      .or(`expires_at.is.null,expires_at.gt.${new Date().toISOString()}`),
    getNearbySchedule(view.card.cafeId),
    getBrandCurrency(view.card.cafeId),
    getBrandLanguage(view.card.cafeId),
    getBrandDisplayLanguage(view.card.cafeId),
    // Prepaid coupons ride on the same card for the brands that sell packages
    couponsOpenFor(view.card.cafeId).then(open => open ? Promise.resolve(createAdminClient().rpc("coupon_card_summary", { p_card: view.card.id })).then(({ data }) => (data ?? null) as WalletMember["coupons"]).catch(() => null) : null),
  ]);
  if (!brand) return null;
  if (error) throw new Error("تعذر تحديث مكافآت البطاقة");
  const periodMessage = scheduledNearbyMessage(nearbySchedule);
  const scheduledLocations = periodMessage === null ? branchLocations : branchLocations?.map(location => ({ ...location, nearbyMessage: periodMessage }));
  if (view.card.branchId) {
    const branch = await getLoyaltyBranch(view.card.cafeId, view.card.branchId, true);
    if (!branch) return null;
    return { ...view, currency, defaultLanguage, displayLanguage, coupons, cafeName: branch.name, branchId: branch.id, bannerUrl: branch.banner, program: branchProgram(view.program, branch),
      card: { ...view.card, availableRewards: count ?? 0 }, logoUrl: branch.logo || brand.identity.logoUrl,
      experience: { ...experience, nearbyMessage: periodMessage ?? branch.nearbyMessage, latitude: branch.latitude, longitude: branch.longitude },
      branchLocations: scheduledLocations };
  }
  return { ...view, currency, defaultLanguage, displayLanguage, coupons, cafeName: tripleCDisplayName(view.cafeSlug, view.cafeName), cafeNameEn: brand.identity.nameEn, card: { ...view.card, availableRewards: count ?? 0 }, logoUrl: brand.identity.logoUrl,
    experience: periodMessage === null ? experience : { ...experience, nearbyMessage: periodMessage }, branchLocations: scheduledLocations };
}

export async function getBranchLoyaltyBrand(slug: string, branchId?: string | null, issuedCard = false) {
  const brand = await getLoyaltyBrand(slug);
  if (!brand || !branchId) return brand;
  const branch = await getLoyaltyBranch(brand.cafeId, branchId, issuedCard);
  return branch ? { ...brand, identity: branchIdentity(brand.identity, branch), program: branchProgram(brand.program, branch) } : null;
}

export async function getAuthorizedWalletMember(cardCode: string) {
  const code = z.string().trim().min(4).max(100).parse(cardCode);
  const view = await getLoyaltyCardViewByCode(code);
  if (!view) return null;
  const profile = await getLoyaltyCustomerProfile(view.cafeSlug);
  if (!profile) return null;
  const { data, error } = await createAdminClient().from("loyalty_cards").select("id")
    .eq("id", view.card.id).eq("cafe_id", view.card.cafeId).eq("customer_profile_id", profile.id).eq("status", "active").maybeSingle();
  if (error || !data) return null;
  return loadWalletMemberFromView(view);
}

const experienceSchema = z.object({
  rewardKind: z.enum(["product", "discount", "custom"]).default("custom"),
  rewardDiscountPercent: z.number().int().min(1).max(100).nullable().optional().default(null),
  rewardValidityDays: z.number().int().min(1).max(365), nearbyMessage: z.string().trim().min(2).max(240),
  latitude: z.number().min(-90).max(90).nullable(), longitude: z.number().min(-180).max(180).nullable(),
}).refine((value) => (value.latitude === null) === (value.longitude === null), "أدخل إحداثيات الفرع كاملة")
  .refine((value) => value.rewardKind !== "discount" || value.rewardDiscountPercent !== null, "حدد نسبة الخصم");

async function parseExperienceInput(input: LoyaltyExperienceInput) {
  const mapsUrl = z.string().trim().max(2048).optional().parse(input.mapsUrl);
  const location = mapsUrl === undefined ? {} : await resolveBranchGoogleMapsUrl(mapsUrl);
  return experienceSchema.parse({ ...input, ...location });
}

export async function saveOwnerLoyaltyExperience(input: LoyaltyExperienceInput) {
  const [cafe, features] = await Promise.all([requireOwnerCafeContext(), getOwnerFeatureCodes()]);
  if (!featureCodesAllow(features, "loyalty")) throw new Error("الولاء غير متاح في باقتك");
  const parsed = await parseExperienceInput(input);
  const { error } = await (await createClient()).from("cafe_loyalty_experience").upsert({
    cafe_id: cafe.id, reward_validity_days: parsed.rewardValidityDays, nearby_message: parsed.nearbyMessage,
    reward_kind: parsed.rewardKind, reward_discount_percent: parsed.rewardKind === "discount" ? parsed.rewardDiscountPercent : null,
    branch_latitude: parsed.latitude, branch_longitude: parsed.longitude,
  }, { onConflict: "cafe_id" });
  if (error) throw new Error("تعذر حفظ إعدادات الولاء");
}

const programSchema = z.object({
  stampStyle: z.enum(stampStyles).optional(),
  enabled: z.boolean(), cardTitle: z.string().trim().min(2).max(80), cardSubtitle: z.string().trim().min(2).max(140),
  purchasesRequired: z.number().int().min(1).max(100), rewardProductId: z.string().uuid().nullable(),
  rewardName: z.string().trim().min(2).max(80), stampLabel: z.string().min(1).max(40), terms: z.string().max(1000),
  cardBackground: z.string().regex(/^#[a-fA-F0-9]{6}$/), cardForeground: z.string().regex(/^#[a-fA-F0-9]{6}$/), cardAccent: z.string().regex(/^#[a-fA-F0-9]{6}$/),
  cardDesign: z.unknown().optional().nullable(),
  appleWalletEnabled: z.boolean().default(false), googleWalletEnabled: z.boolean().default(false),
});

export async function saveBrandLoyaltyProgram(input: { program: z.infer<typeof programSchema>; experience: LoyaltyExperienceInput }) {
  const program = programSchema.parse(input.program);
  const [cafe, features] = await Promise.all([requireOwnerCafeContext("rewards"), getOwnerFeatureCodes()]);
  if (!featureCodesAllow(features, "loyalty")) throw new Error("الولاء غير متاح في باقتك");
  const experience = await parseExperienceInput(input.experience);
  if (experience.rewardKind === "product" && !program.rewardProductId) throw new Error("اختر منتج المكافأة");
  if (cafe.staff) {
    // Loco employees change stamps, reward and branch location only; the database re-checks the grant
    const { error } = await (await createClient()).rpc("save_brand_staff_loyalty_rewards", {
      p_cafe_id: cafe.id, p_purchases_required: program.purchasesRequired, p_reward_name: program.rewardName,
      p_reward_product_id: experience.rewardKind === "product" ? program.rewardProductId : null,
      p_reward_kind: experience.rewardKind ?? "custom",
      p_reward_discount_percent: experience.rewardKind === "discount" ? experience.rewardDiscountPercent : null,
      p_nearby_message: experience.nearbyMessage, p_latitude: experience.latitude, p_longitude: experience.longitude,
    });
    if (error) throw new Error("تعذر حفظ المكافأة إعداداتك لم تتغير");
    return;
  }
  const cardDesign = { ...(program.cardDesign && typeof program.cardDesign === "object" && !Array.isArray(program.cardDesign) ? program.cardDesign : {}), ...(program.stampStyle ? { stampStyle: program.stampStyle } : {}) };
  if (cardDesign.stampStyle === "cutlery" && !canChooseCutleryStamp(cafe.businessCategory)) {
    throw new Error("ختم الشوكة والسكين متاح للمقاهي والمطاعم فقط");
  }
  const { error } = await (await createClient()).rpc("set_rast_loyalty_settings", { p_cafe_id: cafe.id, p_program: { ...program, cardDesign }, p_experience: experience });
  if (error) throw new Error("تعذر حفظ برنامج الولاء إعداداتك لم تتغير");
}

// Compatibility with the concurrent Rast editor; same validated atomic service.
export const saveRastLoyaltySettings = saveBrandLoyaltyProgram;

// The short number is an owner/cashier convenience, never a public credential.
export async function resolveCashierCardNumber(code: string, cafeId: string) {
  code = normalizeLoyaltyDigits(code.trim());
  if (!isLoyaltyDisplayNumber(code)) return code;
  const { data, error } = await createAdminClient().from("loyalty_cards").select("card_code")
    .eq("cafe_id", cafeId).eq("display_number", Number(code)).maybeSingle();
  if (error) throw new Error("تعذر البحث عن البطاقة");
  return data ? String(data.card_code) : code;
}

export async function lookupRastCashierCard(rawCode: string) {
  const input = normalizeLoyaltyDigits(z.string().trim().min(1).max(500).parse(rawCode));
  const code = parseBarndaksaQrPayload(input, "loyalty-card") ?? input.toUpperCase();
  if (!isCashierLoyaltyCode(code)) throw new Error("رمز البطاقة غير صالح");
  const admin = createAdminClient();
  const session = await requireCashierPermission("loyalty", admin);
  const token = session.token;
  await assertRastLoyaltyEntitlement(session.cafeId);
  // The database checks the card and customer, and commits the read audit together.
  const { data, error: previewError } = await admin.rpc("preview_loyalty_card", {
    p_session_token: token, p_card_code: await resolveCashierCardNumber(code, session.cafeId),
  });
  if (previewError || data?.ok !== true) throw new Error("البطاقة غير متاحة أو البرنامج موقوف");
  return z.object({
    customerName: z.string(), stampsInCycle: z.number().int().nonnegative(),
    purchasesRequired: z.number().int().positive(), availableRewards: z.number().int().nonnegative(), rewardName: z.string(),
  }).parse(data);
}
