import "server-only";
import { z } from "zod/v4";
import { createAdminClient } from "@/lib/supabase/admin";
import { BRANDA_TEAM_CHAT_ID, isGreenApiBackupOnly } from "@/lib/whatsapp/green-api";
import { BUSINESS_CATEGORIES } from "@/lib/platform/business-categories";
import { accountPhone, customerOrigin, hasArabicDialect, type CustomerOrigin } from "@/lib/whatsapp/agent/dialect";
import { structuredCall } from "@/lib/whatsapp/agent/brain";
import { primaryChatFor, primaryMessageText, sendFromPrimary } from "@/lib/whatsapp/agent/primary";

/**
 * Accounts their owners registered on the site and that wait for activation. User's word of 2026-11-30:
 * the agent knows them, contacts their owners, confirms and sets the accounts up, and activates them.
 * Everything reads through the service-role functions of migration 20261130100000; before that
 * migration is applied every function here answers "nothing" and the agent works as it did.
 */

export type PendingSignup = {
  cafeId: string; name: string; nameEn: string | null; slug: string; category: string | null; phone: string;
  ownerName: string | null; createdAt: string; hasLogo: boolean; hasLocation: boolean;
  attempts: number; lastSentAt: string | null; teamNote: string | null; urgent: boolean; hold: boolean; gaveUpAt: string | null;
  /** The user asked for this account to be activated without waiting for its owner's answer. */
  activateFirst: boolean;
  /** The activity as the team reads it: the category's name, or what the owner wrote under «غير ذلك». */
  activity: string;
};

const HOUR = 3_600_000;
/** One reminder a day later, then the team is told and the agent stays silent. */
const REMINDER_AFTER = 24 * HOUR;
const MAX_ATTEMPTS = 2;
/** Older registrations are left to the team unless it asks for them. */
const MAX_AGE = 14 * 24 * HOUR;
const MIN_GAP = 3 * 60_000;
const HOURLY = 6;
const LOGIN = "https://barndaksa.com/login";

const str = (value: unknown) => (typeof value === "string" && value.trim() ? value.trim() : null);

/** Accounts that wait for activation, for one sign-in phone when given. Null when they cannot be read. */
export async function pendingSignups(phone?: string): Promise<PendingSignup[] | null> {
  try {
    const db = createAdminClient();
    const { data, error } = await db.rpc("agent_pending_signups", { p_phone: phone ?? null });
    if (error || !Array.isArray(data)) return null;
    const rows = (data as Record<string, unknown>[]).filter(row => row && typeof row.cafeId === "string" && typeof row.phone === "string" && typeof row.createdAt === "string");
    // An owner who chose «غير ذلك» wrote the activity in their own words: it is the activity, not "unknown".
    const others = rows.filter(row => row.category === "other").map(row => String(row.cafeId));
    const named = others.length ? (await db.from("cafes").select("id,business_category_custom_name").in("id", others)).data ?? [] : [];
    const custom = new Map(named.map(row => [String(row.id), str(row.business_category_custom_name)]));
    return rows.map(row => ({
      activity: activityLabel(str(row.category), custom.get(String(row.cafeId)) ?? null),
      cafeId: String(row.cafeId), name: str(row.name) ?? "", nameEn: str(row.nameEn), slug: str(row.slug) ?? "", category: str(row.category),
      phone: String(row.phone), ownerName: str(row.ownerName), createdAt: String(row.createdAt),
      hasLogo: row.hasLogo === true, hasLocation: row.hasLocation === true,
      attempts: Number(row.attempts) || 0, lastSentAt: str(row.lastSentAt), teamNote: str(row.teamNote),
      urgent: row.urgent === true, hold: row.hold === true, gaveUpAt: str(row.gaveUpAt), activateFirst: row.activateFirst === true,
    }));
  } catch {
    return null;
  }
}

const categoryLabel = (id: string | null) => BUSINESS_CATEGORIES.find(category => category.id === id)?.label ?? null;

/** A brand's activity in words: the category's name, or the owner's own words under «غير ذلك». */
export function activityLabel(category: string | null, customName: string | null): string {
  if (category === "other") return customName ? `${customName} (تصنيف خاص)` : "غير ذلك";
  return categoryLabel(category) ?? "غير محدد";
}

/** What the agent reads about a waiting account while it talks to its owner. */
export function signupContext(signup: PendingSignup): string {
  return [
    "حساب ينتظر التفعيل (العميل سجله بنفسه من موقعنا وما يقدر يدخله قبل التفعيل، وأنت تأكده وتضبطه وتفعله له)",
    `العلامة المسجلة: ${signup.name}${signup.nameEn ? ` · بالإنجليزي: ${signup.nameEn}` : ""}`,
    `النشاط المسجل: ${signup.activity}`,
    signup.ownerName ? `اسم صاحب الحساب المسجل: ${signup.ownerName}` : "",
    `اللوقو: ${signup.hasLogo ? "محفوظ في الحساب" : "ما انحفظ للحين"}`,
    `لوكيشن المحل: ${signup.hasLocation ? "مضبوط في الحساب" : "ما انضبط للحين"}`,
    signup.hold ? "فريق برندة طلب عدم تفعيل هذا الحساب: لا تختر activate_account أبداً، وقل للعميل إن الفريق بيتواصل معه، واختر escalate" : "",
    signup.activateFirst && !signup.hold ? "فريق برندة طلب تفعيل هذا الحساب بدون انتظار: اختر setup مع activate_account في ردك هذا حتى لو ما أكد بياناته، واختم ردك بسؤاله إذا يحتاج نضبط الحساب معه" : "",
    signup.teamNote ? `تعليمات فريق برندة لهذا الحساب: ${signup.teamNote}` : "",
  ].filter(Boolean).join("\n");
}

function missingParts(signup: PendingSignup, arabic: boolean): string[] {
  return [
    signup.hasLogo ? "" : arabic ? "لوقو المحل كصورة" : "your shop logo as an image",
    signup.hasLocation ? "" : arabic ? "لوكيشن المحل من قوقل ماب، رابط أو مشاركة موقع" : "your shop location from Google Maps, a link or a shared location",
  ].filter(Boolean);
}

const Message = z.object({ message: z.string() });

/** The agent's own first message to an owner who registered, or the one reminder. Written for that owner, with a plain fallback. */
async function composeSignupMessage(signup: PendingSignup, origin: CustomerOrigin, reminder: boolean): Promise<string> {
  const arabic = hasArabicDialect(origin.country);
  const missing = missingParts(signup, true);
  const written = await structuredCall(Message,
    `أنت فريق برندة، منصة بطاقات الولاء والمنيو الإلكتروني. صاحب محل سجل حسابه بنفسه من موقعنا وحسابه ينتظر التفعيل. اكتب له رسالة واتساب واحدة
${reminder
    ? "- هذا تذكير واحد بعد يوم من رسالتنا الأولى اللي ما رد عليها: سطرين أو ثلاثة، قل إن حسابه جاهز وينتظر منه الناقص عشان نفعله، وإننا موجودين متى ما حب. لا تلومه"
    : `- هذه أول رسالة منا له: ابدأ بالسلام وترحيب قصير، وناده باسمه إذا موجود، واذكر اسم محله وإن تسجيله وصلنا
- قل له إننا نجهز حسابه ونفعله له، واطلب منه الناقص في حسابه فقط كما هو مكتوب لك. إذا ما فيه ناقص لا تطلب شي
- اسأله يأكد إن اسم المحل ونشاطه المسجلين صحيحين`}
- ثلاثة إلى خمسة أسطر قصيرة بالكثير، بدون روابط، بدون عناوين ولا نجوم، رمز تعبيري واحد بالكثير، بدون نقطة في آخر الجمل
- لا تذكر أسعار ولا مدة ولا وعود، ولا تقول إن الحساب تفعّل
- طريقة الكلام: ${origin.speech}. لا تستخدم كلمة «وش»
- ${arabic ? "اكتب بالعربي" : "دولة رقمه غير عربية: اكتب الرسالة بالإنجليزي، واسم المنصة بالإنجليزي يكتب Branda بهذا الشكل بالضبط"}
- إذا فيه تعليمات من الفريق لهذا الحساب التزم بها في اللي تطلبه منه
- تكلم بصيغة الجمع باسم فريق برندة، ولا تستخدم اسم شخص من الفريق`,
    [
      `اسم المحل المسجل: ${signup.name}${signup.nameEn ? ` (${signup.nameEn})` : ""}`,
      `النشاط المسجل: ${signup.activity}`,
      `اسم صاحب الحساب: ${signup.ownerName ?? "غير معروف"}`,
      `دولة الرقم: ${origin.countryName}`,
      `الناقص في حسابه: ${missing.join(" + ") || "لا شي"}`,
      signup.teamNote ? `تعليمات الفريق: ${signup.teamNote}` : "",
    ].filter(Boolean).join("\n")).catch(() => null);
  const message = written?.message.trim();
  if (message && message.length <= 900) return message;

  const brand = arabic ? signup.name : signup.nameEn ?? signup.name;
  const need = missingParts(signup, arabic);
  if (!arabic) {
    return [
      reminder ? `Hello, the Branda team here again about "${brand}"` : `Hello${signup.ownerName ? ` ${signup.ownerName}` : ""}, this is the Branda team. We received your registration for "${brand}"`,
      need.length ? `To activate your account please send us ${need.join(", and ")}` : "Your account is ready for activation",
      reminder ? "We are here whenever you are ready" : "Please also confirm that the shop name and activity you registered are correct",
    ].join("\n");
  }
  return [
    reminder ? `السلام عليكم، معك فريق برندة بخصوص حساب «${brand}»` : `السلام عليكم${signup.ownerName ? ` ${signup.ownerName}` : ""}، معك فريق برندة ووصلنا تسجيل «${brand}»`,
    need.length ? `عشان نفعّل حسابك نحتاج منك ${need.join("، و")}` : "حسابك جاهز للتفعيل",
    reminder ? "وحنا موجودين متى ما حبيت" : "وأكد لنا إن اسم المحل ونشاطه المسجلين صحيحين",
  ].join("\n");
}

function riyadhHour(now = new Date()) {
  return Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Riyadh", hour: "2-digit", hour12: false }).format(now));
}

/** Both WhatsApp forms a sign-in phone may talk from: a Palestinian mobile also under +972. */
function chatForms(phone: string): string[] {
  const palestinian = phone.match(/^970(5[69]\d{7})$/);
  return [`${phone}@c.us`, ...(palestinian ? [`972${palestinian[1]}@c.us`] : [])];
}

type ContactResult = "sent" | "restricted" | "not_served" | "talking" | "claim_failed" | "send_failed";

/** Sends the agent's own message to the owner of one waiting account. Counted before sending: an uncertain send is never repeated. */
async function contactSignup(signup: PendingSignup, reminder: boolean): Promise<ContactResult> {
  const db = createAdminClient();
  if (isGreenApiBackupOnly()) return "restricted";
  const origin = customerOrigin(`${signup.phone}@c.us`);
  if (!origin.servable) return "not_served";
  // The owner already wrote after registering, or the team is in the chat: the conversation is live and needs no opener.
  const { data: chats } = await db.from("whatsapp_agent_chats").select("paused_until,last_in_at").in("chat_id", chatForms(signup.phone));
  const now = Date.now();
  if ((chats ?? []).some(chat => (chat.paused_until && Date.parse(chat.paused_until) > now) || (chat.last_in_at && Date.parse(chat.last_in_at) > Date.parse(signup.createdAt)))) return "talking";

  const at = new Date().toISOString();
  await db.from("whatsapp_agent_signups").upsert({ cafe_id: signup.cafeId, chat_id: `${signup.phone}@c.us` }, { onConflict: "cafe_id", ignoreDuplicates: true });
  const claimed = await db.from("whatsapp_agent_signups").update({ attempts: signup.attempts + 1, last_sent_at: at, urgent: false, updated_at: at })
    .eq("cafe_id", signup.cafeId).eq("attempts", signup.attempts).select("cafe_id");
  if (claimed.error || !claimed.data?.length) return "claim_failed";

  const chatId = await primaryChatFor(signup.phone);
  const message = await composeSignupMessage(signup, origin, reminder);
  await db.from("whatsapp_agent_chats").upsert({ chat_id: chatId, country: origin.country, updated_at: at }, { onConflict: "chat_id" });
  const sent = await sendFromPrimary(chatId, message).catch(() => null);
  if (!sent) return "send_failed";
  await db.from("whatsapp_agent_messages").insert({ chat_id: chatId, provider_id: sent === "unknown" ? null : sent, role: "agent", kind: "signup", body: message });
  await db.from("whatsapp_agent_chats").update({ last_reply_at: new Date().toISOString() }).eq("chat_id", chatId);
  await db.from("whatsapp_agent_signups").update({ chat_id: chatId }).eq("cafe_id", signup.cafeId);
  return "sent";
}

const tellTeam = (lines: string[]) => sendFromPrimary(BRANDA_TEAM_CHAT_ID, lines.filter(Boolean).join("\n")).catch(() => null);

/**
 * User's word of 2026-11-30: after an account is activated, whether the agent opened it or its owner
 * registered it and the agent only activated it, the owner is asked one question: set the account up
 * with us here, or on their own. The agent starts the setup only on a yes.
 */
export function setupOffer(arabic: boolean): string {
  return arabic
    ? "تحتاج نضبط حسابك معك من هنا؟ نجهز لك المكافأة وبطاقة الولاء والفروع في دقايق، وإذا تفضّل تضبطه بنفسك من لوحة التحكم خبرنا"
    : "Would you like us to set up your account with you here? We can prepare your reward, loyalty card and branches in a few minutes. If you prefer to set it up yourself from the dashboard, just let us know";
}

/**
 * The word to the owner of an account that was just activated, in their own chat: where to sign in, and
 * the question whether to set the account up together. An owner who registered chose the password
 * ("own_password"); an account the team opened gets its sign-in details in a message of its own, which
 * either went out ("sent") or is still to come from the team ("coming").
 */
export async function tellActivatedOwner(phone: string, signIn: "own_password" | "sent" | "coming" = "own_password"): Promise<boolean> {
  const db = createAdminClient();
  const origin = customerOrigin(`${phone}@c.us`);
  if (!origin.servable || isGreenApiBackupOnly()) return false;
  const arabic = hasArabicDialect(origin.country);
  const welcome = (arabic
    ? ["تم تفعيل حسابك في برندة 🎉", signIn === "own_password" ? `تقدر تدخل الحين من ${LOGIN} برقم جوالك وكلمة المرور اللي اخترتها وقت التسجيل` : signIn === "sent" ? `وصلتك بيانات الدخول في رسالة مستقلة، وتدخل من ${LOGIN}` : "بيانات الدخول بتوصلك من الفريق قريب", setupOffer(true)]
    : ["Your Branda account is now active 🎉", signIn === "own_password" ? `You can sign in at ${LOGIN} with your mobile number and the password you chose when you registered` : signIn === "sent" ? `Your sign-in details reached you in a separate message, and you sign in at ${LOGIN}` : "Your sign-in details will reach you from the team shortly", setupOffer(false)]).join("\n");
  const at = new Date().toISOString();
  const chatId = await primaryChatFor(phone);
  await db.from("whatsapp_agent_chats").upsert({ chat_id: chatId, country: origin.country, updated_at: at }, { onConflict: "chat_id" });
  const sent = await sendFromPrimary(chatId, welcome).catch(() => null);
  if (!sent) return false;
  await db.from("whatsapp_agent_messages").insert({ chat_id: chatId, provider_id: sent === "unknown" ? null : sent, role: "agent", kind: "signup", body: welcome });
  await db.from("whatsapp_agent_chats").update({ last_reply_at: new Date().toISOString() }).eq("chat_id", chatId);
  return true;
}

/**
 * Activates a waiting account without waiting for its owner's answer, then tells the owner where to
 * sign in and asks whether to set the account up together. Only when the user or the team asked for it.
 */
async function activateAndTell(signup: PendingSignup): Promise<"told" | "untold" | "failed"> {
  const result = await activateSignup(signup.cafeId, signup.phone);
  if (result !== "activated" && result !== "active") return "failed";
  return await tellActivatedOwner(signup.phone) ? "told" : "untold";
}

/**
 * Every minute, one step at most: the first message to an owner who registered, one reminder a day
 * later, or the word to the team that an owner never answered. User's word of 2026-11-30: owners are
 * messaged in the morning and working hours, so everything waits for Riyadh daytime unless the team
 * asked for an owner by quoting the notice. Spaced out and capped per hour.
 */
export async function runSignupContact(): Promise<string> {
  const db = createAdminClient();
  // Before the migration this read fails and the flow stays off.
  const { data: settings } = await db.from("whatsapp_agent_settings").select("enabled,only_chats,signup_activation").eq("id", true).maybeSingle();
  if (!settings?.enabled || settings.signup_activation !== true) return "off";
  // While the agent answers only its trial chats, an owner's reply would get no answer: nobody is messaged first.
  if (Array.isArray(settings.only_chats) && settings.only_chats.length) return "trial";
  const pending = await pendingSignups();
  if (!pending) return "unavailable";
  if (!pending.length) return "none";
  const now = Date.now();
  const hour = riyadhHour();
  const daytime = hour >= 10 && hour < 21;

  if (daytime) {
    for (const row of pending) {
      if (row.hold || row.gaveUpAt || row.attempts < MAX_ATTEMPTS || !row.lastSentAt || now - Date.parse(row.lastSentAt) < REMINDER_AFTER) continue;
      const { data: chats } = await db.from("whatsapp_agent_chats").select("last_in_at").in("chat_id", chatForms(row.phone));
      const answered = (chats ?? []).some(chat => chat.last_in_at && Date.parse(chat.last_in_at) > Date.parse(row.createdAt));
      const marked = await db.from("whatsapp_agent_signups").update({ gave_up_at: new Date().toISOString(), updated_at: new Date().toISOString() }).eq("cafe_id", row.cafeId).is("gave_up_at", null).select("cafe_id");
      if (answered || marked.error || !marked.data?.length) continue;
      await tellTeam([
        `حساب ينتظر التفعيل: «${row.name}» ما رد على رسالتين منا`,
        `الجوال: +${row.phone}`,
        "الحساب باقي غير مفعّل وما راح نراسله مرة ثانية",
        "رد باقتباس هذي الرسالة بتعليماتك، مثل: فعّله الحين",
      ]);
      return "gave_up";
    }
  }

  const { data: recent } = await db.from("whatsapp_agent_signups").select("last_sent_at").gte("last_sent_at", new Date(now - HOUR).toISOString());
  const times = (recent ?? []).map(row => Date.parse(String(row.last_sent_at)));
  const paced = times.length >= HOURLY || times.some(time => now - time < MIN_GAP);
  const candidates = pending.filter(row => {
    if (row.hold) return false;
    const age = now - Date.parse(row.createdAt);
    if (row.attempts === 0) return row.urgent || (daytime && age <= MAX_AGE);
    if (row.attempts < MAX_ATTEMPTS) return daytime && Boolean(row.lastSentAt) && now - Date.parse(row.lastSentAt!) >= REMINDER_AFTER;
    return false;
  // What the team asked for first, then the newest registration: its owner is the one still waiting by the phone.
  }).sort((a, b) => Number(b.urgent) - Number(a.urgent) || a.attempts - b.attempts || Date.parse(b.createdAt) - Date.parse(a.createdAt));

  for (const row of candidates.slice(0, 12)) {
    if (paced && !row.urgent) return "spacing";
    if (row.activateFirst && row.attempts === 0) {
      // The user asked for this account to be activated without waiting: activate, tell the owner, ask whether to set it up together.
      const origin = customerOrigin(`${row.phone}@c.us`);
      if (!origin.servable) continue;
      if (isGreenApiBackupOnly()) return "restricted";
      const at = new Date().toISOString();
      const claimed = await db.from("whatsapp_agent_signups").update({ attempts: 1, last_sent_at: at, urgent: false, updated_at: at })
        .eq("cafe_id", row.cafeId).eq("attempts", 0).select("cafe_id");
      if (claimed.error || !claimed.data?.length) return "claim_failed";
      const told = await activateAndTell(row);
      if (told === "failed") {
        // Never tried twice on its own, and no reminder follows a message that was never sent.
        await db.from("whatsapp_agent_signups").update({ attempts: MAX_ATTEMPTS, gave_up_at: at, updated_at: at }).eq("cafe_id", row.cafeId);
        await tellTeam([`حساب ينتظر التفعيل: تعذر تفعيل «${row.name}» آلياً`, `الجوال: +${row.phone}`, "فعّله من لوحة الإدارة"]);
        return "activate_failed";
      }
      await tellTeam([
        `✅ تفعّل حساب «${row.name}»`,
        `الجوال: +${row.phone}`,
        told === "untold" ? "بس تعذر إبلاغ صاحبه على الواتساب" : "بلغنا صاحبه وسألناه إذا يحتاج نضبط الحساب معه",
      ]);
      return "activated";
    }
    const result = await contactSignup(row, row.attempts > 0);
    // A live conversation or an unserved country is skipped without a message; the next account gets its turn.
    if (result === "talking" || result === "not_served") continue;
    if (result === "sent" && row.attempts === 0) {
      const need = missingParts(row, true);
      await tellTeam([
        `حساب ينتظر التفعيل: راسلنا «${row.name}»`,
        `الجوال: +${row.phone}`,
        need.length ? "طلبنا منه اللوقو واللوكيشن وتأكيد بياناته، وأول ما يرد نضبط حسابه ونفعله" : "طلبنا منه تأكيد بياناته، وأول ما يرد نفعّل حسابه",
        "لو عندك تعليمات له رد باقتباس هذي الرسالة",
      ]);
    }
    return result;
  }
  return "none";
}

/** Activates one waiting account through the service-role function. The owner's sign-in phone is checked there. */
export async function activateSignup(cafeId: string, phone: string): Promise<"activated" | "active" | "existing" | "hold" | "not_owner" | "failed"> {
  const { data, error } = await createAdminClient().rpc("agent_activate_signup", { p_cafe: cafeId, p_phone: phone });
  if (error) {
    const message = String(error.message ?? "");
    return message.includes("AGENT_SIGNUP_ON_HOLD") ? "hold" : message.includes("AGENT_NOT_OWNER") ? "not_owner" : "failed";
  }
  return data === "activated" || data === "active" || data === "existing" ? data : "failed";
}

const NOTICE_HEAD = /^(تسجيل ذاتي جديد ينتظر تفعيل الحساب|حساب ينتظر التفعيل)/;
const Order = z.object({ intent: z.enum(["proceed", "activate_now", "hold", "unclear"]), note: z.string() });

/**
 * The team answered a registration notice by quoting it: an instruction for the agent about that
 * account, never a message for the customer. Returns true when the message was about a waiting account.
 */
export async function handleTeamSignupMessage(text: string, quoted: string | null): Promise<boolean> {
  if (!quoted) return false;
  const db = createAdminClient();
  // A quoted customer notice or relayed answer belongs to that customer's conversation.
  const known = await db.from("whatsapp_agent_messages").select("id").eq("provider_id", quoted).limit(1);
  if (known.error || known.data?.length) return false;
  // A quoted account request is answered by the drafts handler.
  const draft = await db.from("whatsapp_agent_drafts").select("id").eq("notice_provider_id", quoted).limit(1);
  if (draft.error || draft.data?.length) return false;
  const quotedText = (await primaryMessageText(BRANDA_TEAM_CHAT_ID, quoted).catch(() => null))?.trim();
  if (!quotedText || !NOTICE_HEAD.test(quotedText)) return false;
  const phone = accountPhone(quotedText.match(/الجوال:\s*\+?([\d\s]{8,20})/)?.[1] ?? "");
  if (!phone) return false;
  const list = await pendingSignups(phone);
  if (!list) return false;
  const say = (message: string) => sendFromPrimary(BRANDA_TEAM_CHAT_ID, message).catch(() => null);
  const signup = list[0];
  if (!signup) { await say("هذا الحساب ما عاد ينتظر التفعيل ✅"); return true; }

  const order = await structuredCall(Order,
    `أنت تفسر رد مدير منصة برندة على تنبيه حساب سجله صاحبه من الموقع وينتظر التفعيل. الوكيل في العادة يراسل صاحب الحساب على الواتساب، يطلب اللوقو واللوكيشن، يضبط الحساب ثم يفعله
- proceed: المدير يبي الوكيل يتواصل مع العميل ويكمل الخطوات المعتادة، حتى لو ختم كلامه بطلب التفعيل بعد الضبط، أو أعطى تعليمات إضافية للوكيل، أو رد بموافقة قصيرة مثل «موافق» أو «تمام» بدون تفاصيل
- activate_now: المدير يبي الحساب يتفعل فوراً الحين بدون انتظار رد العميل ولا بياناته
- hold: المدير يبي الوكيل ما يراسل هذا العميل وما يفعل حسابه، مثل حساب وهمي أو مكرر أو الفريق بيتولاه بنفسه
- unclear: ما فهمت المطلوب
اكتب في note تعليمات المدير للوكيل بصياغة قصيرة وواضحة كما قالها بدون إضافة من عندك. اتركها فاضية إذا ما فيه تعليمات غير الخطوات المعتادة`,
    `التنبيه: ${quotedText.slice(0, 1200)}\n\nرد المدير: ${text.slice(0, 1500)}`).catch(() => null);
  if (!order || order.intent === "unclear") {
    await say(`ما فهمت المطلوب لحساب «${signup.name}». اكتب مثلاً: تواصل معه، أو فعّله الحين، أو لا تفعّله`);
    return true;
  }

  await say(await steerSignup(signup, order.intent, order.note));
  return true;
}

/**
 * What the team asked about one waiting account, carried out: the usual steps now ("proceed"), activation
 * without waiting ("activate_now"), leaving the account alone ("hold"), or only keeping an instruction
 * for the agent ("note"). Returns the line for the team. Used for an answer that quotes a registration
 * notice and for the team's own conversation with the agent.
 */
export async function steerSignup(signup: PendingSignup, intent: "proceed" | "activate_now" | "hold" | "note", instruction: string): Promise<string> {
  const db = createAdminClient();
  const at = new Date().toISOString();
  const note = instruction.trim().slice(0, 1000);
  await db.from("whatsapp_agent_signups").upsert({ cafe_id: signup.cafeId, chat_id: `${signup.phone}@c.us` }, { onConflict: "cafe_id", ignoreDuplicates: true });
  const save = (patch: Record<string, unknown>) => db.from("whatsapp_agent_signups").update({ ...patch, ...(note ? { team_note: note } : {}), updated_at: at }).eq("cafe_id", signup.cafeId);
  const origin = customerOrigin(`${signup.phone}@c.us`);

  if (intent === "note") {
    if (!note) return `اكتب لي التعليمات اللي تبغاها لحساب «${signup.name}»`;
    const saved = await save({});
    return saved.error ? "تعذر حفظ التعليمات الحين، جرب مرة ثانية" : `حفظت تعليماتك لحساب «${signup.name}» وبنمشي عليها معه`;
  }

  if (intent === "hold") {
    const saved = await save({ hold: true, urgent: false });
    return saved.error ? "تعذر حفظ التعليمات الحين، جرب مرة ثانية" : `تمام، ما راح نراسل «${signup.name}» ولا نفعّل حسابه. تقدر تفعّله من لوحة الإدارة متى ما حبيت`;
  }

  if (!origin.servable) {
    await save({ urgent: false });
    return `رقم «${signup.name}» من دولة ما نفتح لها حسابات حالياً، فما راسلناه ولا فعّلناه`;
  }

  if (intent === "activate_now") {
    await save({ hold: false, urgent: false });
    const told = await activateAndTell(signup);
    if (told === "failed") return `تعذر تفعيل حساب «${signup.name}» الحين، فعّله من لوحة الإدارة`;
    return `✅ تفعّل حساب «${signup.name}»${told === "told" ? " وبلغنا صاحبه وسألناه إذا يحتاج نضبط الحساب معه" : "، بس تعذر إبلاغ صاحبه على الواتساب"}`;
  }

  // proceed: the usual steps, starting now whatever the hour because the team asked.
  const saved = await save({ hold: false, urgent: signup.attempts === 0 });
  if (saved.error) return "تعذر حفظ التعليمات الحين، جرب مرة ثانية";
  if (signup.attempts > 0) return `وصلت تعليماتك ✅ سبق وراسلنا «${signup.name}» وننتظر رده، وبنمشي على تعليماتك معه`;
  const result = await contactSignup({ ...signup, teamNote: note || signup.teamNote, hold: false }, false);
  if (result === "talking") await db.from("whatsapp_agent_signups").update({ urgent: false }).eq("cafe_id", signup.cafeId);
  return result === "sent" ? `تمام ✅ راسلنا «${signup.name}» الحين وطلبنا منه الناقص في حسابه، وأول ما يرد نضبط حسابه ونفعّله ونبلغك`
    : result === "talking" ? `وصلت تعليماتك ✅ «${signup.name}» في محادثة معنا وبنكمل معه عليها`
      : result === "send_failed" ? `وصلت تعليماتك، بس ما تأكدنا إن الرسالة وصلت لـ«${signup.name}»، راجع محادثته`
        : `وصلت تعليماتك، وتعذر الإرسال لـ«${signup.name}» الحين، وبنحاول مرة ثانية بعد شوي`;
}
