import "server-only";
import { EXPLAIN_ONLY } from "@/lib/whatsapp/agent/explain-only-text";
import { z } from "zod/v4";
import { createAdminClient } from "@/lib/supabase/admin";
import { BRANDA_TEAM_CHAT_ID } from "@/lib/whatsapp/green-api";
import { OWNER_GUIDES_LINK } from "@/lib/whatsapp/owner-guide";
import { BUSINESS_CATEGORIES } from "@/lib/platform/business-categories";
import { accountPhone, customerOrigin, hasArabicDialect, type CustomerOrigin } from "@/lib/whatsapp/agent/dialect";
import { structuredCall } from "@/lib/whatsapp/agent/brain";
import { canStartChats, lineOfChat, primaryChatFor, primaryChatHistory, primaryMessageText, sendFromPrimary } from "@/lib/whatsapp/agent/primary";
import { heldForTeam } from "@/lib/whatsapp/agent/hold";

/**
 * Accounts their owners registered on the site and that wait for activation. The agent knows them and helps
 * an owner who writes to it. User's word of 2026-12-01, after the primary number was restricted: the agent
 * does not message these owners on its own any more, and an account is activated only when the team says so
 * (by quoting its notice, or in the team's conversation with the agent). This replaces the word of
 * 2026-11-30 under which the agent contacted every new registration and activated it itself.
 * Everything reads through the service-role functions of migration 20261130100000.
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
    "حساب ينتظر التفعيل (العميل سجله بنفسه من موقعنا وما يقدر يدخله قبل التفعيل. أنت تأكد بياناته وتضبطه له، والتفعيل يسويه فريق برندة)",
    `العلامة المسجلة: ${signup.name}${signup.nameEn ? ` · بالإنجليزي: ${signup.nameEn}` : ""}`,
    `النشاط المسجل: ${signup.activity}`,
    signup.ownerName ? `اسم صاحب الحساب المسجل: ${signup.ownerName}` : "",
    `اللوقو: ${signup.hasLogo ? "محفوظ في الحساب" : "ما انحفظ للحين"}`,
    `لوكيشن المحل: ${signup.hasLocation ? "مضبوط في الحساب" : "ما انضبط للحين"}`,
    signup.hold ? "فريق برندة طلب عدم تفعيل هذا الحساب: لا تختر activate_account أبداً، وقل للعميل إن الفريق بيتواصل معه، واختر escalate" : "",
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

/** Both WhatsApp forms a sign-in phone may talk from: a Palestinian mobile also under +972. */
function chatForms(phone: string): string[] {
  const palestinian = phone.match(/^970(5[69]\d{7})$/);
  return [`${phone}@c.us`, ...(palestinian ? [`972${palestinian[1]}@c.us`] : [])];
}

type ContactResult = "sent" | "restricted" | "not_served" | "talking" | "claim_failed" | "send_failed";

/**
 * Sends the agent's own message to the owner of one waiting account, only when the team asked for that owner.
 * From the primary number, and not at all while it is not linked. Counted before sending: an uncertain send is never repeated.
 */
async function contactSignup(signup: PendingSignup, reminder: boolean): Promise<ContactResult> {
  const db = createAdminClient();
  if (!await canStartChats()) return "restricted";
  const origin = customerOrigin(`${signup.phone}@c.us`);
  if (!origin.servable) return "not_served";
  // The owner already wrote after registering, or the team is in the chat: the conversation is live and needs no opener.
  const { data: chats } = await db.from("whatsapp_agent_chats").select("chat_id,paused_until,last_in_at,escalated_at").in("chat_id", chatForms(signup.phone));
  const now = Date.now();
  // A question waiting for the team keeps every automatic message away from this owner
  for (const chat of chats ?? []) if (await heldForTeam(chat.chat_id, chat.escalated_at)) return "talking";
  if ((chats ?? []).some(chat => (chat.paused_until && Date.parse(chat.paused_until) > now) || (chat.last_in_at && Date.parse(chat.last_in_at) > Date.parse(signup.createdAt)))) return "talking";

  const at = new Date().toISOString();
  await db.from("whatsapp_agent_signups").upsert({ cafe_id: signup.cafeId, chat_id: `${signup.phone}@c.us` }, { onConflict: "cafe_id", ignoreDuplicates: true });
  const claimed = await db.from("whatsapp_agent_signups").update({ attempts: signup.attempts + 1, last_sent_at: at, urgent: false, updated_at: at })
    .eq("cafe_id", signup.cafeId).eq("attempts", signup.attempts).select("cafe_id");
  if (claimed.error || !claimed.data?.length) return "claim_failed";

  const chatId = await primaryChatFor(signup.phone);
  const message = await composeSignupMessage(signup, origin, reminder);
  await db.from("whatsapp_agent_chats").upsert({ chat_id: chatId, country: origin.country, updated_at: at }, { onConflict: "chat_id" });
  const sent = await sendFromPrimary(chatId, message, "primary").catch(() => null);
  if (!sent) return "send_failed";
  await db.from("whatsapp_agent_messages").insert({ chat_id: chatId, provider_id: sent === "unknown" ? null : sent, role: "agent", kind: "signup", body: message });
  await db.from("whatsapp_agent_chats").update({ last_reply_at: new Date().toISOString() }).eq("chat_id", chatId);
  await db.from("whatsapp_agent_signups").update({ chat_id: chatId }).eq("cafe_id", signup.cafeId);
  return "sent";
}

/**
 * User's word of 2026-11-30: after an account is activated, whether the agent opened it or its owner
 * registered it and the agent only activated it, the owner is asked one question: set the account up
 * with us here, or on their own. The agent starts the setup only on a yes.
 */
export function setupOffer(arabic: boolean): string {
  // User's word of 2026-12-09: the agent sets nothing up itself, it explains how the owner does it
  if (EXPLAIN_ONLY) return arabic
    ? "تضبط المكافأة وبطاقة الولاء والفروع من لوحة التحكم، وإذا وقفت عند أي خطوة اسألنا هنا ونشرح لك طريقتها"
    : "You set up your reward, loyalty card and branches from the dashboard. If you get stuck at any step, ask us here and we will explain how";
  return arabic
    ? "تحتاج نضبط حسابك معك من هنا؟ نجهز لك المكافأة وبطاقة الولاء والفروع في دقايق، وإذا تفضّل تضبطه بنفسك من لوحة التحكم خبرنا"
    : "Would you like us to set up your account with you here? We can prepare your reward, loyalty card and branches in a few minutes. If you prefer to set it up yourself from the dashboard, just let us know";
}

/**
 * The word to the owner of an account that was just activated: where to sign in, and the question whether to
 * set the account up together. An owner who registered chose the password ("own_password"); an account the
 * team opened gets its sign-in details in a message of its own, which either went out ("sent") or is still
 * to come from the team ("coming"). With `replyIn` the owner is already talking to us and is answered in
 * that chat, on the number they wrote to. Without it the agent would be starting a chat: that leaves from
 * the primary number only, and not at all while it is not linked.
 * User's word of 2026-12-01 («رقم الاشعارات لا يرسل رسائل التفعيل للعملاء يعني البراند اللي ينشئ حسابه بنفسه
 * لا يرسل له رسائل تفعيل»): an owner who registered on the site gets no activation message from the
 * notifications number, also when that is the number they are writing to.
 */
export async function tellActivatedOwner(phone: string, signIn: "own_password" | "sent" | "coming" = "own_password", replyIn?: string): Promise<boolean> {
  const db = createAdminClient();
  const origin = customerOrigin(`${phone}@c.us`);
  if (!origin.servable) return false;
  if (!replyIn && !await canStartChats()) return false;
  if (replyIn && signIn === "own_password" && await lineOfChat(replyIn) === "notifications") return false;
  const arabic = hasArabicDialect(origin.country);
  const welcome = (arabic
    ? ["تم تفعيل حسابك في برندة 🎉", signIn === "own_password" ? `تقدر تدخل الحين من ${LOGIN} برقم جوالك وكلمة المرور اللي اخترتها وقت التسجيل` : signIn === "sent" ? `وصلتك بيانات الدخول في رسالة مستقلة، وتدخل من ${LOGIN}` : "بيانات الدخول بتوصلك من الفريق قريب", `شرح حسابك في ثلاثة مقاطع قصيرة: ${OWNER_GUIDES_LINK}`, setupOffer(true)]
    : ["Your Branda account is now active 🎉", signIn === "own_password" ? `You can sign in at ${LOGIN} with your mobile number and the password you chose when you registered` : signIn === "sent" ? `Your sign-in details reached you in a separate message, and you sign in at ${LOGIN}` : "Your sign-in details will reach you from the team shortly", `Three short videos on your account: ${OWNER_GUIDES_LINK}`, setupOffer(false)]).join("\n");
  const at = new Date().toISOString();
  const chatId = replyIn ?? await primaryChatFor(phone);
  if (!replyIn) await db.from("whatsapp_agent_chats").upsert({ chat_id: chatId, country: origin.country, updated_at: at }, { onConflict: "chat_id" });
  const sent = await (replyIn ? sendFromPrimary(chatId, welcome) : sendFromPrimary(chatId, welcome, "primary")).catch(() => null);
  if (!sent) return false;
  await db.from("whatsapp_agent_messages").insert({ chat_id: chatId, provider_id: sent === "unknown" ? null : sent, role: "agent", kind: "signup", body: welcome });
  await db.from("whatsapp_agent_chats").update({ last_reply_at: new Date().toISOString() }).eq("chat_id", chatId);
  return true;
}

/**
 * Activates a waiting account on the team's word. User's word of 2026-12-01: the agent does not message
 * owners who registered on the site, so the owner is told only when they are already talking to us (they
 * wrote after registering): then it is an answer in their own chat. Otherwise the activation is silent.
 * Later the same day: it is silent as well when the owner is talking to us on the notifications number,
 * which sends no activation message. Such an owner is answered when they write again.
 */
async function activateAndTell(signup: PendingSignup): Promise<"told" | "silent" | "untold" | "failed"> {
  const result = await activateSignup(signup.cafeId, signup.phone);
  if (result !== "activated" && result !== "active") return "failed";
  const { data: chats } = await createAdminClient().from("whatsapp_agent_chats").select("chat_id,last_in_at,line").in("chat_id", chatForms(signup.phone));
  const talking = (chats ?? []).filter(chat => chat.last_in_at && Date.parse(chat.last_in_at) > Date.parse(signup.createdAt))
    .sort((a, b) => Date.parse(String(b.last_in_at)) - Date.parse(String(a.last_in_at)))[0];
  if (!talking || talking.line === "notifications") return "silent";
  return await tellActivatedOwner(signup.phone, "own_password", String(talking.chat_id)) ? "told" : "untold";
}

/**
 * The minute job's step for waiting accounts. User's word of 2026-12-01: the agent sends these owners nothing
 * on its own, no first message, no reminder and no activation, so the step does nothing. A waiting account
 * moves only when its owner writes to us or when the team says what to do with it (`steerSignup`).
 */
export async function runSignupContact(): Promise<string> {
  return "by_order";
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
 * A bare yes from the team. User's word of 2026-12-01: «اقول له موافق ويفعل الحساب». Under a registration notice
 * it activates that account, with no model call and no message to its owner. A yes that quotes the notice may
 * be any short agreement; one that quotes nothing must be a word of approval or activation, because «تمام»
 * alone is also how a person only acknowledges a message.
 */
const APPROVAL_WORD = /^(موافق|اوافق|أوافق|اعتمد|اعتمده|فعّ?ل|فعّ?له|فعّ?ل الحساب|فعّ?له الحين|موافق فعّ?له)[\s.!،✅👍]*$/u;
const BARE_APPROVAL = /^(موافق|اوافق|أوافق|تمام|اوكي|أوكي|اوك|أوك|ok|okay|اعتمد|اعتمده|فعّ?ل|فعّ?له|فعّ?ل الحساب|فعّ?له الحين|موافق فعّ?له)[\s.!،✅👍]*$/iu;
const noticePhone = (notice: string) => accountPhone(notice.match(/الجوال:\s*\+?([\d\s]{8,20})/)?.[1] ?? "");

/**
 * A bare yes written without quoting anything. It belongs to a registration notice only when that notice is
 * the last thing our number sent in the team chat, so a yes to an account request or to a question of the
 * agent is never taken for it. Several notices in a row for accounts that still wait: the team is asked to
 * quote the one it means, and no account is activated on a guess. Returns true when the message was handled.
 */
async function approveLastNotice(text: string): Promise<boolean> {
  if (!APPROVAL_WORD.test(text.trim())) return false;
  const ours = (await primaryChatHistory(BRANDA_TEAM_CHAT_ID, 12)).filter(line => line.mine);
  const trailing: string[] = [];
  for (let index = ours.length - 1; index >= 0 && NOTICE_HEAD.test(ours[index].text.trim()); index--) trailing.push(ours[index].text.trim());
  if (!trailing.length) return false;
  const phones = [...new Set(trailing.map(noticePhone).filter((phone): phone is string => Boolean(phone)))];
  const waiting: PendingSignup[] = [];
  for (const phone of phones) {
    const list = await pendingSignups(phone);
    if (!list) return false;
    if (list[0]) waiting.push(list[0]);
  }
  if (!waiting.length) return false;
  const say = (message: string) => sendFromPrimary(BRANDA_TEAM_CHAT_ID, message).catch(() => null);
  if (waiting.length > 1) {
    await say(`عندك ${waiting.length} حسابات تنتظر التفعيل: ${waiting.map(signup => `«${signup.name}»`).join("، ")}\nرد «موافق» باقتباس تنبيه الحساب اللي تقصده`);
    return true;
  }
  await say(await steerSignup(waiting[0], "activate_now", ""));
  return true;
}

/**
 * The team answered a registration notice: an instruction for the agent about that account, never a message
 * for the customer. By quoting the notice, or with a bare yes right after it. Returns true when the message
 * was about a waiting account.
 */
export async function handleTeamSignupMessage(text: string, quoted: string | null): Promise<boolean> {
  if (!quoted) return approveLastNotice(text);
  const db = createAdminClient();
  // A quoted customer notice or relayed answer belongs to that customer's conversation.
  const known = await db.from("whatsapp_agent_messages").select("id").eq("provider_id", quoted).limit(1);
  if (known.error || known.data?.length) return false;
  // A quoted account request is answered by the drafts handler.
  const draft = await db.from("whatsapp_agent_drafts").select("id").eq("notice_provider_id", quoted).limit(1);
  if (draft.error || draft.data?.length) return false;
  const quotedText = (await primaryMessageText(BRANDA_TEAM_CHAT_ID, quoted).catch(() => null))?.trim();
  if (!quotedText || !NOTICE_HEAD.test(quotedText)) return false;
  const phone = noticePhone(quotedText);
  if (!phone) return false;
  const list = await pendingSignups(phone);
  if (!list) return false;
  const say = (message: string) => sendFromPrimary(BRANDA_TEAM_CHAT_ID, message).catch(() => null);
  const signup = list[0];
  if (!signup) { await say("هذا الحساب ما عاد ينتظر التفعيل ✅"); return true; }

  if (BARE_APPROVAL.test(text.trim())) { await say(await steerSignup(signup, "activate_now", "")); return true; }

  const order = await structuredCall(Order,
    `أنت تفسر رد مدير منصة برندة على تنبيه حساب سجله صاحبه من الموقع وينتظر التفعيل. المدير هو اللي يقرر التفعيل، والوكيل ما يراسل صاحب الحساب إلا إذا المدير طلب ذلك صراحة
- activate_now: المدير موافق على الحساب أو يبي الحساب يتفعل: رد بموافقة مثل «موافق» أو «تمام» أو «اعتمده»، أو طلب التفعيل مثل «فعّله»، حتى لو أضاف تعليمات للوكيل
- proceed: المدير طلب صراحة إن الوكيل يتواصل مع صاحب الحساب أو يجهز الحساب معه قبل التفعيل، مثل «تواصل معه» أو «كلمه واضبط حسابه»
- hold: المدير يبي الوكيل ما يراسل هذا العميل وما يفعل حسابه، مثل حساب وهمي أو مكرر أو الفريق بيتولاه بنفسه
- unclear: ما فهمت المطلوب
اكتب في note تعليمات المدير للوكيل بصياغة قصيرة وواضحة كما قالها بدون إضافة من عندك. اتركها فاضية إذا ما فيه تعليمات غير الموافقة أو التفعيل`,
    `التنبيه: ${quotedText.slice(0, 1200)}\n\nرد المدير: ${text.slice(0, 1500)}`).catch(() => null);
  if (!order || order.intent === "unclear") {
    await say(`ما فهمت المطلوب لحساب «${signup.name}». اكتب مثلاً: موافق، أو تواصل معه، أو لا تفعّله`);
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
    return `✅ تفعّل حساب «${signup.name}»${told === "told" ? " وبلغنا صاحبه في محادثته معنا وسألناه إذا يحتاج نضبط الحساب معه"
      : told === "untold" ? "، وصاحبه يكلمنا بس تعذر إبلاغه على الواتساب" : " بدون ما نراسل صاحبه"}`;
  }

  // proceed: the usual steps, starting now whatever the hour because the team asked.
  const saved = await save({ hold: false, urgent: signup.attempts === 0 });
  if (saved.error) return "تعذر حفظ التعليمات الحين، جرب مرة ثانية";
  if (signup.attempts > 0) return `وصلت تعليماتك ✅ سبق وراسلنا «${signup.name}» وننتظر رده، وبنمشي على تعليماتك معه`;
  const result = await contactSignup({ ...signup, teamNote: note || signup.teamNote, hold: false }, false);
  if (result !== "sent") await db.from("whatsapp_agent_signups").update({ urgent: false }).eq("cafe_id", signup.cafeId);
  return result === "sent" ? `تمام ✅ راسلنا «${signup.name}» الحين وطلبنا منه الناقص في حسابه، وأول ما يرد نضبط حسابه ونبلغك عشان تفعّله`
    : result === "talking" ? `وصلت تعليماتك ✅ «${signup.name}» في محادثة معنا وبنكمل معه عليها`
      : result === "restricted" ? `ما راسلنا «${signup.name}»: الرقم الأساسي مو مربوط الحين، والوكيل ما يبدأ محادثة إلا منه. قل لي مرة ثانية لما يرجع`
        : result === "send_failed" ? `وصلت تعليماتك، بس ما تأكدنا إن الرسالة وصلت لـ«${signup.name}»، راجع محادثته`
          : `وصلت تعليماتك، وتعذر الإرسال لـ«${signup.name}» الحين. قل لي مرة ثانية بعد شوي`;
}
