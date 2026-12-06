import { ARAB_COUNTRY_CODES } from "@/lib/auth/brand-phone";
import { firstLanguageForCountry } from "@/lib/i18n/reading-languages";
import "server-only";
import { getBrandPhoneCountry } from "@/lib/data/brand-phone-country";
import { randomBytes, randomUUID } from "node:crypto";
import { z } from "zod";
import { requirePlatformAdmin } from "@/lib/data/cafes";
import { createAdminClient } from "@/lib/supabase/admin";
import { accountFingerprint, openWelcomePassword, sealWelcomePassword } from "@/lib/auth/brand-welcome-secret";
import { adminBrandAccountSchema, adminBrandOwnerFor, type AdminBrandAccountInput, type AdminBrandOwnerInput } from "@/lib/platform/brand-onboarding";
import { sendGreenApiOwnerWelcome } from "@/lib/whatsapp/green-api";

function accountError(code: string): never {
  const messages: Record<string, string> = {
    PHONE_EXISTS: "رقم الجوال مرتبط بحساب موجود استخدم رقمًا آخر",
    SLUG_EXISTS: "الرابط المختصر مستخدم اختر رابطًا آخر",
    TRIAL_PLAN_UNAVAILABLE: "حدد باقة تجريبية مجانية وفعالة كباقة افتراضية لهذا النشاط أولًا",
    REQUEST_CHANGED: "تغيّرت بيانات المحاولة أغلق النموذج وافتحه مجددًا",
    SEND_IN_PROGRESS: "الإرسال قيد التنفيذ انتظر قليلًا ثم حدّث حالة العلامة",
    SEND_UNCERTAIN: "لم تتأكد نتيجة الإرسال السابق راجع التنبيه قبل إعادة المحاولة",
    PREPARED_TRIAL_CHANGED: "اختر باقة للعلامة ثم أرسل بيانات الدخول لتبدأ مدتها من وقت الإرسال",
    ACTIVE_SUBSCRIPTION_REQUIRED: "اختر باقة للعلامة ثم أرسل بيانات الدخول لتبدأ مدتها من وقت الإرسال",
    OWNER_PHONE_CHANGED: "تغيّر جوال الدخول بعد إنشاء الحساب راجع بيانات المالك",
    OWNER_PASSWORD_CHANGED: "تغيّرت كلمة المرور بعد إنشاء الحساب لن نرسل كلمة المرور القديمة",
    BRAND_UNAVAILABLE: "العلامة موقوفة أو غير متاحة للإرسال",
    OWNER_DETAILS_REQUIRED: "أكمل اسم المالك ورقم الجوال وكلمة المرور قبل الإرسال",
    OWNER_EDIT_PENDING: "أكمل حفظ بيانات المالك قبل إرسال تفاصيل الدخول",
    OWNER_EDIT_NOT_ALLOWED: "لا يمكن تعديل بيانات التسليم أثناء الإرسال أو بعده",
    EMAIL_EXISTS: "البريد الإلكتروني مرتبط بحساب آخر",
    PHONE_REQUIRED: "لا يمكن إزالة جوال دخول محفوظ يمكنك استبداله برقم صحيح",
  };
  for (const [key, value] of Object.entries(messages)) if (code.includes(key)) throw new Error(value);
  throw new Error("تعذر إكمال العملية راجع البيانات وحاول مجددًا");
}

export async function createAdminBrandAccount(input: AdminBrandAccountInput, welcomePlanIds?: string[]) {
  const actor = await requirePlatformAdmin();
  return createBrandAccountAs(actor.id, input, welcomePlanIds);
}

/**
 * The same creation for an action an administrator approved outside the browser (the
 * WhatsApp agent's drafts). The database rechecks that actorId is an active platform admin.
 */
/** User's word of 2026-12-06: a new account opens in its owner's country language, with English and Arabic as
 * second languages. Arab countries (and +972 numbers) keep Arabic; a failure leaves Arabic and never stops the account */
async function setFirstLanguage(cafeId: string, country: string) {
  const language = firstLanguageForCountry(country, (ARAB_COUNTRY_CODES as readonly string[]).includes(country) || country === "IL");
  if (language === "ar") return;
  try { await createAdminClient().from("cafes").update({ default_language: language }).eq("id", cafeId).eq("default_language", "ar"); }
  catch { /* Arabic stays */ }
}

export async function createBrandAccountAs(actorId: string, input: AdminBrandAccountInput, welcomePlanIds?: string[]) {
  const actor = { id: actorId };
  const parsed = adminBrandAccountSchema.safeParse(input);
  if (!parsed.success) {
    if (parsed.error.issues.some(issue => issue.path[0] === "phone")) throw new Error("أدخل جوالًا صحيحًا لدولة الحساب المختارة أو اترك الحقل فارغًا");
    throw new Error("راجع الاسم والرابط والجوال وكلمة المرور يجب أن تكون ٨ أحرف على الأقل بدون مسافات");
  }
  const { password: suppliedPassword, requestId, ...fields } = parsed.data;
  const password = suppliedPassword || randomBytes(32).toString("base64url");
  const draft = { ...fields, phoneCountry: fields.phoneCountry ?? "SA", slug: fields.slug || `brand-${requestId.replaceAll("-", "").slice(0, 12)}`,
    passwordReady: Boolean(suppliedPassword || welcomePlanIds), ...(welcomePlanIds && { welcomePlanIds: [...welcomePlanIds].sort() }) };
  // Saudi requests existed before the country picker. Preserve their replay fingerprint.
  const fingerprintInput = draft.phoneCountry === "SA" ? { ...parsed.data, phoneCountry: undefined } : parsed.data;
  const admin = createAdminClient();
  const args = { p_id: requestId, p_actor: actor.id, p_draft: draft,
    p_fingerprint: accountFingerprint(JSON.stringify(fingerprintInput)), p_ciphertext: sealWelcomePassword(password, requestId) };
  const prepared = await admin.rpc("admin_prepare_brand_account", args);
  if (prepared.error) accountError(prepared.error.message);
  if (prepared.data?.cafeId) return String(prepared.data.cafeId);
  const created = await admin.auth.admin.createUser({
    // Auth applies app_metadata after INSERT, so the trigger uses this staged UUID
    id: requestId,
    ...(draft.phone ? { phone: `+${draft.phone}`, phone_confirm: true } : { email: `prepared-${requestId}@accounts.barndaksa.invalid`, email_confirm: false }),
    password: prepared.data?.ciphertext ? openWelcomePassword(String(prepared.data.ciphertext), requestId) : password,
    user_metadata: { account_type: "cafe_owner", full_name: draft.ownerName },
    app_metadata: { admin_brand_onboarding_id: requestId, admin_brand_onboarding_proof: prepared.data.proof },
  });
  // The Auth trigger creates profile + brand + membership + prepared trial atomically.
  // Recover an ambiguous response without creating or resetting another account.
  const completed = await admin.rpc("admin_prepare_brand_account", args);
  if (completed.data?.cafeId) {
    await setFirstLanguage(String(completed.data.cafeId), draft.phoneCountry);
    return String(completed.data.cafeId);
  }
  if (created.error) {
    if (created.error.code === "phone_exists") accountError("PHONE_EXISTS");
    if (created.error.code === "email_exists") accountError("EMAIL_EXISTS");
    throw new Error("تعذر إنشاء حساب الدخول حاول مجددًا وإذا استمر الخطأ تواصل مع دعم المنصة");
  }
  throw new Error("تعذر تأكيد إنشاء الحساب حدّث قائمة العلامات قبل إعادة المحاولة");
}

export async function updateAdminBrandOwner(input: AdminBrandOwnerInput) {
  const actor = await requirePlatformAdmin();
  const country = await getBrandPhoneCountry(input.cafeId);
  const parsed = adminBrandOwnerFor(country).safeParse(input);
  if (!parsed.success) throw new Error("راجع بيانات المالك اترك البيانات الناقصة فارغة أو أدخلها بصورة صحيحة");
  const { requestId, cafeId, password, ...details } = parsed.data;
  const admin = createAdminClient();
  const args = { p_actor: actor.id, p_cafe: cafeId, p_id: requestId, p_details: details,
    p_fingerprint: accountFingerprint(JSON.stringify(parsed.data)), p_ciphertext: password ? sealWelcomePassword(password, requestId) : null };
  const staged = await admin.rpc("admin_prepare_brand_owner_edit", args);
  if (staged.error) accountError(staged.error.message);
  if (staged.data?.done) return;
  const result = await admin.auth.admin.updateUserById(String(staged.data.ownerId), {
    ...(details.phone ? { phone: `+${details.phone}`, phone_confirm: true } : {}),
    ...(password ? { password } : {}),
    user_metadata: { full_name: details.ownerName },
    app_metadata: { admin_brand_edit_id: requestId, admin_brand_edit_proof: staged.data.proof, admin_brand_edit_attempt: randomUUID() },
  });
  // The Auth update trigger commits the profile, contact details and encrypted handoff together.
  const recovered = await admin.rpc("admin_prepare_brand_owner_edit", args);
  if (recovered.data?.done) return;
  if (result.error) {
    // Cancelling a staged proof also makes any late Auth response roll back safely.
    await admin.rpc("admin_cancel_brand_owner_edit", { p_actor: actor.id, p_cafe: cafeId, p_id: requestId });
    if (result.error.code === "phone_exists") accountError("PHONE_EXISTS");
    if (result.error.code === "email_exists") accountError("EMAIL_EXISTS");
    if (result.error.code === "weak_password") throw new Error("كلمة المرور لا تحقق متطلبات الأمان اختر كلمة أقوى ثم أعد الحفظ");
    console.error("admin_brand_owner_update_failed", { code: result.error.code, status: result.error.status });
    throw new Error("تعذر حفظ بيانات المالك بسبب خطأ في خدمة الحساب حدّث حالة العلامة ثم حاول مجددًا");
  }
  throw new Error("تعذر تأكيد الحفظ حدّث حالة العلامة قبل المحاولة مجددًا");
}

export async function sendBrandOwnerWelcome(cafeId: string, retryUncertain = false) {
  const actor = await requirePlatformAdmin();
  return sendBrandOwnerWelcomeAs(actor.id, cafeId, retryUncertain);
}

export async function dispatchManualOwnerWelcome() {
  const { data, error } = await createAdminClient().rpc("next_manual_owner_welcome");
  if (error) throw new Error("OWNER_WELCOME_QUEUE_UNAVAILABLE");
  const next = data?.[0];
  if (!next) return "none";
  await sendBrandOwnerWelcomeAs(next.actor_id, next.cafe_id);
  return "accepted";
}

/** The same owner login delivery for an administrator-approved agent draft. */
export async function sendBrandOwnerWelcomeAs(actorId: string, cafeId: string, retryUncertain = false) {
  const actor = { id: actorId };
  if (!z.string().uuid().safeParse(cafeId).success) throw new Error("العلامة غير صالحة");
  const admin = createAdminClient();
  const attemptId = randomUUID();
  const claim = await admin.rpc("admin_claim_brand_welcome_v2", { p_actor: actor.id, p_cafe: cafeId, p_attempt: attemptId, p_retry_uncertain: retryUncertain === true });
  if (claim.error) accountError(claim.error.message);
  if (claim.data?.sent) return;
  // The brand can be renamed after its draft was staged: greet the owner with the saved name
  const saved = await admin.from("cafes").select("name").eq("id", cafeId).maybeSingle();
  const brandName = typeof saved.data?.name === "string" && saved.data.name.trim() ? saved.data.name : String(claim.data.brandName);
  let messageId: string;
  try {
    const password = openWelcomePassword(String(claim.data.ciphertext), String(claim.data.requestId));
    const sent = await sendGreenApiOwnerWelcome({ phone: String(claim.data.phone), brandName, password, startsTrial: claim.data.startsTrial === true, trialTerms: claim.data.trialTerms });
    messageId = sent.providerMessageId;
  } catch (error) {
    const rejected = error instanceof Error && ["OWNER_WELCOME_REJECTED", "MESSAGING_TEMPORARILY_PAUSED"].includes(error.message);
    await admin.rpc("admin_fail_brand_welcome", { p_actor: actor.id, p_cafe: cafeId, p_attempt: attemptId, p_uncertain: !rejected });
    throw new Error(rejected ? "رفض مزوّد الواتساب الرسالة لم تتغير الباقة ويمكنك المحاولة مجددًا" : "لم تتأكد نتيجة الإرسال حدّث الحالة قبل إعادة المحاولة");
  }
  const sentAt = new Date().toISOString();
  // Retry only recording acknowledgement, never sending a second WhatsApp message.
  for (let n = 0; n < 3; n++) {
    try {
      const done = await admin.rpc("admin_finish_brand_welcome", { p_actor: actor.id, p_cafe: cafeId, p_attempt: attemptId, p_message_id: messageId, p_sent_at: sentAt });
      if (!done.error) return;
    } catch { /* Retry the same acknowledgement, never the message. */ }
  }
  throw new Error("قُبلت رسالة الواتساب لكن تعذر تسجيل تأكيد الإرسال حدّث حالة العلامة قبل أي محاولة أخرى");
}
