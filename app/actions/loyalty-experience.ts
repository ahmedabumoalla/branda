"use server";
import { getBrandPhoneCountry } from "@/lib/data/brand-phone-country";
import { isCashierLoyaltyCode, normalizeLoyaltyDigits, normalizeLoyaltyReadPhone } from "@/lib/loyalty/read-identifier";

import { z } from "zod";
import { saveOwnerLoyaltyExperience, saveRastLoyaltySettings, saveBrandLoyaltyProgram, lookupRastCashierCard, resolveCashierCardNumber } from "@/lib/data/loyalty-experience";
import { enrollLoyaltyCustomer } from "@/lib/data/loyalty-enrollment";
import type { PhoneOtpRequestResult } from "@/lib/auth/phone-otp";
import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { requireCashierPermission } from "@/lib/data/cashier";
import { requireOwnerCafeContext } from "@/lib/data/cafes";
import { getOwnerFeatureCodes, getPublicCafeFeatureCodesBySlug } from "@/lib/data/feature-entitlements";
import { featureCodesAllow } from "@/lib/platform/feature-gates";
import { createAdminClient } from "@/lib/supabase/admin";
import { parseBarndaksaQrPayload } from "@/lib/loyalty/secure-qr-payload";
import { syncWalletCardByCode, notifyBrandWalletMembers } from "@/lib/wallet";
import type { LoyaltyExperienceSettings } from "@/lib/loyalty/experience-types";
import { GoogleMapsLocationError } from "@/lib/maps/resolve-branch-location";
import { lookupRastCashierReward } from "@/lib/data/customer-rewards";
import { localizeCashierCatalog } from "@/lib/cashier/catalog-translation";
import { notifyLocoRewardRedeemed } from "@/lib/loyalty/loco-redemption-alert";

export async function enrollLoyaltyAction(slug: string, phone: string, name: string, birthDate?: string, branchId?: string) {
  try {
    return await enrollLoyaltyCustomer({ slug, phone, name, birthDate: typeof birthDate === "string" && birthDate ? birthDate : undefined, branchId });
  } catch { return { ok: false as const, message: "تعذر إكمال التسجيل حاول لاحقًا" }; }
}

// Old open tabs and unpublished legacy components receive a refresh instruction, never an OTP.
export async function requestLoyaltyOtpAction(...input: [string, string]): Promise<PhoneOtpRequestResult> {
  void input;
  return { required: true, ok: false, message: "حدّث الصفحة لفتح بطاقتك بالاسم ورقم الجوال مباشرة" };
}

export async function completeLoyaltyOtpAction(...input: [string, string, string, string]): Promise<{ ok: true; returningCustomer: boolean } | { ok: false; message: string }> {
  void input;
  return { ok: false, message: "حدّث الصفحة لفتح بطاقتك بالاسم ورقم الجوال مباشرة" };
}

export async function saveLoyaltyExperienceAction(input: LoyaltyExperienceSettings) {
  await saveOwnerLoyaltyExperience(input);
  revalidatePath("/dashboard/loyalty");
}

export async function saveBrandLoyaltyProgramAction(input: Parameters<typeof saveBrandLoyaltyProgram>[0]) {
  await saveBrandLoyaltyProgram(input);
  revalidatePath("/dashboard/loyalty");
}

export async function saveRastLoyaltySettingsAction(input: Parameters<typeof saveRastLoyaltySettings>[0]) {
  try {
    await saveRastLoyaltySettings(input);
    revalidatePath("/loyalty/[slug]", "page");
    revalidatePath("/dashboard/loyalty");
    return { ok: true as const };
  } catch (error) {
    return { ok: false as const, message: error instanceof GoogleMapsLocationError ? error.message : "تعذر حفظ إعدادات الولاء تحقق من البيانات وحاول مرة أخرى" };
  }
}

export async function lookupRastCashierCardAction(value: string) {
  const card = await lookupRastCashierCard(value);
  return { ...card, catalog: await localizeCashierCatalog({ rewardName: card.rewardName }) };
}

export async function lookupRastCashierRewardAction(value: string) {
  const reward = await lookupRastCashierReward(z.string().trim().min(1).max(500).parse(value));
  if (!reward) return null;
  const raw = reward.metadata?.termsSnapshot;
  const terms = raw && typeof raw === "object" && !Array.isArray(raw) ? raw as Record<string, unknown> : {};
  return { ...reward, catalog: await localizeCashierCatalog({ title: reward.rewardTitle, description: reward.rewardDescription,
    product: typeof terms.rewardProductName === "string" ? terms.rewardProductName : "", terms: typeof terms.terms === "string" ? terms.terms : "" }) };
}

/** Production replaces any message thrown from a server action with a generic one, so the cashier never saw why.
 *  These return the Arabic reason as data; database or library errors in English stay hidden behind a safe line */
type CashierRead<T> = { ok: true; data: T } | { ok: false; message: string };
function cashierReason(error: unknown, fallback: string) {
  const message = error instanceof Error ? error.message : "";
  return /[\u0600-\u06ff]/.test(message) && message.length < 200 ? message : fallback;
}
export async function readRastCashierCardAction(value: string): Promise<CashierRead<Awaited<ReturnType<typeof lookupRastCashierCardAction>>>> {
  try { return { ok: true, data: await lookupRastCashierCardAction(value) }; }
  catch (error) { return { ok: false, message: cashierReason(error, "تعذر فحص البطاقة حاول مرة أخرى") }; }
}
export async function readRastCashierRewardAction(value: string): Promise<CashierRead<Awaited<ReturnType<typeof lookupRastCashierRewardAction>>>> {
  try { return { ok: true, data: await lookupRastCashierRewardAction(value) }; }
  catch (error) { return { ok: false, message: cashierReason(error, "تعذر قراءة المكافأة حاول مرة أخرى") }; }
}
export async function commitRastCashierScanAction(input: Parameters<typeof scanLoyaltyExperienceAction>[0]): Promise<CashierRead<Awaited<ReturnType<typeof scanLoyaltyExperienceAction>>>> {
  try { return { ok: true, data: await scanLoyaltyExperienceAction(input) }; }
  catch (error) { return { ok: false, message: cashierReason(error, "تعذر إتمام العملية يمكنك إعادة المحاولة بأمان") }; }
}

export async function scanLoyaltyExperienceAction(input: { value: string; requestId: string; kind: "stamp" | "redeem"; stampByPhone?: boolean; expectedScope?: { cafeId: string; cashierId: string } }) {
  const parsed = z.object({ value: z.string().trim().min(1).max(500), requestId: z.string().uuid(), kind: z.enum(["stamp", "redeem"]), stampByPhone: z.boolean().optional(), expectedScope: z.object({ cafeId: z.string().uuid(), cashierId: z.string().uuid() }).strict().optional() }).parse(input);
  const session = await requireCashierPermission("loyalty");
  if (parsed.expectedScope && (parsed.expectedScope.cafeId !== session.cafeId || parsed.expectedScope.cashierId !== session.cashierId)) {
    throw new Error("تغيرت جلسة موظف الولاء افتح القارئ مجددًا");
  }
  const token = session.token;
  if (!featureCodesAllow(await getPublicCafeFeatureCodesBySlug(session.cafeSlug), "loyalty")) {
    throw new Error("برنامج الولاء غير متاح حاليًا");
  }
  const normalized = normalizeLoyaltyDigits(parsed.value);
  const value = parseBarndaksaQrPayload(normalized, parsed.kind === "stamp" ? "loyalty-card" : "customer-reward") ?? normalized.toUpperCase();
  const phone = parsed.stampByPhone ? normalizeLoyaltyReadPhone(normalized, await getBrandPhoneCountry(session.cafeId), session.cafeId) : null;
  if (parsed.stampByPhone && (parsed.kind !== "stamp" || !parsed.expectedScope || !phone)) throw new Error("أدخل رقم جوال صحيح لدولة العلامة");
  if (!phone && !(parsed.kind === "stamp" ? isCashierLoyaltyCode(value) : /^[A-Z0-9_-]{4,100}$/.test(value))) throw new Error("الرمز غير صالح لنوع العملية المحدد");
  const admin = createAdminClient();
  const { data, error } = phone ? await admin.rpc("stamp_linked_cashier_by_phone", {
    p_session_token: token, p_phone: phone, p_request_id: parsed.requestId,
  }) : await admin.rpc("execute_loyalty_audited_operation", {
    p_session_token: token, p_code: parsed.kind === "stamp" ? await resolveCashierCardNumber(value, session.cafeId) : value, p_request_id: parsed.requestId, p_operation: parsed.kind,
  });
  if (phone && error?.code === "42501") throw new Error("تحقق من صلاحية الموظف لإصدار البطاقة وتسجيل الختم");
  if (error) throw new Error("تعذر تسجيل العملية تحقق من صلاحية البطاقة وجلسة الموظف");
  const result = (Array.isArray(data) ? data[0] : data) as Record<string, unknown>;
  if (result?.status === "approval_pending" || result?.status === "approval_rejected") return { ok: false, status: String(result.status) };
  // An audited rejection means its transaction did not commit. Transport errors remain uncertain.
  if (result?.ok === false && ["invalid_code", "session_invalid", "request_conflict", "program_disabled", "card_unavailable", "reward_unavailable", "operation_failed", "daily_stamp_limit", "stamp_day_closed"].includes(String(result.errorCode))) {
    return { ok: false, status: String(result.errorCode) };
  }
  if (result?.ok !== true) throw new Error("تعذر تسجيل العملية تحقق من صلاحية البطاقة أو المكافأة وجلسة الموظف");
  if (result?.cardCode && ["stamped", "reward_issued", "redeemed"].includes(String(result.status))) {
    // The card-update trigger already persisted a durable sync job in the same
    // transaction. Return the committed stamp now; providers can finish afterward.
    const cardCode = String(result.cardCode);
    try {
      after(async () => {
        try { await syncWalletCardByCode(cardCode); } catch { console.warn("[loyalty-wallet-sync] deferred"); }
      });
    } catch { console.warn("[loyalty-wallet-sync] deferred"); }
  }
  if (parsed.kind === "redeem" && String(result?.status) === "redeemed") {
    // Loco only: notify the brand number after the committed redemption
    try { after(() => notifyLocoRewardRedeemed({ cafeId: session.cafeId, rewardCode: value, redeemedBy: session.cashierName })); } catch { /* optional notice */ }
  }
  return result;
}

export async function sendLoyaltyWalletAnnouncementAction(title: string, body: string) {
  const message = z.object({ title: z.string().trim().min(2).max(80), body: z.string().trim().min(2).max(240) }).parse({ title, body });
  const [cafe, features] = await Promise.all([requireOwnerCafeContext("messages"), getOwnerFeatureCodes()]);
  // Loco employees reach this line only with the owner-granted messages permission
  if (!cafe.staff?.messages && !["owner", "manager", "platform_admin"].includes(cafe.role)) throw new Error("لا تملك صلاحية إرسال تنبيهات الولاء");
  if (!featureCodesAllow(features, "loyalty")) throw new Error("الولاء غير متاح في باقتك");
  const result = await notifyBrandWalletMembers(cafe.id, cafe.slug, message.title, message.body);
  const statuses = [result.apple.status, result.google.status];
  return { ...result, message: statuses.includes("failed") ? "تعذر قبول بعض طلبات الإشعار الإعلان محفوظ لإعادة المحاولة" : statuses.includes("accepted") ? "قبلت المحفظة طلب الإشعار ظهوره يعتمد على إعدادات العميل" : "الإعلان محفوظ ولم يُرسل إشعار لعدم وجود بطاقات مرتبطة جاهزة" };
}
