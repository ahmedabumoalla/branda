import "server-only";
import { ARAB_CALLING_CODES, canonicalBrandMobile, inferPhoneCountry } from "@/lib/auth/brand-phone";
import { translateText } from "@/lib/cashier/catalog-translation";
import { createAdminClient } from "@/lib/supabase/admin";
import { cashierGuideFilename, cashierGuideUrl } from "@/lib/cashier/guide";
import { OWNER_GUIDE_IN_LINK, OWNER_GUIDE_NOT_SENT, OWNER_GUIDES_LINK, ownerCompanionGuides, ownerGuidesMessage, ownerGuidesMessageStopped, type OwnerCompanionGuide } from "@/lib/whatsapp/owner-guide";
import { selectNotificationSender } from "@/lib/whatsapp/notification-sender";
import { MERAM_CAFE_ID } from "@/lib/commerce/meram-profile";

const supportedMobile = canonicalBrandMobile;
const DEFAULT_GREEN_API_TIMEOUT_MS = 10_000;

type GreenApiSendResponse = {
  idMessage?: string;
};

/** Provider acknowledgement does not claim delivery/read receipt; billing mode comes from the locked handoff claim. */
export async function sendGreenApiOwnerWelcome(input: { phone: string; brandName: string; password: string; startsTrial: boolean; trialTerms?: unknown }) {
  const deadline = Date.now() + PLATFORM_SEND_BUDGET_MS;
  if (isGreenApiBackupOnly()) throw new Error("MESSAGING_TEMPORARILY_PAUSED");
  if (!supportedMobile.test(input.phone)) throw new Error("INVALID_OWNER_RECIPIENT");
  let trialMessage = "بيانات الدخول تخص باقتك الحالية دون تغيير مدة الاشتراك";
  let trialEnglish = "These login details are for your current plan, your subscription period does not change";
  if (input.startsTrial) {
    const terms = input.trialTerms;
    if (!Array.isArray(terms) || !terms.length || terms.some(term => !term || typeof term.planId !== "string" || typeof term.planName !== "string" || !term.planName.trim() || term.days !== (["-", "starter", "pro", "plan-b523d348"].includes(term.planId) ? 30 : 7))) {
      throw new Error("OWNER_WELCOME_REJECTED");
    }
    const month = terms.filter(term => term.days === 30);
    const week = terms.filter(term => term.days === 7);
    trialMessage = month.length && week.length
      ? `تجربة مجانية لمدة شهر (٣٠ يومًا) من اليوم لباقات: ${month.map(term => term.planName).join("، ")}\nتجربة مجانية لمدة ٧ أيام من اليوم لباقات: ${week.map(term => term.planName).join("، ")}`
      : month.length ? "تجربتك المجانية شهر كامل (٣٠ يومًا) من اليوم" : "تجربتك المجانية ٧ أيام من اليوم";
    if (trialMessage.length > 450) trialMessage = "تبدأ التجربة المجانية اليوم لمدة ٣٠ يومًا أو ٧ أيام حسب كل باقة راجع مدة كل باقة في لوحة التحكم";
    trialEnglish = month.length && week.length
      ? "Your free trial starts today: 30 days or 7 days depending on the plan, see each plan in your dashboard"
      : month.length ? "Your free trial is a full month (30 days) starting today" : "Your free trial is 7 days starting today";
  }
  // User's word of 2026-12-06: an owner outside the Arab world reads this message in their country's language
  const language = ownerMessageLanguage(input.phone);
  // The login message an administrator sends stays allowed while Branda's numbers carry access messages only
  const message = language !== "ar" ? await ownerWelcomeAbroad(input, trialEnglish, language) : [
    `مرحبًا بك في برندة حساب ${input.brandName} جاهز`,
    "المنصة: https://barndaksa.com",
    "الدخول: https://barndaksa.com/login",
    `الجوال: ${input.phone}`,
    `كلمة المرور: ${input.password}`,
    trialMessage,
    // User's word of 2026-12-04: every activation message carries the tutorials page link
    `شرح حسابك في ثلاثة مقاطع قصيرة: ${OWNER_GUIDES_LINK}`,
    // A closing prompt invites a reply, so the number is not a one-way sender (user decision 2026-11-22)
    "قدرت تدخل حسابك؟ رد علينا بكلمة تم",
  ].join("\n");
  if (message.length > 1024) throw new Error("OWNER_WELCOME_REJECTED");
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt) await waitForPrimaryRetry(60_000);
    const receipt = await submitOwnerWelcome(input.phone, message, deadline);
    if (receipt) return receipt;
  }
  throw new Error("OWNER_WELCOME_REJECTED");
}

async function submitOwnerWelcome(phone: string, message: string, deadline: number) {
  let permanentRefusal = false;
  for (const lane of ["primary", "notifications"] as const) {
    const target = await ownerHandoffTarget(lane, phone);
    if (!target) continue;
    if (Date.now() >= deadline) throw new Error("OWNER_WELCOME_REJECTED");
    let response: Response;
    try {
      response = await fetch(otpEndpoint(target.sender, "sendMessage"), {
        method: "POST", headers: { "content-type": "application/json" }, cache: "no-store", redirect: "error",
        signal: AbortSignal.timeout(15_000),
        body: JSON.stringify({ chatId: target.chatId, message, linkPreview: false }),
      });
    } catch { throw new Error("OWNER_WELCOME_UNCERTAIN"); }
    if (response.status === 499) throw new Error("OWNER_WELCOME_UNCERTAIN");
    // Only a definite refusal allows another sender. A lost acknowledgement can still mean it was sent.
    try { return await ownerMessageAcknowledgement(response); }
    catch (error) {
      if (!(error instanceof Error) || error.message !== "OWNER_WELCOME_REJECTED") throw error;
      if (![401, 403, 429, 466].includes(response.status)) permanentRefusal = true;
    }
  }
  if (permanentRefusal) throw new Error("OWNER_WELCOME_REJECTED");
  return null;
}

async function ownerHandoffTarget(lane: "primary" | "notifications", phone: string) {
  try {
    const config = lane === "primary" ? await requireDeliveryConfig("owner_handoff") : await selectNotificationSender();
    if (!config) return null;
    const sender = validateOtpSender(config);
    const state = await senderState(sender);
    const chatId = `${await whatsappChatPhone(sender, phone)}@c.us`;
    if (state === "authorized" || (lane === "primary" && state === "suspended" && await chatHasIncoming(sender, chatId))) {
      return { sender, chatId };
    }
  } catch { /* No message has been submitted during sender selection. */ }
  return null;
}

export async function ownerWelcomeCanSend(phone: string) {
  if (isGreenApiBackupOnly()) return false;
  return Boolean(await ownerHandoffTarget("primary", phone) || await ownerHandoffTarget("notifications", phone));
}

const OWNER_COUNTRY_LANGUAGE: Record<string, string> = {
  NL: "nl", BE: "nl", NO: "no", SE: "sv", DK: "da", FI: "fi", DE: "de", AT: "de", CH: "de", FR: "fr", ES: "es", IT: "it",
  PT: "pt", BR: "pt", TR: "tr", PL: "pl", RO: "ro", GR: "el", RU: "ru", UA: "uk", IR: "fa", PK: "ur", IN: "hi", ID: "id",
  MY: "ms", CN: "zh-CN", JP: "ja", KR: "ko",
};

/** Arabic for the Arab world (+972 included, where many of our owners are Arabic speakers), otherwise the main
 * language of the number's country, and English where it is not known */
function ownerMessageLanguage(phone: string) {
  if ([...ARAB_CALLING_CODES, "972"].some(code => phone.startsWith(code))) return "ar";
  const country = inferPhoneCountry(`+${phone}`);
  return (country && OWNER_COUNTRY_LANGUAGE[country]) || "en";
}

/** The login message in English, with its sentences translated into the owner's language. Values (links, phone,
 * password) are never translated, and any translation failure leaves the English */
async function ownerWelcomeAbroad(input: { phone: string; brandName: string; password: string }, trial: string, language: string) {
  const lines: [string, string?][] = [
    ["Welcome to Branda, your account is ready", input.brandName],
    ["Platform", "https://barndaksa.com"],
    ["Sign in", "https://barndaksa.com/login"],
    ["Phone", `+${input.phone}`],
    ["Password", input.password],
    [trial],
    ["Your account explained in three short videos", OWNER_GUIDES_LINK],
    ["Could you sign in? Reply to us with the word done"],
  ];
  let labels = lines.map(([label]) => label);
  if (language !== "en") {
    try { labels = await Promise.all(labels.map(label => translateText(label, language))); }
    catch { labels = lines.map(([label]) => label); }
  }
  return lines.map(([, value], index) => value === undefined ? labels[index] : `${labels[index]}: ${value}`).join("\n");
}

/**
 * Called by the owner tutorials worker, from the primary instance only. User's word of 2026-12-01: one text
 * message with one link to the tutorials page takes the place of the three video messages. It leaves with the
 * first job of an owner's three; the cashier and customer jobs send nothing and are recorded as part of the link.
 * Since the user's word of 2026-12-02 the message itself is stopped (`ownerGuidesMessageStopped`): the setup job
 * sends nothing either and nothing is asked of the provider.
 */
export async function sendGreenApiOwnerCompanionGuide(phone: string, guide: OwnerCompanionGuide, activation = false) {
  if (!supportedMobile.test(phone)) throw new Error("INVALID_OWNER_RECIPIENT");
  if (!Object.hasOwn(ownerCompanionGuides, guide)) throw new Error("OWNER_WELCOME_REJECTED");
  if (guide !== "setup") return { providerMessageId: OWNER_GUIDE_IN_LINK };
  if (ownerGuidesMessageStopped()) return { providerMessageId: OWNER_GUIDE_NOT_SENT };
  const message = ownerGuidesMessage(phone, activation);
  if (isGreenApiBackupOnly()) throw new Error("OWNER_GUIDE_PRIMARY_UNAVAILABLE");
  let primary: OtpSender;
  try { primary = validateOtpSender(requireGreenApiConfig()); }
  catch { throw new Error("OWNER_GUIDE_PRIMARY_UNAVAILABLE"); }
  if (!await probeSenderReady(primary)) throw new Error("OWNER_GUIDE_PRIMARY_UNAVAILABLE");
  let response: Response;
  try {
    response = await fetch(otpEndpoint(primary, "sendMessage"), {
      method: "POST", headers: { "content-type": "application/json" }, cache: "no-store", redirect: "error",
      signal: AbortSignal.timeout(15_000),
      body: JSON.stringify({ chatId: `${phone}@c.us`, message, linkPreview: false }),
    });
  } catch { throw new Error("OWNER_WELCOME_UNCERTAIN"); }
  if ([401, 403, 429, 466].includes(response.status)) throw new Error("OWNER_GUIDE_PRIMARY_UNAVAILABLE");
  return ownerMessageAcknowledgement(response);
}

/** Branda team phone that receives internal notices. */
export const BRANDA_TEAM_CHAT_ID = "966508424401@c.us";

/**
 * User's word of 2026-12-12 («رقم الاشعارات والرسائل خله يرسل الاستفسارات حقته ل 0505120689 واي حساب ينشأ جديد يرسل له
 * برضو»): the notifications number sends its own customers' hand-offs, and a notice of every new account, to this phone
 */
export const BRANDA_NOTIFICATIONS_TEAM_CHAT_ID = "966505120689@c.us";

/**
 * Verified signup and WhatsApp link events share the same fixed internal recipient. They leave from the primary
 * number. User's word of 2026-12-01, with the primary number restricted («رقم الاشعارات ابغاه يرسل لي على رقمي اذا
 * فيه براند حاب يتفعل جديد نفس الرقم الاساسي»): while the primary number is not linked or refuses, the same notice
 * leaves from the notifications number, to the team's phone only. "pending" means no number took the message, so
 * the queue's next try cannot repeat one that left.
 */
export async function sendTeamNoticeFromPrimary(message: string): Promise<"sent" | "pending" | "uncertain"> {
  let primary: OtpSender | null = null;
  if (!isGreenApiBackupOnly()) { try { primary = validateOtpSender(requireGreenApiConfig()); } catch { primary = null; } }
  const first = primary ? await postTeamNotice(primary, message) : "pending";
  if (first !== "pending") return first;
  let notify: OtpSender | null = null;
  try { const found = await selectNotificationSender(); notify = found ? validateOtpSender(found) : null; } catch { notify = null; }
  return notify ? postTeamNotice(notify, message) : "pending";
}

/** One attempt on one number. "pending" only when that number is not linked or refused before taking the message. */
async function postTeamNotice(sender: OtpSender, message: string): Promise<"sent" | "pending" | "uncertain"> {
  if (!await probeSenderReady(sender)) return "pending";
  try {
    const response = await fetch(otpEndpoint(sender, "sendMessage"), {
      method: "POST", headers: { "content-type": "application/json" }, redirect: "error",
      cache: "no-store", signal: AbortSignal.timeout(15_000),
      body: JSON.stringify({ chatId: BRANDA_TEAM_CHAT_ID, message, linkPreview: false }),
    });
    if ([400, 401, 403, 429, 466].includes(response.status)) return "pending";
    await ownerMessageAcknowledgement(response);
    return "sent";
  } catch { return "uncertain"; }
}

export const sendSignupNoticeFromPrimary = sendTeamNoticeFromPrimary;

async function ownerMessageAcknowledgement(response: Response) {
  if (!response.ok) throw new Error(response.status >= 400 && response.status < 500 && response.status !== 408 ? "OWNER_WELCOME_REJECTED" : "OWNER_WELCOME_UNCERTAIN");
  let data: GreenApiSendResponse;
  try { data = await response.json(); } catch { throw new Error("OWNER_WELCOME_UNCERTAIN"); }
  if (typeof data?.idMessage !== "string" || !data.idMessage || data.idMessage.length > 200) throw new Error("OWNER_WELCOME_UNCERTAIN");
  return { providerMessageId: data.idMessage };
}

export function isGreenApiConfigured() {
  return Boolean(process.env.GREEN_API_API_URL?.trim() && process.env.GREEN_API_ID_INSTANCE?.trim() && process.env.GREEN_API_API_TOKEN_INSTANCE?.trim());
}

/** Live platform sender selection finishes before submitting any customer message. */
export async function isGreenApiLoyaltyWelcomeReady() {
  if (isGreenApiBackupOnly() || isPlatformAccessOnly()) return false;
  if (!isGreenApiConfigured()) return false;
  try { await requireDeliveryConfig("other"); return true; }
  catch { return false; }
}

export async function sendGreenApiLoyaltyWelcome(input: { phone: string; message: string }): Promise<{ status: "queued" | "rejected" | "unknown"; providerMessageId?: string }> {
  if (!supportedMobile.test(input.phone) || !input.message.trim() || input.message.length > 2000) throw new Error("INVALID_LOYALTY_WELCOME");
  const { apiUrl, idInstance, apiTokenInstance } = validateOtpSender(await requireDeliveryConfig("other"));
  try {
    const response = await fetch(`${apiUrl}/waInstance${idInstance}/sendMessage/${apiTokenInstance}`, {
      method: "POST", headers: { "content-type": "application/json" }, cache: "no-store", redirect: "error",
      signal: AbortSignal.timeout(Math.min(10_000, greenApiTimeoutMs())),
      body: JSON.stringify({ chatId: `${input.phone}@c.us`, linkPreview: false, message: input.message }),
    });
    if (!response.ok) return { status: response.status >= 400 && response.status < 500 ? "rejected" : "unknown" };
    const data = await response.json() as GreenApiSendResponse;
    return typeof data.idMessage === "string" && data.idMessage.length > 0 && data.idMessage.length <= 200
      ? { status: "queued", providerMessageId: data.idMessage } : { status: "unknown" };
  } catch { return { status: "unknown" }; }
}

/** A provider acknowledgement means queued only. Ambiguous outcomes must not be retried automatically */
export async function sendGreenApiFinanceShiftAlert(input: { phone: string; message: string }, cafeId?: string): Promise<{ status: "queued" | "rejected" | "unknown"; providerMessageId?: string }> {
  if (!supportedMobile.test(input.phone)) throw new Error("INVALID_FINANCE_RECIPIENT");
  const { apiUrl, idInstance, apiTokenInstance } = await selectOperationalDeliveryConfig(cafeId);
  try {
    const response = await fetch(`${apiUrl}/waInstance${idInstance}/sendMessage/${apiTokenInstance}`, {
      method: "POST", headers: { "content-type": "application/json" }, cache: "no-store",
      signal: AbortSignal.timeout(Math.min(10_000, greenApiTimeoutMs())),
      body: JSON.stringify({ chatId: `${input.phone}@c.us`, linkPreview: false, message: input.message }),
    });
    if (!response.ok) return { status: response.status >= 400 && response.status < 500 ? "rejected" : "unknown" };
    const payload = await response.json() as GreenApiSendResponse;
    return typeof payload.idMessage === "string" && payload.idMessage.length > 0 && payload.idMessage.length <= 200
      ? { status: "queued", providerMessageId: payload.idMessage } : { status: "unknown" };
  } catch { return { status: "unknown" }; }
}

/** One provider message carries the PDF and loyalty caption, sharing one durable delivery outcome. */
export function isGreenApiFinanceReceiptConfigured() {
  if (!isGreenApiConfigured()) return false;
  try { financeReceiptMediaOrigin(); return true; } catch { return false; }
}

function financeReceiptMediaOrigin() {
  // Use the instance's mediaUrl. A generic host can time out for dedicated instances.
  const configured = process.env.GREEN_API_MEDIA_URL?.trim();
  if (!configured) throw new Error("GREEN_API_MEDIA_CONFIGURATION_MISSING");
  const url = new URL(configured);
  if (url.protocol !== "https:" || url.username || url.password || url.port || url.pathname !== "/" || url.search || url.hash || !/(^|\.)(green-api\.com|greenapi\.com)$/.test(url.hostname)) throw new Error("INVALID_GREEN_MEDIA_HOST");
  return url.origin;
}

export async function sendGreenApiFinanceReceipt(input: { phone: string; message: string; pdf: Uint8Array; invoiceNumber: number }, cafeId?: string): Promise<{ status: "queued" | "rejected" | "unknown"; providerMessageId?: string; errorCode?: string }> {
  if (!supportedMobile.test(input.phone) || !Number.isSafeInteger(input.invoiceNumber) || input.invoiceNumber < 1 || input.message.length > 1024 || !input.pdf.length || input.pdf.length > 8 * 1024 * 1024 || new TextDecoder().decode(input.pdf.slice(0, 5)) !== "%PDF-") throw new Error("INVALID_FINANCE_RECEIPT");
  const { apiUrl, idInstance, apiTokenInstance } = await selectOperationalDeliveryConfig(cafeId);
  const mediaOrigin = cafeId === MERAM_CAFE_ID
    ? apiUrl.replace(/\bapi(?=\.green-?api\.com$)/, "media")
    : financeReceiptMediaOrigin();
  const body = new FormData();
  const fileName = `invoice-${input.invoiceNumber}.pdf`;
  body.set("chatId", `${input.phone}@c.us`);
  body.set("caption", input.message);
  body.set("fileName", fileName);
  body.set("file", new Blob([new Uint8Array(input.pdf)], { type: "application/pdf" }), fileName);
  try {
    // Give multipart uploads a bounded budget independent of short text messages.
    const response = await fetch(`${mediaOrigin}/waInstance${idInstance}/sendFileByUpload/${apiTokenInstance}`, { method: "POST", body, cache: "no-store", redirect: "error", signal: AbortSignal.timeout(45_000) });
    if (!response.ok) return { status: response.status >= 400 && response.status < 500 ? "rejected" : "unknown", errorCode: `customer_media_http_${response.status}` };
    const payload = await response.json() as GreenApiSendResponse;
    return typeof payload.idMessage === "string" && payload.idMessage.length > 0 && payload.idMessage.length <= 200 ? { status: "queued", providerMessageId: payload.idMessage } : { status: "unknown", errorCode: "customer_media_missing_ack" };
  } catch (error) {
    return { status: "unknown", errorCode: error instanceof Error && ["TimeoutError", "AbortError"].includes(error.name) ? "customer_media_timeout" : "customer_media_transport_failed" };
  }
}

/** A provider ID means queued by GREEN-API, not delivered or read */
export async function sendGreenApiPagerMessage(input: { phone: string; message: string }, cafeId?: string) {
  if (!supportedMobile.test(input.phone)) throw new Error("INVALID_PAGER_RECIPIENT");
  const { apiUrl, idInstance, apiTokenInstance } = await selectOperationalDeliveryConfig(cafeId, "pager");
  const response = await fetch(`${apiUrl}/waInstance${idInstance}/sendMessage/${apiTokenInstance}`, {
    method: "POST", headers: { "content-type": "application/json" }, cache: "no-store", redirect: "error",
    signal: AbortSignal.timeout(Math.min(10_000, greenApiTimeoutMs())),
    body: JSON.stringify({ chatId: `${input.phone}@c.us`, linkPreview: false, message: input.message }),
  });
  if (!response.ok) throw new Error("PAGER_PROVIDER_REJECTED");
  const payload = await response.json() as GreenApiSendResponse;
  if (typeof payload.idMessage !== "string" || !payload.idMessage) throw new Error("PAGER_PROVIDER_INVALID_RESPONSE");
  return { providerMessageId: payload.idMessage };
}

/** Sales cashier credentials are sent only after the owner's account provisioning succeeds. */
export async function sendGreenApiSalesCashierWelcome(input: {
  phone: string; fullName: string; brandName: string; slug: string; password: string;
}, cafeId?: string) {
  if (!supportedMobile.test(input.phone) || !/^[a-z0-9][a-z0-9-]{0,79}$/.test(input.slug)) throw new Error("INVALID_SALES_CASHIER_RECIPIENT");
  const { apiUrl, idInstance, apiTokenInstance } = await selectOperationalDeliveryConfig(cafeId, "cashier_welcome");
  const response = await fetch(`${apiUrl}/waInstance${idInstance}/sendMessage/${apiTokenInstance}`, {
    method: "POST", headers: { "content-type": "application/json" }, cache: "no-store",
    signal: AbortSignal.timeout(Math.min(10_000, greenApiTimeoutMs())),
    body: JSON.stringify({ chatId: `${input.phone}@c.us`, linkPreview: false, message: [
      `مرحبًا ${input.fullName}`,
      `حساب كاشير المبيعات لدى ${input.brandName} جاهز`,
      `رقم الجوال: ${input.phone}`,
      `كلمة المرور: ${input.password}`,
      "رابط الدخول إلى نقطة البيع:",
      `https://barndaksa.com/finance/${input.slug}/login`,
      "هذا الحساب مخصص للمبيعات والورديات وليس لكاشير الولاء",
      "احتفظ ببيانات الدخول ولا تشاركها مع أي شخص",
    ].join("\n") }),
  });
  if (!response.ok) throw new Error("SALES_CASHIER_WELCOME_UNCONFIRMED");
  const data = await response.json() as GreenApiSendResponse;
  if (typeof data.idMessage !== "string" || !data.idMessage) throw new Error("SALES_CASHIER_WELCOME_UNCONFIRMED");
  return { providerMessageId: data.idMessage };
}

/** Linking a customer never reveals or replaces their existing password. */
export async function sendGreenApiLinkedSalesCashierWelcome(input: { phone: string; fullName: string; brandName: string }, cafeId?: string) {
  if (!supportedMobile.test(input.phone)) throw new Error("INVALID_SALES_CASHIER_RECIPIENT");
  const { apiUrl, idInstance, apiTokenInstance } = await selectOperationalDeliveryConfig(cafeId, "cashier_welcome");
  const response = await fetch(`${apiUrl}/waInstance${idInstance}/sendMessage/${apiTokenInstance}`, {
    method: "POST", headers: { "content-type": "application/json" }, cache: "no-store",
    signal: AbortSignal.timeout(Math.min(10_000, greenApiTimeoutMs())),
    body: JSON.stringify({ chatId: `${input.phone}@c.us`, linkPreview: false, message: [
      `مرحبًا ${input.fullName}`,
      `أضافتك علامة ${input.brandName} إلى فريق كاشير المبيعات`,
      `رقم الدخول: ${input.phone}`,
      "https://barndaksa.com/cashier/login?type=sales",
      "اختر الدخول برمز واتساب أو استخدم كلمة مرور حسابك الحالية",
      "حساب العميل ومزاياه وكلمة مروره لم تتغير",
      "هذا الوصول للمبيعات والورديات ولا يمنح صلاحية لوحة العلامة أو كاشير الولاء",
    ].join("\n") }),
  });
  if (!response.ok) throw new Error("SALES_CASHIER_WELCOME_UNCONFIRMED");
  const data = await response.json() as GreenApiSendResponse;
  if (typeof data.idMessage !== "string" || !data.idMessage) throw new Error("SALES_CASHIER_WELCOME_UNCONFIRMED");
  return { providerMessageId: data.idMessage };
}

/** New loyalty staff use phone OTP; the welcome message contains no credentials. */
export async function sendGreenApiCashierWelcome(input: {
  phone: string;
  fullName: string;
  brandName: string;
}, cafeId?: string) {
  if (!input.phone.startsWith("+") || !supportedMobile.test(input.phone.slice(1))) throw new Error("INVALID_CASHIER_RECIPIENT");
  const { apiUrl, idInstance, apiTokenInstance } = await selectOperationalDeliveryConfig(cafeId, "cashier_welcome");
  const response = await fetch(`${apiUrl}/waInstance${idInstance}/sendFileByUrl/${apiTokenInstance}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    cache: "no-store",
    signal: AbortSignal.timeout(Math.max(greenApiTimeoutMs(), 30_000)),
    body: JSON.stringify({
      chatId: `${input.phone.slice(1)}@c.us`,
      urlFile: cashierGuideUrl,
      fileName: cashierGuideFilename,
      caption: [
        `مرحبًا ${input.fullName}`,
        `تم إنشاء حسابك في نقطة تشغيل ${input.brandName}`,
        "",
        "رابط الدخول:",
        "https://barndaksa.com/cashier/login",
        "أدخل رقم جوالك واطلب رمز التحقق عبر واتساب للدخول",
        "",
        "شاهد الفيديو المرفق لشرح الدخول وتسجيل الأختام وصرف المكافآت",
        "تجد الفيديو دائمًا من زر شرح استخدام الكاشير داخل صفحتك",
        "",
        "لا تشارك رمز التحقق مع أي شخص",
      ].join("\n"),
    }),
  });
  if (!response.ok) throw new Error("CASHIER_WELCOME_REJECTED");
  const payload = await response.json() as GreenApiSendResponse;
  if (typeof payload.idMessage !== "string" || !payload.idMessage) {
    throw new Error("CASHIER_WELCOME_INVALID_RESPONSE");
  }
  return { providerMessageId: payload.idMessage };
}

/** idMessage acknowledges provider queueing only, not WhatsApp delivery */
export async function sendGreenApiMenuFeedback(input: { recipient: string; brandName: string; rating: number; notes: string }, cafeId?: string) {
  if (!supportedMobile.test(input.recipient)) throw new Error("INVALID_FEEDBACK_RECIPIENT");
  const { apiUrl, idInstance, apiTokenInstance } = await selectOperationalDeliveryConfig(cafeId);
  const response = await fetch(`${apiUrl}/waInstance${idInstance}/sendMessage/${apiTokenInstance}`, {
    method: "POST", headers: { "content-type": "application/json" }, cache: "no-store",
    signal: AbortSignal.timeout(greenApiTimeoutMs()),
    body: JSON.stringify({ chatId: `${input.recipient}@c.us`, linkPreview: false,
      message: `تقييم جديد من المنيو\n${input.brandName}\n${"★".repeat(input.rating)}${"☆".repeat(5 - input.rating)}\nالتقييم ${input.rating} من 5\n\n${input.notes || "بدون ملاحظات"}` }),
  });
  if (!response.ok) throw new Error("FEEDBACK_PROVIDER_REJECTED");
  const payload = await response.json() as GreenApiSendResponse;
  if (typeof payload.idMessage !== "string" || !payload.idMessage) throw new Error("FEEDBACK_PROVIDER_INVALID_RESPONSE");
  return { providerMessageId: payload.idMessage };
}

function requireGreenApiConfig() {
  const apiUrl = process.env.GREEN_API_API_URL?.trim().replace(/\/+$/, "");
  const idInstance = process.env.GREEN_API_ID_INSTANCE?.trim();
  const apiTokenInstance = process.env.GREEN_API_API_TOKEN_INSTANCE?.trim();

  if (!apiUrl || !idInstance || !apiTokenInstance || isCashierStandby({ idInstance })) {
    throw new Error("GREEN_API_CONFIGURATION_MISSING");
  }

  return { apiUrl, idInstance, apiTokenInstance };
}

function greenApiTimeoutMs() {
  const configured = Number.parseInt(
    process.env.GREEN_API_REQUEST_TIMEOUT_MS ?? "",
    10,
  );
  return Number.isFinite(configured) && configured > 0
    ? configured
    : DEFAULT_GREEN_API_TIMEOUT_MS;
}

export function greenApiProviderInstanceKey() {
  const { idInstance } = requireGreenApiConfig();
  return `green_api:${idInstance}`;
}

export async function sendGreenApiCashierOtp(input: {
  phoneNormalized: string;
  brandName?: string;
  code: string;
  /** User's word of 2026-12-05: loyalty and menu staff are «الموظف», finance brands keep «الكاشير» */
  role?: "staff" | "cashier";
}): Promise<{ providerMessageId: string }> {
  if (!supportedMobile.test(input.phoneNormalized) || !/^\d{6}$/.test(input.code)) throw new Error("OTP_INPUT_INVALID");
  const message = `رمز دخول ${input.role === "staff" ? "الموظف" : "الكاشير"}${input.brandName ? ` لعلامة ${input.brandName}` : ""}: ${input.code}\nلا تشارك الرمز مع أي شخص`;
  return sendCodeChain(input.phoneNormalized, message, greenApiTimeoutMs());
}

export async function sendGreenApiSupabaseOtp(input: {
  phoneNormalized: string;
  code: string;
}, options?: { timeoutMs: number }): Promise<{ providerMessageId: string }> {
  return sendVerificationCode(input.phoneNormalized, input.code,
    `رمز التحقق في برندة: ${input.code}\nصالح لمدة 5 دقائق\nلا تشارك الرمز مع أي شخص\nإذا لم تطلبه فتجاهل الرسالة`, options?.timeoutMs ?? greenApiTimeoutMs());
}

type OtpSender = ReturnType<typeof requireGreenApiConfig>;

/** Server-only credentials for customer routing; never serialize to client props or logs. */
export type GreenApiCustomerSender = OtpSender;

export function getGreenApiCustomerPlatformSenders() {
  let primary: OtpSender | null = null;
  try { primary = validateOtpSender(requireGreenApiConfig()); } catch { /* Primary configuration is unavailable. */ }
  return { primary };
}

export async function isGreenApiCustomerSenderReady(sender: GreenApiCustomerSender) {
  try { return await otpSenderReady(validateOtpSender(sender)); } catch { return false; }
}

export const fawaselRewardNotice = "مبروك، جمعت مكافأة ولاء من فواصل 🎉\n\nعند زيارتك القادمة أعطِ الكاشير رقم جوالك لاستلام مكافأتك";

/** This narrowly scoped exception is called after the database grants a card-link send slot. */
export async function postScheduledCardLink(sender: GreenApiCustomerSender, input: { phone: string; message: string }, rewardOnly = false) {
  const validMessage = rewardOnly
    ? process.env.BRANDA_REWARD_NOTICES === "on" && input.message === fawaselRewardNotice
    : /^https:\/\/barndaksa\.com\/loyalty\/[a-z0-9-]+(?:\/access\?token=[^\s]+)?$/m.test(input.message);
  if (process.env.BRANDA_PLATFORM_CARD_LINKS !== "on" || isGreenApiBackupOnly() ||
      !supportedMobile.test(input.phone) || input.message.length > 2000 ||
      !validMessage ||
      sender.idInstance === process.env.GREEN_API_OTP_BACKUP_ID_INSTANCE?.trim()) throw new Error("INVALID_SCHEDULED_CARD_LINK");
  return postCustomerText(validateOtpSender(sender), input, 10_000);
}

/** Exactly one POST. Selection/failover must finish before calling this function. */
export async function sendGreenApiCustomerMessage(sender: GreenApiCustomerSender, input: { phone: string; message: string }, timeoutMs = 10_000, kind: "otp" | "other" = "other"): Promise<{ status: "queued" | "rejected" | "unknown"; providerMessageId?: string }> {
  const validPhone = supportedMobile.test(input.phone);
  if (!validPhone || !input.message.trim() || input.message.length > 2000) throw new Error("INVALID_CUSTOMER_MESSAGE");
  if (isCashierStandby(sender)) throw new Error("MESSAGING_TEMPORARILY_PAUSED");
  if (isGreenApiBackupOnly() && kind === "other") throw new Error("MESSAGING_TEMPORARILY_PAUSED");
  // A sender the brand connected itself keeps working; only Branda's own numbers are held to access messages
  if (isPlatformAccessOnly() && kind === "other" && isGreenApiPlatformSender(sender)) throw new Error("MESSAGING_TEMPORARILY_PAUSED");
  return postCustomerText(validateOtpSender(sender), input, timeoutMs);
}

async function postCustomerText(config: OtpSender, input: { phone: string; message: string }, timeoutMs: number,
  isRefusal = (status: number) => status >= 400 && status < 500 && status !== 408,
): Promise<{ status: "queued" | "rejected" | "unknown"; providerMessageId?: string }> {
  try {
    const response = await fetch(otpEndpoint(config, "sendMessage"), {
      method: "POST", headers: { "content-type": "application/json" }, cache: "no-store", redirect: "error",
      signal: AbortSignal.timeout(Math.max(1000, Math.min(25_000, timeoutMs))),
      body: JSON.stringify({ chatId: `${input.phone}@c.us`, linkPreview: false, message: input.message }),
    });
    if (!response.ok) return { status: isRefusal(response.status) ? "rejected" : "unknown" };
    const data = await response.json() as GreenApiSendResponse;
    return typeof data?.idMessage === "string" && data.idMessage.length > 0 && data.idMessage.length <= 200
      ? { status: "queued", providerMessageId: data.idMessage } : { status: "unknown" };
  } catch { return { status: "unknown" }; }
}

export type BrandPasswordLane = "notifications" | "primary" | "standby";
type BrandPasswordAttempt = { status: "accepted"; providerMessageId: string } | { status: "rejected" | "unknown" };

/** One attempt on the lane claimed by the admin reset worker. All retry timing lives in its durable job. */
export async function sendBrandPasswordAttempt(input: {
  lane: BrandPasswordLane; phone: string; password: string; authorize?: () => Promise<boolean>;
}): Promise<BrandPasswordAttempt> {
  if (!supportedMobile.test(input.phone) || !/^[\x21-\x7e]{8,128}$/.test(input.password)) return { status: "rejected" };
  if (isGreenApiBackupOnly()) return { status: "rejected" };
  let config: OtpSender;
  try {
    let sender: OtpSender | null;
    switch (input.lane) {
      case "notifications":
        sender = await selectNotificationSender();
        break;
      case "primary":
        sender = requireGreenApiConfig();
        break;
      case "standby":
        return { status: "rejected" };
      default:
        return { status: "rejected" };
    }
    if (!sender) return { status: "rejected" };
    config = validateOtpSender(sender);
    if (!(await probeSenderReady(config)) || (input.authorize && !(await input.authorize()))) return { status: "rejected" };
  } catch { return { status: "rejected" }; }
  const message = [
    "كلمة المرور الجديدة لحسابك في برندة",
    input.password,
    "رابط الدخول https://barndaksa.com/login",
    "للمساعدة رد على هذه الرسالة دون مشاركة كلمة المرور",
  ].join("\n");
  const receipt = await postCustomerText(config, { phone: input.phone, message }, greenApiTimeoutMs(),
    status => [400, 401, 403, 404, 422, 429, 466].includes(status));
  if (receipt.status === "queued" && receipt.providerMessageId) return { status: "accepted", providerMessageId: receipt.providerMessageId };
  return { status: receipt.status === "rejected" ? "rejected" : "unknown" };
}

function validateOtpSender(sender: OtpSender): OtpSender {
  let url: URL;
  try { url = new URL(sender.apiUrl); } catch { throw new Error("OTP_SENDER_CONFIG_INVALID"); }
  if (url.protocol !== "https:" || !/^(?:api|[0-9]{1,10}\.api)\.green-?api\.com$/.test(url.hostname) ||
    url.port || url.username || url.password || url.pathname !== "/" || url.search || url.hash ||
    !/^[1-9]\d{0,15}$/.test(sender.idInstance) || !/^[A-Za-z0-9._-]{8,512}$/.test(sender.apiTokenInstance)) {
    throw new Error("OTP_SENDER_CONFIG_INVALID");
  }
  return { ...sender, apiUrl: url.origin };
}

export function isCashierStandby(sender: Pick<OtpSender, "idInstance">) {
  return sender.idInstance === process.env.GREEN_API_OTP_BACKUP_ID_INSTANCE?.trim();
}

function cashierStandbySender(): OtpSender | null {
  const apiUrl = process.env.GREEN_API_OTP_BACKUP_API_URL?.trim();
  const idInstance = process.env.GREEN_API_OTP_BACKUP_ID_INSTANCE?.trim();
  const apiTokenInstance = process.env.GREEN_API_OTP_BACKUP_API_TOKEN_INSTANCE?.trim();
  if (!apiUrl && !idInstance && !apiTokenInstance) return null;
  try {
    if (!apiUrl || !idInstance || !apiTokenInstance || idInstance === process.env.GREEN_API_ID_INSTANCE?.trim()) return null;
    return validateOtpSender({ apiUrl, idInstance, apiTokenInstance });
  } catch { return null; }
}

function otpEndpoint(sender: OtpSender, method: "getStateInstance" | "sendMessage" | "sendFileByUrl" | "getChatHistory") {
  return `${sender.apiUrl}/waInstance${sender.idInstance}/${method}/${sender.apiTokenInstance}`;
}

const PRIMARY_RETRY_DELAY_MS = 30_000;
/** The claims behind these sends hold a four-minute lease, so no request starts later than this */
const PLATFORM_SEND_BUDGET_MS = 200_000;
const waitForPrimaryRetry = (delayMs = PRIMARY_RETRY_DELAY_MS) => new Promise<void>(resolve => setTimeout(resolve, delayMs));

async function senderState(sender: OtpSender): Promise<string | null> {
  try {
    const response = await fetch(otpEndpoint(sender, "getStateInstance"), {
      cache: "no-store", redirect: "error", signal: AbortSignal.timeout(2500),
    });
    const state = response.ok ? (await response.json())?.stateInstance : null;
    return typeof state === "string" ? state : null;
  } catch { return null; }
}

async function probeSenderReady(sender: OtpSender) {
  return await senderState(sender) === "authorized";
}

/** WhatsApp's temporary limit («suspended») still lets a number answer a chat the other side opened. True only when
 * this chat holds a message from the other side; any doubt is false */
async function chatHasIncoming(sender: OtpSender, chatId: string) {
  // The agent's own record first: WhatsApp's history read is rate limited when several are asked in a row
  try {
    const { data } = await createAdminClient().from("whatsapp_agent_messages").select("id").eq("chat_id", chatId).eq("role", "customer").limit(1);
    if (data?.length) return true;
  } catch { /* fall back to WhatsApp's own history */ }
  try {
    const response = await fetch(otpEndpoint(sender, "getChatHistory"), {
      method: "POST", headers: { "content-type": "application/json" }, cache: "no-store", redirect: "error",
      signal: AbortSignal.timeout(5000), body: JSON.stringify({ chatId, count: 100 }),
    });
    const history: unknown = response.ok ? await response.json() : null;
    return Array.isArray(history) && history.some(item => (item as { type?: unknown } | null)?.type === "incoming");
  } catch { return false; }
}

/** A Palestinian mobile holds its WhatsApp account under +970 or under +972. The provider accepts a message to the
 * form that has no account and it never arrives, so the stored +970 form is checked first and the +972 form is used
 * only when WhatsApp itself says the account is there. Any doubt keeps the number exactly as stored. */
const PALESTINIAN_MOBILE = /^970(5[69]\d{7})$/;
async function whatsappChatPhone(sender: OtpSender, phone: string) {
  const local = phone.match(PALESTINIAN_MOBILE)?.[1];
  if (!local) return phone;
  const hasAccount = async (digits: string): Promise<boolean | null> => {
    try {
      const response = await fetch(`${sender.apiUrl}/waInstance${sender.idInstance}/checkWhatsapp/${sender.apiTokenInstance}`, {
        method: "POST", headers: { "content-type": "application/json" }, cache: "no-store", redirect: "error",
        signal: AbortSignal.timeout(4000), body: JSON.stringify({ phoneNumber: Number(digits) }),
      });
      if (!response.ok) return null;
      const exists = (await response.json())?.existsWhatsapp;
      return typeof exists === "boolean" ? exists : null;
    } catch { return null; }
  };
  if (await hasAccount(phone) !== false) return phone;
  return await hasAccount(`972${local}`) === true ? `972${local}` : phone;
}

async function otpSenderReady(sender: OtpSender) {
  // Non-primary senders are checked once.
  const attempts = sender.idInstance === process.env.GREEN_API_ID_INSTANCE?.trim() ? 3 : 1;
  for (let attempt = 0; attempt < attempts; attempt++) {
    if (await probeSenderReady(sender)) return true;
    if (attempts === 3) await waitForPrimaryRetry();
  }
  return false;
}

/** User's word of 2026-12-05, later the same night, replacing the noon split: every verification code, staff codes
 * included, leaves from the notifications number; after three failed tries from the primary; after three more from
 * the first standby (24401). A failed try is a number that is not connected or a definite refusal. An uncertain
 * outcome is never sent again, so a customer never receives two codes */
const CODE_TRIES = 3;
const CODE_RETRY_MS = 3_000;

/** One send to a sender whose state was just read as connected: a message id, null when it refused, or a throw when
 * the outcome is uncertain, because a code that may already be queued is never sent a second time */
async function sendCodeOnce(candidate: OtpSender, phone: string, message: string, timeoutMs: number) {
  let outcome: Awaited<ReturnType<typeof sendGreenApiCustomerMessage>> | null = null;
  // Everything this call can throw happens before any request, so falling back cannot duplicate a code
  // The number was validated above; only the chat form may differ, for a Palestinian mobile
  try { const sender = validateOtpSender(candidate); outcome = await postCustomerText(sender, { phone: await whatsappChatPhone(sender, phone), message }, timeoutMs); } catch { outcome = null; }
  if (outcome?.status === "queued" && outcome.providerMessageId) return { providerMessageId: outcome.providerMessageId };
  if (outcome && outcome.status !== "rejected") throw new Error("OTP_SEND_OUTCOME_UNKNOWN");
  return null;
}

/** The chain above for one code. Each sender's state is read right before sending because the provider queues
 * messages for a disconnected number */
async function sendCodeChain(phone: string, message: string, timeoutMs: number) {
  let notify: OtpSender | null = null;
  try { const found = await selectNotificationSender(); notify = found ? validateOtpSender(found) : null; } catch { notify = null; }
  let primary: OtpSender | null = null;
  try { primary = validateOtpSender(await requireDeliveryConfig("otp")); } catch { primary = null; }
  for (const sender of [notify, primary, cashierStandbySender()]) {
    if (!sender) continue;
    for (let attempt = 0; attempt < CODE_TRIES; attempt++) {
      if (attempt) await waitForPrimaryRetry(CODE_RETRY_MS);
      if (!await probeSenderReady(sender)) continue;
      const sent = await sendCodeOnce(sender, phone, message, timeoutMs);
      if (sent) return sent;
    }
  }
  throw new Error("OTP_SENDERS_UNAVAILABLE");
}

/** Customer, owner and employee Auth codes. Never retry an uncertain submission. */
async function sendVerificationCode(phone: string, code: string, message: string, timeoutMs: number) {
  if (!supportedMobile.test(phone) || !/^\d{6}$/.test(code)) throw new Error("OTP_INPUT_INVALID");
  return sendCodeChain(phone, message, timeoutMs);
}

/** Legacy pause flag never bypasses the mandatory primary attempt policy. */
export function isGreenApiBackupOnly() {
  return process.env.GREEN_API_TEMPORARY_BACKUP_ONLY?.trim() === "true";
}

/** Restricts platform operations. Self-signup tutorials have a separate primary-only delivery path. */
export function isPlatformAccessOnly() {
  return process.env.BRANDA_ACCESS_MESSAGES_ONLY?.trim() === "true";
}

/** True for Branda's primary and standby numbers, false for a sender a brand connected itself. */
export function isGreenApiPlatformSender(sender: { idInstance: string }) {
  return [process.env.GREEN_API_ID_INSTANCE?.trim(), process.env.GREEN_API_OTP_BACKUP_ID_INSTANCE?.trim()].includes(sender.idInstance);
}

async function requireDeliveryConfig(kind: "otp" | "owner_handoff" | "pager" | "subscription_reminder" | "other") {
  if (isPlatformAccessOnly() && kind !== "otp" && kind !== "owner_handoff") throw new Error("MESSAGING_TEMPORARILY_PAUSED");
  if (isGreenApiBackupOnly() && (kind === "other" || kind === "owner_handoff")) throw new Error("MESSAGING_TEMPORARILY_PAUSED");
  const configured = requireGreenApiConfig();
  // Access sends share a single attempt budget across readiness and explicit refusals.
  if (kind === "otp" || kind === "owner_handoff") return configured;
  const primary = validateOtpSender(configured);
  if (await otpSenderReady(primary)) return primary;
  throw new Error("PLATFORM_SENDERS_UNAVAILABLE");
}

/** Server-only platform credentials; never use this for a brand-owned connection.
 * Exactly one sender is selected before POST; an uncertain send is never replayed. */
export async function selectGreenApiPlatformSender() {
  return requireDeliveryConfig("other");
}

/** The cafe identity comes from the authorized operation or its claimed database job. */
export async function selectOperationalDeliveryConfig(cafeId?: string, kind: "other" | "pager" | "cashier_welcome" = "other") {
  if (kind === "cashier_welcome" && isPlatformAccessOnly()) throw new Error("MESSAGING_TEMPORARILY_PAUSED");
  if (cafeId !== MERAM_CAFE_ID) return requireDeliveryConfig(kind === "pager" ? "pager" : "other");
  if (isGreenApiBackupOnly()) throw new Error("MESSAGING_TEMPORARILY_PAUSED");
  const { selectVerifiedBrandWhatsAppSender } = await import("@/lib/whatsapp/customer-routing");
  const sender = await selectVerifiedBrandWhatsAppSender(cafeId);
  if (!sender || isGreenApiPlatformSender(sender)) throw new Error("BRAND_WHATSAPP_UNAVAILABLE");
  return validateOtpSender(sender);
}

/** Renewal notices use the primary when platform policy allows them. */
export async function sendGreenApiSubscriptionReminder(input: { phone: string; message: string }, authorize: () => Promise<boolean>): Promise<{ status: "queued" | "rejected" | "unknown" | "not_sent" | "skipped"; providerMessageId?: string }> {
  if (!supportedMobile.test(input.phone) || !input.message || input.message.length > 2000) throw new Error("INVALID_SUBSCRIPTION_REMINDER");
  let sender: OtpSender;
  try {
    sender = validateOtpSender(await requireDeliveryConfig("subscription_reminder"));
  } catch { return { status: "not_sent" }; }
  // Recheck the deadline and recipient after readiness I/O, immediately before POST.
  if (!await authorize()) return { status: "skipped" };
  try {
    const response = await fetch(otpEndpoint(sender, "sendMessage"), {
      method: "POST", headers: { "content-type": "application/json" }, cache: "no-store", redirect: "error",
      signal: AbortSignal.timeout(Math.min(10_000, greenApiTimeoutMs())),
      body: JSON.stringify({ chatId: `${input.phone}@c.us`, linkPreview: false, message: input.message }),
    });
    if (!response.ok) return { status: [401, 403, 429, 466].includes(response.status) ? "rejected" : "unknown" };
    const payload = await response.json() as GreenApiSendResponse;
    return typeof payload.idMessage === "string" && payload.idMessage.length > 0 && payload.idMessage.length <= 200
      ? { status: "queued", providerMessageId: payload.idMessage } : { status: "unknown" };
  } catch { return { status: "unknown" }; }
}
