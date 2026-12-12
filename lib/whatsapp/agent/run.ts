import "server-only";
import { randomUUID } from "node:crypto";
import { after } from "next/server";
import { couponsOpenFor } from "@/lib/coupons/access";
import { COUPON_GUIDE } from "@/lib/whatsapp/agent/coupon-guide";
import { createAdminClient } from "@/lib/supabase/admin";
import { BRANDA_NOTIFICATIONS_TEAM_CHAT_ID, BRANDA_TEAM_CHAT_ID } from "@/lib/whatsapp/green-api";
import { accountPhone, customerOrigin, isServedCountry, regionName } from "@/lib/whatsapp/agent/dialect";
import { findMapLink, resolveMapLink } from "@/lib/whatsapp/agent/maps";
import { decideReply, type HistoryItem } from "@/lib/whatsapp/agent/brain";
import { transcribeMedia } from "@/lib/whatsapp/agent/media";
import { downloadPrimaryMedia, lineCanReply, lineOfChat, markPrimaryChatRead, onLine, primaryChatHistory, rememberChatLine, sendFileFromPrimary, sendFromPrimary, sendUploadFromPrimary, type AgentLine } from "@/lib/whatsapp/agent/primary";
import { ACTIVATION_ASKED, applyOwnerSetup, brandsCreatedForChat, ownedBrands, ownerSetupContext, type OwnedBrand, type SetupOutcome } from "@/lib/whatsapp/agent/owner-setup";
import { createDraftFromLead, handleTeamDraftMessage, isTeamMemberChat } from "@/lib/whatsapp/agent/drafts";
import { stopOutreachFor } from "@/lib/whatsapp/agent/outreach";
import { handleRenewalAnswer } from "@/lib/whatsapp/agent/renewal-reminders";
import { handleTeamSignupMessage, pendingSignups, signupContext } from "@/lib/whatsapp/agent/signups";
import { handleTeamConversation } from "@/lib/whatsapp/agent/team-chat";
import { deliverTeamAnswer, readTeamOrder, type TeamAnswerDeps } from "@/lib/whatsapp/agent/team-order";
import { heldForTeam, holdUntilWord, openHandoff } from "@/lib/whatsapp/agent/hold";
import { EXPLAIN_ONLY, HOLD_UNTIL_WORD_FROM, RELEASE_KIND, RELEASED_CONTEXT, disclosedIn, findContinueChats, handedOverReply, readContinueCommand, releaseChat, releasedSinceHandoff, withDisclosure } from "@/lib/whatsapp/agent/explain-only";

// A personal chat: a phone number, or a WhatsApp account with a username whose number is hidden (@lid)
const PERSONAL_CHAT = /^(?:[1-9]\d{5,15}@c\.us|\d{6,25}@lid)$/;

/**
 * User's word of 2026-12-04: the team writes by hand to owners whose accounts sit idle («حسابك في برندة جاهز، وباقي
 * لك ثلاث خطوات…») and sends the «باقي لك ثلاث خطوات» clip after it. Those messages do not hand the chat to the team:
 * when the owner answers, the agent carries on with the three steps instead of asking how it can help.
 */
const REENGAGE = /باقي لك ثلاث خطوات|حسابك في برندة جاهز/;
export function isReengageText(text: string | null | undefined): boolean { return !!text && REENGAGE.test(text); }
async function reengagedRecently(chatId: string): Promise<boolean> {
  const since = new Date(Date.now() - 30 * 60_000).toISOString();
  const { data } = await createAdminClient().from("whatsapp_agent_messages").select("body").eq("chat_id", chatId).eq("role", "team").gte("created_at", since).order("created_at", { ascending: false }).limit(5);
  return (data ?? []).some(row => isReengageText(row.body));
}
const REENGAGE_CONTEXT = "هذا صاحب حساب في برندة ما كمل تجهيز حسابه، والفريق أرسل له رسالة «حسابك في برندة جاهز، وباقي لك ثلاث خطوات» ومعها مقطع الشرح، وهو يرد عليها الحين. "
  + "لا ترحب من جديد ولا تسأله «كيف أقدر أساعدك»: كمل معه مباشرة على الخطوات الثلاث. اعرض عليه نضبط حسابه معه الحين من هنا (المكافأة وبطاقة الولاء والفروع) حسب قسم تجهيز الحساب، "
  + "وإذا وافق ابدأ فوراً بأول سؤال. وإذا قال يبي يضبطه بنفسه فدله على لوحة التحكم وصفحة الشروحات https://barndaksa.com/guides وقل له يرد علينا إذا وقف عند أي خطوة. "
  + "وإذا سأل عن شي ثاني فجاوبه ثم ارجع للخطوات بلطف";
/** User's limit of 2026-11-29: the agent waits at most a few seconds after the customer's last message. */
const DEBOUNCE_MS = 5_000;

type Settings = {
  enabled: boolean; forward_url: string | null; forward_types: string[]; pause_hours: number; only_chats: string[];
  /** The notifications number's instance and the token its webhook carries, set when the agent was put on that number. */
  notifications_instance?: string | null; notifications_webhook_token?: string | null;
};

export async function agentSettings(): Promise<Settings | null> {
  const db = createAdminClient();
  const base = "enabled,forward_url,forward_types,pause_hours,only_chats";
  const wide = await db.from("whatsapp_agent_settings").select(`${base},notifications_instance,notifications_webhook_token`).eq("id", true).maybeSingle();
  if (!wide.error) return wide.data as unknown as Settings | null;
  // Before migration 20261201010000 the two columns do not exist: the agent works on the primary number alone, as it did.
  const narrow = await db.from("whatsapp_agent_settings").select(base).eq("id", true).maybeSingle();
  if (narrow.error) throw new Error("AGENT_SETTINGS_UNAVAILABLE");
  return narrow.data as unknown as Settings | null;
}

/** Numbers that belong to Branda itself never get an automatic reply: the team's, the notifications number and the primary number. */
function isOwnNumber(chatId: string) {
  return chatId === BRANDA_TEAM_CHAT_ID || chatId === BRANDA_NOTIFICATIONS_TEAM_CHAT_ID || ["966558891694@c.us", "966508333556@c.us"].includes(chatId);
}

/** Replies an hour on the notifications number, which also carries verification codes: fewer than on the primary. */
const NOTIFICATIONS_HOURLY = 60;
/**
 * User's word of 2026-12-12 («الرقم الاساسي يرسل ل رقمي 0508424401 ورقم الاشعارات والرسائل يرسل للرقم الثاني»): a
 * customer who needs the team is announced by the number the customer wrote to, the primary to the user's own phone and
 * the notifications number to the second team phone. It replaces the rule of 2026-12-10 that sent every notice from the
 * primary to the notifications number
 */
function teamChatOf(line: AgentLine) {
  return line === "notifications" ? BRANDA_NOTIFICATIONS_TEAM_CHAT_ID : BRANDA_TEAM_CHAT_ID;
}

type FileData = { downloadUrl?: string; caption?: string; mimeType?: string; fileName?: string };
type MessageData = {
  typeMessage?: string;
  textMessageData?: { textMessage?: string };
  extendedTextMessageData?: { text?: string; stanzaId?: string };
  quotedMessage?: { stanzaId?: string };
  fileMessageData?: FileData;
  locationMessageData?: { nameLocation?: string; address?: string; latitude?: number; longitude?: number };
  contactMessageData?: { displayName?: string };
};
export type GreenWebhook = {
  typeWebhook?: string;
  idMessage?: string;
  timestamp?: number;
  senderData?: { chatId?: string; senderName?: string; chatName?: string };
  messageData?: MessageData;
};

function clip(value: unknown, max: number) {
  return typeof value === "string" ? value.replace(/\u0000/g, "").trim().slice(0, max) : "";
}

function readMessage(data: MessageData | undefined) {
  const type = data?.typeMessage ?? "";
  const file = data?.fileMessageData;
  const caption = clip(file?.caption, 2000);
  switch (type) {
    case "textMessage": return { kind: "text", body: clip(data?.textMessageData?.textMessage, 4000) };
    case "extendedTextMessage":
    case "quotedMessage": return { kind: "text", body: clip(data?.extendedTextMessageData?.text, 4000) };
    case "imageMessage": return { kind: "image", body: caption ? `[صورة] ${caption}` : "[صورة]", file };
    case "videoMessage": return { kind: "video", body: caption ? `[فيديو] ${caption}` : "[فيديو]", file };
    case "audioMessage": return { kind: "audio", body: "[رسالة صوتية]", file };
    case "documentMessage": return { kind: "document", body: `[ملف ${clip(file?.fileName, 120)}] ${caption}`.trim(), file };
    case "stickerMessage": return { kind: "sticker", body: "[ملصق]" };
    case "locationMessage": {
      const place = data?.locationMessageData;
      const lat = Number(place?.latitude), lng = Number(place?.longitude);
      const map = Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? `https://maps.google.com/?q=${lat},${lng}` : "";
      return { kind: "location", body: `[موقع] ${clip(place?.nameLocation, 200)} ${clip(place?.address, 300)} ${map}`.replace(/\s+/g, " ").trim() };
    }
    case "contactMessage": return { kind: "contact", body: `[جهة اتصال] ${clip(data?.contactMessageData?.displayName, 120)}`.trim() };
    default: return null;
  }
}

function quotedId(data: MessageData | undefined) {
  return clip(data?.quotedMessage?.stanzaId || data?.extendedTextMessageData?.stanzaId, 200) || null;
}

/** Saves the chat with the number its message arrived on, so it is answered on that number. */
async function ensureChat(chatId: string, name?: string, line?: AgentLine) {
  const origin = customerOrigin(chatId);
  const customerName = clip(name, 120);
  const db = createAdminClient();
  const row: Record<string, unknown> = { chat_id: chatId, country: origin.country, ...(customerName ? { customer_name: customerName } : {}), updated_at: new Date().toISOString() };
  let saved = await db.from("whatsapp_agent_chats").upsert(line ? { ...row, line } : row, { onConflict: "chat_id" });
  // Before migration 20261201010000 the column is not there yet: the chat is saved as it was.
  if (saved.error && line) saved = await db.from("whatsapp_agent_chats").upsert(row, { onConflict: "chat_id" });
  if (saved.error) throw new Error("AGENT_CHAT_SAVE_FAILED");
  if (line) rememberChatLine(chatId, line);
}

async function pauseChat(chatId: string, hours: number, escalated = false) {
  const until = new Date(Date.now() + hours * 3_600_000).toISOString();
  const patch: Record<string, string> = { paused_until: until, updated_at: new Date().toISOString() };
  if (escalated) patch.escalated_at = new Date().toISOString();
  await createAdminClient().from("whatsapp_agent_chats").update(patch).eq("chat_id", chatId);
}

/**
 * Which customer a team message answers: the notice it quotes, or else the only notice
 * of the last six hours that nobody from the team answered yet.
 */
async function teamReplyTarget(quoted: string | null): Promise<string | "ambiguous" | null> {
  const db = createAdminClient();
  if (quoted) {
    const { data } = await db.from("whatsapp_agent_messages").select("chat_id").eq("provider_id", quoted).eq("role", "notice").maybeSingle();
    return data?.chat_id ?? null;
  }
  const since = new Date(Date.now() - 6 * 3_600_000).toISOString();
  const { data: notices } = await db.from("whatsapp_agent_messages").select("chat_id,created_at").eq("role", "notice").gte("created_at", since).order("created_at", { ascending: false }).limit(20);
  const open: string[] = [];
  for (const notice of notices ?? []) {
    if (open.includes(notice.chat_id)) continue;
    const { count } = await db.from("whatsapp_agent_messages").select("id", { count: "exact", head: true })
      .eq("chat_id", notice.chat_id).eq("role", "team").gt("created_at", notice.created_at);
    if (!count) open.push(notice.chat_id);
  }
  return open.length === 1 ? open[0] : open.length > 1 ? "ambiguous" : null;
}

const teamAnswerDeps = (kind = "text", shown?: string): TeamAnswerDeps => ({
  send: (target, text) => sendFromPrimary(target, text),
  record: (target, providerId, text) => createAdminClient().from("whatsapp_agent_messages").insert({ chat_id: target, provider_id: providerId, role: "team", kind, body: shown ?? text }),
  pause: (target, hours) => pauseChat(target, hours),
  resume: target => holdUntilWord(target),
  say: line => sendFromPrimary(BRANDA_TEAM_CHAT_ID, line).catch(() => null),
  // User's word of 2026-12-12: after the team's answer the chat stays with the team until it says «كمل»
  hold: (target: string) => holdUntilWord(target),
  release: (target: string) => releaseChat(target, "كمل في آخر رده على التنبيه"),
});

/** Orders already acted on: a webhook delivered twice releases a chat once */
const continueOrdersSeen = new Set<string>();

/**
 * User's word of 2026-12-09: «كمل مع الرقم …» or «كمل رد على العميل فلان» in the team chat lets the agent go on with
 * that customer, explaining the system only. The user is always told what happened. False when the words are not
 * this order, so they go on to the other team handlers.
 */
async function handleContinueOrder(providerId: string, words: string, line: AgentLine, replyTo: string = BRANDA_TEAM_CHAT_ID): Promise<boolean> {
  const target = readContinueCommand(words);
  if (!target) return false;
  if (continueOrdersSeen.has(providerId)) return true;
  if (continueOrdersSeen.size > 500) continueOrdersSeen.clear();
  continueOrdersSeen.add(providerId);
  const say = (text: string) => sendFromPrimary(replyTo, text, line).catch(() => null);
  const chats = await findContinueChats(target).catch(() => []);
  const label = (chat: { chat_id: string; customer_name: string | null }) => {
    const phone = chat.chat_id.endsWith("@c.us") ? `+${chat.chat_id.replace(/@c\.us$/, "")}` : "رقم مخفي";
    return chat.customer_name ? `${chat.customer_name} (${phone})` : phone;
  };
  if (!chats.length) {
    await say(target.phones.length ? `ما لقيت محادثة مع الرقم +${target.phones[0]} عند الوكيل، تأكد من الرقم` : `ما لقيت عميل باسم «${target.name}» عند الوكيل، أرسل لي رقمه`);
    return true;
  }
  if (!target.phones.length && chats.length > 1) {
    await say([`لقيت أكثر من عميل بهالاسم، قل لي رقم اللي تقصده:`, ...chats.slice(0, 6).map(chat => `- ${label(chat)}${chat.escalated_at ? " · موقف عنه" : ""}`), "واكتب مثلاً: كمل مع الرقم 05xxxxxxxx"].join("\n"));
    return true;
  }
  for (const chat of chats) await releaseChat(chat.chat_id, words);
  await say(EXPLAIN_ONLY
    ? `تمام، رجعت أكمل مع ${chats.map(label).join(" و ")} شرح النظام فقط بدون أي إجراء\nولو طلب شي يحتاج إجراء أو طلب يكلمكم أرسل لك تنبيه وأوقف عنه`
    : `تمام، رجعت أكمل مع ${chats.map(label).join(" و ")}\nولو طلب يكلمكم أرسل لك تنبيه، وأول ما ترد عليه أوقف عنه من جديد`);
  // A message the customer is still waiting on is answered now, on the number the chat is answered on
  const answer = () => Promise.all(chats.map(chat => answerChat(chat.chat_id, false).catch(() => "error"))).then(() => undefined, () => undefined);
  try { after(() => onLine(line, answer)); } catch { void onLine(line, answer); }
  return true;
}

/**
 * The team's words go to the customer from the primary number. User's word of 2026-12-02: the answer's last
 * words decide what the agent does next, «كمل» to go on with the customer and «اسكت» to stay silent for the
 * pause; without either it goes on. The team is told every time (`deliverTeamAnswer`).
 */
async function relayTeamAnswer(target: string, words: string, pauseHours: number) {
  await deliverTeamAnswer(teamAnswerDeps(), target, words, pauseHours);
}

/** A photo, a video or a file the team sends as its answer to a quoted notice reaches the customer with its caption. */
async function relayTeamFile(target: string, message: NonNullable<ReturnType<typeof readMessage>>, pauseHours: number) {
  const file = message.file;
  if (!file?.downloadUrl) return;
  const mime = file.mimeType ?? "";
  const extension = /png/.test(mime) ? "png" : /pdf/.test(mime) ? "pdf" : /webp/.test(mime) ? "webp" : /video|mp4/.test(mime) ? "mp4" : "jpg";
  const name = clip(file.fileName, 120) || `file.${extension}`;
  const shown = clip(message.body, 4000) || "[ملف]";
  await deliverTeamAnswer({
    ...teamAnswerDeps(message.kind, readTeamOrder(shown).text || shown),
    send: (chat, text) => sendFileFromPrimary(chat, file.downloadUrl!, name, text.trim()).catch(() => null),
  }, target, clip(file.caption, 2000), pauseHours, true);
}

/** The customer of the newest notice of the last six hours: who a bare «كمل» or «اسكت» is about when no question is open. */
async function lastNoticeChat(): Promise<string | null> {
  const since = new Date(Date.now() - 6 * 3_600_000).toISOString();
  const { data } = await createAdminClient().from("whatsapp_agent_messages").select("chat_id").eq("role", "notice").in("kind", ["escalate", "failure"]).gte("created_at", since).order("created_at", { ascending: false }).limit(1);
  return data?.[0]?.chat_id ?? null;
}

/** A webhook delivered twice must not make the agent act twice on the same team message. */
const teamMessagesSeen = new Set<string>();

/**
 * The team talks to the agent (user's word of 2026-11-30: «خله يتكلم معي عادي على رقمي»). A voice note is
 * heard first. The agent answers every message; words meant for the one customer whose question is open
 * are relayed to that customer as before.
 */
async function teamTalk(providerId: string, message: NonNullable<ReturnType<typeof readMessage>>, quoted: string | null, pauseHours: number) {
  if (teamMessagesSeen.has(providerId)) return;
  if (teamMessagesSeen.size > 500) teamMessagesSeen.clear();
  teamMessagesSeen.add(providerId);
  const say = (line: string) => sendFromPrimary(BRANDA_TEAM_CHAT_ID, line).catch(() => null);
  let words = message.kind === "text" ? message.body : "";
  const spoken = message.kind === "audio";
  if (spoken) {
    const heard = message.file?.downloadUrl ? await transcribeMedia(message.file.downloadUrl, message.file.mimeType ?? "", "audio").catch(() => null) : null;
    if (!heard?.trim()) { await say("ما قدرت أسمع الرسالة الصوتية، اكتبها لي"); return; }
    words = heard.trim();
  }
  const result = await handleTeamConversation(words, quoted).catch(() => "failed" as const);
  if (result === "done") return;
  // The agent could not read the message at all: words written without a quote still reach the one waiting customer, as they did before.
  if (spoken || (result === "failed" && quoted)) { await say(result === "relay" ? "الرسالة الصوتية ما أقدر أوصلها للعميل، اكتبها لي نص" : "ما قدرت أفهم رسالتك الحين، أرسلها مرة ثانية"); return; }
  // Words for a customer that were written under some other quoted message: the customer is never guessed.
  if (quoted) { await say("إذا رسالتك لعميل، رد باقتباس تنبيه العميل نفسه عشان توصله"); return; }
  const target = await teamReplyTarget(null);
  if (target === "ambiguous") await say("عندك أكثر من استفسار مفتوح، رد باقتباس تنبيه العميل عشان يوصل ردك له");
  else if (target) await relayTeamAnswer(target, words, pauseHours);
  else await say(result === "relay" ? "ما فيه استفسار عميل مفتوح الحين. إذا تبغى توصل رسالتك لعميل رد باقتباس تنبيهه" : "ما قدرت أفهم رسالتك الحين، أرسلها مرة ثانية");
}

/**
 * Records one webhook event. Returns the customer chat that may need an answer,
 * or null. Never sends anything while the agent switch is off.
 */
export async function ingestPrimaryEvent(event: GreenWebhook, settings: Settings, line: AgentLine = "primary"): Promise<string | null> {
  const db = createAdminClient();
  const chatId = clip(event.senderData?.chatId, 40);
  const providerId = clip(event.idMessage, 200);
  if (!PERSONAL_CHAT.test(chatId) || !providerId) return null;

  // Someone answered from the primary phone: the agent steps back in that chat.
  if (event.typeWebhook === "outgoingMessageReceived") {
    if (isOwnNumber(chatId)) return null;
    const message = readMessage(event.messageData);
    await ensureChat(chatId, undefined, line);
    // The idle-owner reminder and the clip sent right after it keep the agent on: it carries on when the owner answers
    const reengage = isReengageText(message?.body) || (message?.kind === "video" && await reengagedRecently(chatId).catch(() => false));
    const body = message?.body || (reengage ? "[مقطع: باقي لك ثلاث خطوات]" : null);
    await db.from("whatsapp_agent_messages").upsert({ chat_id: chatId, provider_id: providerId, role: "team", kind: message?.kind ?? "text", body }, { onConflict: "provider_id", ignoreDuplicates: true });
    // User's word of 2026-12-12: the team wrote to the customer itself, so the agent stays silent until «كمل مع الرقم …»
    if (!reengage) await holdUntilWord(chatId);
    return null;
  }
  if (event.typeWebhook !== "incomingMessageReceived") return null;

  const message = readMessage(event.messageData);
  if (!message) return null;

  // The team's own chat: an answer to a quoted customer notice goes to that customer from the primary number,
  // and everything else is the team talking to the agent.
  if (chatId === BRANDA_TEAM_CHAT_ID) {
    if (!settings.enabled) return null;
    const quoted = quotedId(event.messageData);
    if (message.kind === "text" && message.body) {
      // «كمل مع الرقم …»: the user lets the agent go on with a customer it handed to him
      if (await handleContinueOrder(providerId, message.body, line)) return null;
      // An answer to a registration notice is an instruction about that waiting account, never a message for a customer.
      if (await handleTeamSignupMessage(message.body, quoted).catch(() => false)) return null;
      // Approvals, rejections and edits of account drafts never reach a customer.
      if (await handleTeamDraftMessage(message.body, quoted)) return null;
      // A quoted customer notice is an answer for that customer, whatever its words are.
      const target = quoted ? await teamReplyTarget(quoted) : null;
      if (target && target !== "ambiguous") { await relayTeamAnswer(target, message.body, settings.pause_hours); return null; }
      // «كمل» or «اسكت» alone, without a quote, is an order about the customer the team is dealing with now.
      const bare = readTeamOrder(message.body);
      if (!quoted && bare.order && !bare.text) {
        const open = await teamReplyTarget(null);
        if (open === "ambiguous") { await sendFromPrimary(BRANDA_TEAM_CHAT_ID, "عندك أكثر من استفسار مفتوح، رد باقتباس تنبيه العميل اللي تقصده").catch(() => null); return null; }
        const about = open ?? await lastNoticeChat();
        if (about) { await relayTeamAnswer(about, message.body, settings.pause_hours); return null; }
      }
    } else if (message.kind !== "audio") {
      // The team is never left without an answer (user's word of 2026-12-02): a photo or a file that answers a
      // quoted customer notice reaches that customer, and anything else is said plainly.
      if (teamMessagesSeen.has(providerId)) return null;
      teamMessagesSeen.add(providerId);
      const target = quoted && message.file?.downloadUrl ? await teamReplyTarget(quoted) : null;
      if (target && target !== "ambiguous") await relayTeamFile(target, message, settings.pause_hours);
      else await sendFromPrimary(BRANDA_TEAM_CHAT_ID, "وصلتني رسالتك لكن ما أقدر أقراها بهالشكل، اكتبها لي نص أو صوت\nولو هي لعميل رد بها باقتباس تنبيهه وأوصلها له").catch(() => null);
      return null;
    }
    // Answered after the webhook returns, so the customers' messages behind this one are not held up.
    const talk = () => teamTalk(providerId, message, quoted, settings.pause_hours).then(() => undefined, () => undefined);
    // The work runs after this request ended: it carries the number the team wrote on, so the answer goes there.
    try { after(() => onLine(line, talk)); } catch { void onLine(line, talk); }
    return null;
  }
  // The second team phone gives the same «كمل مع الرقم …» order, answered on the number it wrote to
  if (chatId === BRANDA_NOTIFICATIONS_TEAM_CHAT_ID) {
    if (settings.enabled && message.kind === "text" && message.body) await handleContinueOrder(providerId, message.body, line, chatId);
    return null;
  }
  if (isOwnNumber(chatId)) return null;

  await ensureChat(chatId, event.senderData?.senderName || event.senderData?.chatName, line);
  const at = new Date((Number(event.timestamp) || Date.now() / 1000) * 1000).toISOString();
  const insert = await db.from("whatsapp_agent_messages").upsert({
    chat_id: chatId, provider_id: providerId, role: "customer", kind: message.kind, body: message.body || null,
    media_url: clip(message.file?.downloadUrl, 2000) || null, media_mime: clip(message.file?.mimeType, 120) || null, created_at: at,
  }, { onConflict: "provider_id", ignoreDuplicates: true }).select("id");
  if (insert.error) throw new Error("AGENT_MESSAGE_SAVE_FAILED");
  if (!insert.data?.length) return null;
  await db.from("whatsapp_agent_chats").update({ last_in_at: new Date().toISOString() }).eq("chat_id", chatId);
  return settings.enabled ? chatId : null;
}

const TRANSCRIBED = /\n(كلام العميل: |\(تعذر تحويل الصوت لنص\))/;

/** Speech in voice notes and videos becomes text before the agent reads the conversation. */
async function transcribeWaiting(rows: { id: number; kind: string; body: string | null; media_url: string | null; media_mime: string | null }[]) {
  const db = createAdminClient();
  await Promise.all(rows.filter(row => (row.kind === "audio" || row.kind === "video") && row.media_url && !TRANSCRIBED.test(row.body ?? "")).map(async row => {
    const transcript = await transcribeMedia(row.media_url!, row.media_mime ?? "", row.kind as "audio" | "video").catch(() => null);
    row.body = `${row.body ?? ""}\n${transcript ? `كلام العميل: ${transcript}` : "(تعذر تحويل الصوت لنص)"}`.slice(0, 8000);
    await db.from("whatsapp_agent_messages").update({ body: row.body }).eq("id", row.id);
  }));
}

const MAP_DETAILS = "\n[تفاصيل اللوكيشن: ";

/**
 * A Google Maps share link says nothing by itself. Its resolved address carries the place name and
 * coordinates, so the agent can tell which country the shop is in, not only where the number is from.
 */
async function resolveWaitingMapLinks(rows: { id: number; kind: string; body: string | null }[]) {
  const db = createAdminClient();
  await Promise.all(rows.filter(row => row.kind === "text" && row.body && !row.body.includes(MAP_DETAILS)).map(async row => {
    const link = findMapLink(row.body);
    if (!link) return;
    const resolved = await resolveMapLink(link).catch(() => null);
    if (!resolved || (resolved.lat === null && resolved.finalUrl === link)) return;
    const coordinates = resolved.lat !== null && resolved.lng !== null ? ` · الإحداثيات: ${resolved.lat},${resolved.lng}` : "";
    row.body = `${row.body}${MAP_DETAILS}${resolved.finalUrl}${coordinates}]`.slice(0, 8000);
    await db.from("whatsapp_agent_messages").update({ body: row.body }).eq("id", row.id);
  })).catch(() => undefined);
}

async function accountLines(phone: string, chatId: string) {
  const db = createAdminClient();
  // A hidden number has no phone: an empty one would match every brand without a phone on file (user's word of 2026-12-05)
  if (!phone.replace(/\D/g, "")) {
    const created = await brandsCreatedForChat(chatId);
    if (!created.length) return "رقم العميل مخفي في واتساب وما انفتح له حساب من هذي المحادثة: عامله كعميل جديد واطلب رقم جواله واسم البراند وبقية البيانات المعتادة، ولا تذكر له أي حساب";
  }
  const { data: owned } = phone.replace(/\D/g, "")
    ? await db.from("cafe_settings").select("cafe_id").eq("owner_phone", phone).limit(5)
    : { data: (await brandsCreatedForChat(chatId)).map(brand => ({ cafe_id: brand.id })) };
  const ids = (owned ?? []).map(row => String(row.cafe_id));
  if (!ids.length) return "العميل ما عنده حساب مسجل برقمه في برندة";
  const [{ data: cafes }, { data: subs }] = await Promise.all([
    db.from("cafes").select("id,name,business_category,status").in("id", ids).is("deleted_at", null),
    db.from("subscriptions").select("cafe_id,status,expires_at,created_at").in("cafe_id", ids).order("created_at", { ascending: false }),
  ]);
  if (!cafes?.length) return "العميل ما عنده حساب مسجل برقمه في برندة";
  const statusName: Record<string, string> = { trialing: "في الشهر المجاني", active: "مشترك", cancelled: "منتهي أو ملغي" };
  return "العميل صاحب حساب في برندة:\n" + cafes.map(cafe => {
    const sub = subs?.find(row => row.cafe_id === cafe.id);
    const ends = sub?.expires_at ? new Date(sub.expires_at).toLocaleDateString("ar-SA-u-ca-gregory-nu-latn", { timeZone: "Asia/Riyadh", day: "numeric", month: "long", year: "numeric" }) : "";
    return `- ${cafe.name}${cafe.status === "suspended" ? " (الحساب موقوف)" : ""}: ${sub ? statusName[sub.status] ?? sub.status : "بدون اشتراك"}${ends ? `، ينتهي ${ends}` : ""}`;
  }).join("\n") + await couponGuideFor(cafes);
}

/** A brand with prepaid coupons, part of the loyalty plan since 2026-12-08: the agent learns them to answer its owner */
async function couponGuideFor(cafes: { id: string; name: string }[]) {
  const open = await Promise.all(cafes.map(cafe => couponsOpenFor(String(cafe.id))));
  const names = cafes.filter((_, index) => open[index]).map(cafe => cafe.name);
  return names.length ? `\n\nالحساب: ${names.join("، ")}\n${COUPON_GUIDE}` : "";
}

/** A customer asking for the free month: brand name, number, location and the logo itself go to the team. */
async function notifyTrialRequest(chatId: string, brandName: string, location: string, note: string) {
  const origin = customerOrigin(chatId);
  const { data: images } = await createAdminClient().from("whatsapp_agent_messages").select("media_url,media_mime")
    .eq("chat_id", chatId).eq("role", "customer").in("kind", ["image", "document"]).not("media_url", "is", null)
    .order("created_at", { ascending: false }).limit(5);
  const logo = (images ?? []).find(row => /^image\//.test(row.media_mime ?? "") || /pdf/.test(row.media_mime ?? ""));
  const message = [
    "طلب شهر مجاني جديد 🎉",
    `اسم البراند: ${brandName || "ما ذكره"}`,
    origin.phone ? `الرقم: +${origin.phone}` : "الرقم: حساب واتساب باسم مستخدم لا يظهر فيه رقم الجوال",
    `الدولة: ${origin.countryName}`,
    `اللوكيشن: ${location || "ما أرسله"}`,
    logo ? "" : "اللوقو: ما أرسله",
    note ? `ملاحظة: ${note.slice(0, 600)}` : "",
  ].filter(Boolean).join("\n");
  let sent: string | null = null;
  const line = await lineOfChat(chatId);
  const team = teamChatOf(line);
  if (logo?.media_url) {
    const extension = /png/.test(logo.media_mime ?? "") ? "png" : /pdf/.test(logo.media_mime ?? "") ? "pdf" : /webp/.test(logo.media_mime ?? "") ? "webp" : "jpg";
    sent = await onLine(line, () => sendFileFromPrimary(team, logo.media_url!, `logo.${extension}`, message)).catch(() => null);
  }
  if (!sent) sent = await sendFromPrimary(team, logo ? `${message}\nاللوقو: تعذر إرفاقه، تلقاه في محادثة العميل` : message, line);
  if (sent && sent !== "unknown") {
    await createAdminClient().from("whatsapp_agent_messages").insert({ chat_id: chatId, provider_id: sent, role: "notice", kind: "lead", body: message.slice(0, 8000) });
  }
}

async function notifyTeam(chatId: string, kind: "escalate" | "lead" | "failure", note: string, lastMessage: string) {
  const origin = customerOrigin(chatId);
  // User's word of 2026-12-09: «فلان يبغى يتواصل معكم», by the customer's WhatsApp name
  const { data: named } = EXPLAIN_ONLY && kind === "escalate"
    ? await createAdminClient().from("whatsapp_agent_chats").select("customer_name").eq("chat_id", chatId).maybeSingle()
    : { data: null };
  const who = clip((named as { customer_name?: string | null } | null)?.customer_name, 80) || "عميل";
  const line = await lineOfChat(chatId);
  const onNotifications = line === "notifications";
  const title = kind === "lead" ? "عميل يبي يشترك في برندة 🎉" : kind === "failure" ? "رسالة ما قدر الوكيل يرد عليها" : "هذا العميل يبغى يتواصل مع الفريق";
  const continueWith = origin.phone ? `كمل مع الرقم +${origin.phone}` : `كمل مع العميل ${who}`;
  const message = [
    title,
    origin.phone ? `العميل: +${origin.phone}` : "العميل: حساب واتساب باسم مستخدم لا يظهر فيه رقم الجوال",
    `الدولة: ${origin.countryName}`,
    note ? `الملخص: ${note.slice(0, 1200)}` : "",
    lastMessage ? `آخر رسالة: ${lastMessage.slice(0, 800)}` : "",
    "",
    ...(onNotifications ? [
      "العميل راسل رقم الإشعارات: رد عليه منه",
      "أول ما ترد عليه يوقف الوكيل عنه، ولما تبغاه يكمل معه أرسل لهذا الرقم:",
      continueWith,
    ] : EXPLAIN_ONLY ? [
      "الوكيل وقف الرد عليه لين تقول له",
      "تقدر ترد عليه هنا باقتباس هذا التنبيه ويوصله ردك من الرقم الأساسي",
      `ولما تبغى الوكيل يكمل معه شرح النظام فقط اكتب: ${continueWith}`,
    ] : [
      "اكتب ردك هنا ويوصل للعميل من الرقم الأساسي. لو عندك أكثر من استفسار مفتوح رد باقتباس التنبيه",
      "أول ما ترد عليه يوقف الوكيل عنه، ولما تبغاه يكمل معه اكتب «كمل» في آخر ردك أو أرسل هنا:",
      continueWith,
    ]),
  ].filter((line, index, lines) => line !== "" || lines[index - 1] !== "").join("\n");
  const sent = await sendFromPrimary(teamChatOf(line), message, line).catch(() => null);
  if (sent && sent !== "unknown") {
    await createAdminClient().from("whatsapp_agent_messages").insert({ chat_id: chatId, provider_id: sent, role: "notice", kind, body: message.slice(0, 8000) });
  }
}

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

/**
 * The last phone number a team member typed in the chat, in the form an account is opened on.
 * Links are ignored, so the coordinates inside a map link never read as a number.
 */
function lastPhoneIn(history: HistoryItem[], ownPhone: string): string | null {
  for (const item of [...history].reverse()) {
    if (item.role !== "customer" || !item.body) continue;
    const text = item.body.replace(/https?:\/\/\S+/g, " ").replace(/\[تفاصيل اللوكيشن:[^\]]*\]/g, " ");
    const found = [...text.matchAll(/(?<![\d.])(?:\+|00)?\d(?:[\s-]?\d){8,14}(?![\d.])/g)].map(match => accountPhone(match[0])).filter((phone): phone is string => Boolean(phone) && phone !== ownPhone);
    if (found.length) return found[found.length - 1];
  }
  return null;
}

/** A long answer (a menu to review) goes out as a few messages cut at line ends, never cut mid-line. */
function messageParts(text: string, limit = 3000): string[] {
  const parts: string[] = [];
  let current = "";
  for (const line of text.trim().split("\n")) {
    const piece = line.length > limit ? line.slice(0, limit) : line;
    if (current && current.length + piece.length + 1 > limit) { parts.push(current); current = piece; }
    else current = current ? `${current}\n${piece}` : piece;
  }
  if (current.trim()) parts.push(current);
  return parts.slice(0, 5);
}

/** Limits that keep the primary number looking like a person, not a bulk sender. */
const PER_CHAT_HOURLY = 30;
const NUMBER_HOURLY = 200;

/**
 * Two automatic responders answering each other is the fastest way to get a number
 * restricted, so a chat that passes a human pace stops, and the whole number slows
 * down before it looks like bulk sending.
 */
async function sendingPace(chatId: string, line: AgentLine): Promise<"ok" | "loop" | "busy_number"> {
  const db = createAdminClient();
  const hourAgo = new Date(Date.now() - 3_600_000).toISOString();
  if (line === "notifications") {
    const onNumber = await db.from("whatsapp_agent_messages").select("id, whatsapp_agent_chats!inner(line)", { count: "exact", head: true })
      .eq("role", "agent").eq("whatsapp_agent_chats.line", "notifications").gte("created_at", hourAgo);
    if ((onNumber.count ?? 0) >= NOTIFICATIONS_HOURLY) return "busy_number";
  }
  const [chatCount, numberCount] = await Promise.all([
    db.from("whatsapp_agent_messages").select("id", { count: "exact", head: true }).eq("chat_id", chatId).eq("role", "agent").eq("kind", "text").gte("created_at", hourAgo),
    db.from("whatsapp_agent_messages").select("id", { count: "exact", head: true }).in("role", ["agent", "notice"]).gte("created_at", hourAgo),
  ]);
  if ((numberCount.count ?? 0) >= NUMBER_HOURLY) return "busy_number";
  if ((chatCount.count ?? 0) >= PER_CHAT_HOURLY) return "loop";
  return "ok";
}

/** Answers a chat once its customer stopped typing. Safe to call more than once for the same chat. */
/**
 * `revisit`: user's word of 2026-12-08 («خله يرجع يراجع الاستفسارات المفتوحة ويعالجها»). An open hand-off from before the
 * agent could change colours, language, branches, passwords and services is read again: the agent does now what it
 * can and tells the customer, or stays silent and leaves it with the team. It never hands the same request over again.
 */
export async function answerChat(chatId: string, waitForQuiet = true, revisit = false) {
  const db = createAdminClient();
  if (waitForQuiet) await sleep(DEBOUNCE_MS);
  const settings = await agentSettings();
  if (!settings?.enabled) return "off";
  if (settings.only_chats.length && !settings.only_chats.includes(chatId)) return "not_in_trial";
  if (!process.env.ANTHROPIC_API_KEY?.trim()) return "no_key";

  const { data: chat } = await db.from("whatsapp_agent_chats").select("*").eq("chat_id", chatId).maybeSingle();
  if (!chat) return "missing";
  // The number this chat is answered on: where its last message arrived.
  const line: AgentLine = (chat as { line?: unknown }).line === "notifications" ? "notifications" : "primary";
  rememberChatLine(chatId, line);
  // A number that is not linked cannot answer: nothing is asked of the model for an answer that could not leave.
  if (!await lineCanReply(line)) return "line_down";
  if (!revisit) {
    if (chat.paused_until && new Date(chat.paused_until) > new Date()) return "paused";
    // Handed to the team and not answered yet: silent, whoever writes and however often
    if (await heldForTeam(chatId, (chat as { escalated_at?: string | null }).escalated_at)) return "held";
  }
  if (chat.last_in_at && Date.now() - new Date(chat.last_in_at).getTime() < DEBOUNCE_MS - 1_000) return "typing";

  const token = randomUUID();
  const nowIso = new Date().toISOString();
  const claim = await db.from("whatsapp_agent_chats")
    .update({ lock_until: new Date(Date.now() + 280_000).toISOString(), lock_token: token })
    .eq("chat_id", chatId).or(`lock_until.is.null,lock_until.lt.${nowIso}`).select("chat_id");
  if (!claim.data?.length) return "busy";

  try {
    const { data: rows } = await db.from("whatsapp_agent_messages").select("id,role,kind,body,media_url,media_mime,created_at")
      .eq("chat_id", chatId).neq("role", "notice").neq("kind", RELEASE_KIND).order("created_at", { ascending: false }).limit(300);
    const recent = (rows ?? []).reverse();
    const lastAnswer = recent.findLastIndex(row => row.role !== "customer");
    // A revisit reads a chat whose last word is ours: an internal turn stands in for the customer's
    if (revisit && recent.length && recent[recent.length - 1].role !== "customer") {
      recent.push({ id: 0, role: "customer", kind: "text", body: "[مراجعة داخلية من نظام برندة، وليست رسالة جديدة من العميل]", media_url: null, media_mime: null, created_at: new Date().toISOString() });
    }
    if (!recent.length || recent[recent.length - 1].role !== "customer") {
      await db.from("whatsapp_agent_chats").update({ last_reply_at: new Date().toISOString() }).eq("chat_id", chatId);
      return "answered";
    }
    await transcribeWaiting(recent.slice(lastAnswer + 1));
    await resolveWaitingMapLinks(recent.slice(lastAnswer + 1).filter(row => row.role === "customer"));
    const history: HistoryItem[] = recent.map((row, index) => ({
      // A revisit also shows the customer's recent images again, such as a colour reference sent before the hand-off
      role: row.role as HistoryItem["role"], kind: row.kind, body: row.body, mediaUrl: row.media_url, mediaMime: row.media_mime, fresh: revisit ? index >= recent.length - 12 : index > lastAnswer,
    }));
    // The model sees fresh images and PDFs as data, so it never depends on reaching Green API itself.
    // A menu often arrives as several photos: up to eight files, within one request's size.
    let mediaBudget = 18_000_000;
    for (const item of history.filter(item => item.fresh && item.role === "customer" && item.mediaUrl && (item.kind === "image" || item.kind === "document")).slice(-8)) {
      const bytes = await downloadPrimaryMedia(item.mediaUrl!, item.kind === "image" ? 4_500_000 : 9_000_000).catch(() => null);
      if (!bytes || bytes.byteLength > mediaBudget) continue;
      mediaBudget -= bytes.byteLength;
      item.mediaData = Buffer.from(bytes).toString("base64");
    }

    const sender = customerOrigin(chatId);
    // The number an account is under: a Palestinian owner may write from the +972 form of their +970 sign-in number.
    const senderPhone = accountPhone(sender.phone) ?? sender.phone;
    // One of Branda's own people prepares accounts for brands: the brand's number is the last one
    // they sent in the chat, never their own.
    const teamMember = await isTeamMemberChat(chatId).catch(() => false);
    const statedPhone = teamMember ? lastPhoneIn(history, sender.phone) : null;
    const origin = teamMember && statedPhone ? customerOrigin(`${statedPhone}@c.us`) : sender;
    const originPhone = teamMember && statedPhone ? statedPhone : senderPhone;
    const ownedHere = teamMember && !statedPhone ? [] : await ownedBrands(originPhone, chatId).catch((): OwnedBrand[] => []);
    // Without a phone there is nothing to match: an empty or missing phone would list every waiting signup
    const pendingHere = (teamMember && !statedPhone) || !originPhone ? [] : await pendingSignups(originPhone) ?? [];
    // A country where no new account is opened: an account that already works stays served (user's word of
    // 2026-11-30 for Sudan), and one that still waits for activation is left alone.
    const closedCountry = !origin.servable;
    const brands = closedCountry ? ownedHere.filter(brand => !pendingHere.some(row => row.cafeId === brand.id)) : ownedHere;
    // The owner registered on the site and the account still waits for activation: the agent finishes it.
    const waiting = closedCountry ? null : pendingHere[0] ?? null;
    // A team member may ask which accounts wait, and works on one of them by its number like any other brand.
    const waitingList = teamMember ? (await pendingSignups() ?? []).slice(0, 15) : [];
    const lastAgent = recent.filter(row => row.role !== "customer").at(-1);
    // A chat is new only before Branda ever answered in it.
    const isNew = !lastAgent;
    // What Branda wrote before the customer's first message is not part of the turns the model reads, so it is told here.
    const firstCustomer = recent.findIndex(row => row.role === "customer");
    const opening = recent.slice(0, Math.max(firstCustomer, 0)).filter(row => row.body && row.kind !== "setup_result").map(row => row.body).join("\n").slice(0, 1500);
    // On the notifications number a first message is often an answer to an automatic notice. What the number
    // sent this person before is read from the provider, with any code in it hidden.
    let earlierNotices = "";
    if (line === "notifications" && isNew && !teamMember) {
      const before = await primaryChatHistory(chatId, 8).catch(() => []);
      earlierNotices = before.filter(item => item.mine).slice(-3).map(item => item.text.replace(/\d{4,8}/g, "••••").replace(/\s+/g, " ").slice(0, 220)).join("\n");
    }
    // The team's idle-owner reminder, recorded from the primary phone or read back from the notifications number
    const reengaged = recent.some(row => row.role === "team" && isReengageText(row.body)) || isReengageText(earlierNotices);
    // User's word of 2026-12-07: the agent answers again an hour after a hand-off, knowing the request is still with the team
    const escalatedAt = (chat as { escalated_at?: string | null }).escalated_at ?? null;
    const handoff = await openHandoff(chatId, escalatedAt).catch(() => false);
    // The user let the agent go on with a customer it had handed to him (user's word of 2026-12-09)
    const released = EXPLAIN_ONLY && await releasedSinceHandoff(chatId).catch(() => false);
    const context = [
      "# بيانات المحادثة",
      ...(teamMember ? [
        "اللي يراسلك عضو في فريق برندة يجهز حسابات لعملاء. رقمه مو رقم أي براند، فلا تعتبره صاحب حساب ولا تفتح حساب على رقمه",
        statedPhone
          ? `رقم البراند اللي أرسله: +${statedPhone}، واكتبه في brand_phone. كل شي يخص الحساب يكون على هذا الرقم`
          : "ما أرسل رقم جوال البراند للحين: اطلبه منه في سؤال قصير، ولا تختر lead ولا setup قبل ما يرسله",
        "تكلم معه كزميل باختصار، وما يحتاج تقنعه ولا تعرض عليه أسعار إلا إذا سأل",
        waitingList.length
          ? "حسابات سجلها أصحابها من الموقع وتنتظر التفعيل الآن، تقدر تخبره عنها إذا سأل، ولتشتغل على واحد منها اعتمد رقمه كرقم البراند:\n" + waitingList.map(row => {
            const hours = Math.max(0, Math.round((Date.now() - Date.parse(row.createdAt)) / 3_600_000));
            return `- ${row.name} · +${row.phone} · سجل قبل ${hours < 48 ? `${hours} ساعة` : `${Math.round(hours / 24)} يوم`} · ${row.hold ? "الفريق طلب عدم تفعيله" : row.attempts ? `راسلناه ${row.attempts === 1 ? "مرة" : "مرتين"}` : "ما راسلناه للحين"}`;
          }).join("\n")
          : "",
      ] : []),
      !teamMember && !sender.phone ? "العميل يكتب من حساب واتساب باسم مستخدم ولا يظهر لنا رقم جواله: لا تفترض دولته، اعرفها من لوكيشن المحل أو مما يقوله قبل ذكر أي سعر، وإذا احتجت رقم جواله لفتح حساب أو للدخول فاطلبه منه بلطف واكتبه في brand_phone" : "",
      teamMember && !statedPhone ? "" : `دولة ${teamMember ? "البراند" : "العميل"} من رقمه: ${origin.countryName}`,
      teamMember && !statedPhone ? "" : origin.servable
        ? (origin.inSaudi
          ? "رقم العميل سعودي: استخدم أسعار السعودية بالريال، إلا إذا أرسل لوكيشن المحل وطلع في دولة ثانية فدولة اللوكيشن هي اللي تحدد"
          : "رقم العميل من خارج السعودية: استخدم الأسعار بالدولار، إلا إذا أرسل لوكيشن المحل وطلع داخل السعودية فدولة اللوكيشن هي اللي تحدد")
        : brands.length
          ? "دولة رقم العميل من الدول اللي ما نفتح فيها حسابات جديدة حالياً، لكنه صاحب حساب قائم عندنا: اخدمه في حسابه كالمعتاد ولا تعتذر له عن الخدمة، بس لا تفتح له حساب جديد ولا تختر lead"
          : "دولة رقم العميل من الدول اللي ما نفتح لها حسابات حالياً: اعتذر منه بطريقة جميلة حسب قسم «دول ما نفتح لها حسابات حالياً»، بدون أسعار ولا بيانات ولا lead",
      `طريقة الكلام: ${sender.speech}`,
      chat.customer_name ? `اسم ${teamMember ? "عضو الفريق" : "العميل"} في واتساب: ${chat.customer_name}` : "",
      isNew && !reengaged ? "هذه محادثة جديدة: ابدأ بالترحيب" : "المحادثة مستمرة من قبل: لا ترحب، واقرأ كل الرسائل السابقة وكمل من حيث وقفت",
      opening ? `رسائل أرسلناها له قبل أول رد منه، وهو يرد عليها الحين:\n${opening}` : "",
      line === "notifications" && !teamMember ? "العميل يراسل رقم برندة للإشعارات، مو الرقم الأساسي: طبق قسم «رقم برندة للإشعارات»" : "",
      earlierNotices && !isReengageText(earlierNotices) ? `آخر ما أرسله له هذا الرقم قبل رسالته، وهي إشعارات آلية من المنصة:\n${earlierNotices}` : "",
      reengaged ? REENGAGE_CONTEXT : "",
      revisit ? REVISIT_CONTEXT : "",
      released ? RELEASED_CONTEXT : "",
      EXPLAIN_ONLY ? "تذكير: شغلك الآن شرح طريقة عمل النظام فقط حسب «قاعدة عليا من صاحب المنصة» في آخر التعليمات، بدون فتح حسابات ولا أي إجراء على أي حساب" : "",
      handoff ? "حوّلنا طلب العميل الأخير للفريق ولسا ما ردوا عليه: إذا سأل عنه قل له إنه عند الفريق وبيتواصلون معه، بدون ما تعد بوقت محدد. ساعده بنفسك في أي سؤال ثاني تقدر تجاوبه من معلوماتك، ولا تختر escalate لنفس الطلب مرة ثانية" : "",
      teamMember && !statedPhone ? "" : await accountLines(originPhone, chatId),
      waiting ? signupContext(waiting) : "",
      brands.length ? await ownerSetupContext(brands, chatId).catch(() => "") : "",
      `الوقت الآن في الرياض: ${new Date().toLocaleString("ar-SA-u-ca-gregory-nu-latn", { timeZone: "Asia/Riyadh", weekday: "long", hour: "numeric", minute: "2-digit" })}`,
    ].filter(Boolean).join("\n");

    const lastCustomer = history.filter(item => item.fresh).map(item => item.body ?? "").join("\n").trim();
    const pace = await sendingPace(chatId, line);
    if (pace === "busy_number") return "throttled";
    if (pace === "loop") {
      await pauseChat(chatId, 24, true);
      await notifyTeam(chatId, "escalate", "المحادثة فيها رسائل كثيرة ورا بعض، غالباً رد آلي من جهة العميل. وقفت الرد الآلي فيها 24 ساعة عشان ما يتقيد الرقم", lastCustomer);
      return "loop_paused";
    }
    await markPrimaryChatRead(chatId).catch(() => undefined);
    let decision = null;
    try { decision = await decideReply(history, context); } catch { decision = null; }
    if (!decision) {
      await notifyTeam(chatId, "failure", "", lastCustomer);
      await pauseChat(chatId, settings.pause_hours, true);
      return "failed";
    }

    if (revisit && decision.action === "escalate") { decision.action = "none"; decision.reply = ""; decision.team_note = ""; }
    // User's word of 2026-12-09: the agent opens no account and changes none. Whatever the model chose, a request that
    // needs doing goes to the user's number and the customer is told it reached the team.
    if (EXPLAIN_ONLY && (decision.action === "setup" || decision.action === "lead" || decision.renewal !== "none")) {
      const asked = decision.action === "lead" ? "العميل يبغى يفتح حساب في برندة" : decision.renewal !== "none" ? `العميل طلب ${decision.renewal === "renew" ? "تجديد" : "إلغاء"} اشتراكه` : "العميل طلب تعديل أو إجراء في حسابه";
      decision.team_note = [asked, decision.team_note.trim(), decision.brand_name.trim() ? `البراند: ${decision.brand_name.trim()}` : "", decision.location.trim() ? `اللوكيشن: ${decision.location.trim()}` : ""].filter(Boolean).join(" · ");
      decision.reply = handedOverReply(decision.reply);
      decision.action = "escalate";
      decision.renewal = "none";
    }
    let reply = decision.reply.trim();
    let files: SetupOutcome["files"] = [];
    let executed = "";
    // The brand's number a team member works on: what the agent read in this answer, else the last one sent.
    const brandPhone = teamMember ? (accountPhone(decision.brand_phone) ?? statedPhone) : null;
    const actingPhone = teamMember ? brandPhone : senderPhone;
    const actingBrands = !actingPhone ? [] : actingPhone === originPhone ? brands : await ownedBrands(actingPhone).catch((): OwnedBrand[] => []);
    if (teamMember && !brandPhone && (decision.action === "setup" || decision.action === "lead")) {
      reply = "أرسل لنا رقم جوال البراند عشان يكون الحساب عليه";
    } else if (decision.action === "setup") {
      if (!actingBrands.length || !actingPhone) {
        // Only the owner's sign-in number may change an account: anything else goes to the team.
        await notifyTeam(chatId, "escalate", teamMember
          ? `عضو الفريق طلب ضبط حساب على رقم ما له حساب فعّال برقم دخول. ${decision.team_note.trim()}`
          : `طلب ضبط حساب من رقم ليس رقم دخول صاحب حساب. ${decision.team_note.trim()}`, lastCustomer);
        reply = teamMember ? "ما لقينا حساب فعّال على رقم البراند هذا، إذا الحساب لسا ما تفعّل ننتظر تفعيله أول" : "وصل طلبك للفريق وبيتواصلون معك قريب";
      } else {
        // User's word of 2026-12-01: a self-registered account is activated only when the team says so. An owner's
        // own request is passed to the team; a team member working on the brand's number is the team's word.
        const outcome = await applyOwnerSetup(chatId, actingPhone, actingBrands, decision.setup, decision.location_country, teamMember)
          .catch((): SetupOutcome => ({ results: [{ ok: false, line: "تعذر تنفيذ الطلب الحين" }], files: [] }));
        const done = outcome.results.filter(result => result.ok);
        const failed = outcome.results.filter(result => !result.ok);
        files = outcome.files;
        executed = done.map(result => result.line).join("، ");
        if (failed.length) {
          // The model wrote its reply before the result was known: say what really happened instead.
          reply = [
            ...(done.length ? ["اللي انضبط:", ...done.map(result => `✅ ${result.line}`), ""] : []),
            "واللي ما اكتمل:", ...failed.map(result => `▫️ ${result.line}`),
          ].join("\n");
          await notifyTeam(chatId, "escalate", `الوكيل ما قدر يكمل ضبط الحساب لصاحبه: ${failed.map(result => result.line).join("، ")}`, lastCustomer);
        }
        // A team member activated a brand's account from their own chat. User's word of 2026-12-01: the agent does
        // not message owners who registered on the site, so the team member tells the owner.
        if (outcome.activated && teamMember) {
          const said = "الحساب تفعّل، وما راسلنا صاحبه";
          reply = [reply, said].filter(Boolean).join("\n");
          executed = [executed, said].filter(Boolean).join("، ");
        }
      }
    }
    // A renewal reminder answered with «جدد» or «الغ الاشتراك»: the owner's own sign-in number only (user's word of 2026-12-08)
    if (!teamMember && decision.renewal !== "none" && senderPhone && actingBrands.length) {
      const renewal = await handleRenewalAnswer(decision.renewal, actingBrands, chatId).catch(() => null);
      if (renewal) { reply = renewal.reply; executed = [executed, renewal.note].filter(Boolean).join("، "); }
    }
    // The first answer in every chat says it is automatic and how to reach the team (user's word of 2026-12-09)
    if (EXPLAIN_ONLY && !revisit) reply = withDisclosure(reply, disclosedIn(recent), decision.action === "escalate");
    for (const part of messageParts(reply)) {
      const sent = await sendFromPrimary(chatId, part);
      if (sent) await db.from("whatsapp_agent_messages").insert({ chat_id: chatId, provider_id: sent === "unknown" ? null : sent, role: "agent", kind: "text", body: part.slice(0, 8000) });
    }
    // Kept in the conversation for the agent only, so its next answer starts from what was really saved.
    if (executed) await db.from("whatsapp_agent_messages").insert({ chat_id: chatId, role: "agent", kind: "setup_result", body: `[تم حفظه في حساب العميل: ${executed}]`.slice(0, 8000) });
    for (const file of files) await sendUploadFromPrimary(chatId, file.bytes, file.name, file.mime, file.caption).catch(() => null);
    if (decision.action === "lead" && teamMember && !brandPhone) {
      // Asked for the brand's number above: no request without it.
    } else if (decision.action === "lead" && waiting) {
      // The account exists and waits for activation: there is nothing to request.
    } else if (decision.action === "lead") {
      // No accounts for the unserved countries, whatever the model chose: by the number or by the shop's location.
      const account = brandPhone ? customerOrigin(`${brandPhone}@c.us`) : origin;
      if (account.servable && isServedCountry(decision.location_country)) {
        const drafted = await createDraftFromLead(chatId, decision, chat.customer_name ?? null, brandPhone).catch(() => "save_failed");
        if (drafted === "existing_account") await notifyTeam(chatId, "escalate", `العميل طلب الشهر المجاني لكن رقمه مرتبط بحساب موجود في برندة. ${decision.team_note.trim()}`, lastCustomer);
        else if (!["draft", "already_open", "logo_updated", "not_served"].includes(drafted)) await notifyTrialRequest(chatId, decision.brand_name.trim(), decision.location.trim(), decision.team_note.trim());
      }
    } else if (decision.action === "escalate" && !(handoff && await noticedWithin(chatId, REMIND_EVERY_MS))) await notifyTeam(chatId, "escalate", decision.team_note.trim(), lastCustomer);
    // The owner of a waiting account asked for something only the team changes, such as the brand's name:
    // the team reads it while the agent goes on with the owner, so the chat is not paused.
    // The owner of a waiting account confirmed and asked for activation. The team decides: «موافق» right after this
    // notice, or quoting it, activates. Said once for an account, however many times the owner asks.
    if (waiting && !teamMember && !waiting.hold && decision.action === "setup" && decision.setup.activate_account
      && !recent.some(row => row.kind === "setup_result" && (row.body ?? "").includes(ACTIVATION_ASKED))) {
      const place = decision.location_country.trim().toUpperCase();
      await sendFromPrimary(BRANDA_TEAM_CHAT_ID, [
        `حساب ينتظر التفعيل: «${waiting.name}» أكد بياناته وجاهز للتفعيل`,
        `الجوال: +${waiting.phone}`,
        `النشاط: ${waiting.activity}`,
        place && !isServedCountry(place) ? `⚠️ لوكيشن المحل في ${regionName(place) ?? place}، ومن الدول اللي ما نفتح لها حسابات` : "",
        "رد «موافق» وأفعّله",
      ].filter(Boolean).join("\n")).catch(() => null);
    }
    if (waiting && decision.action !== "escalate" && decision.team_note.trim()) {
      await sendFromPrimary(BRANDA_TEAM_CHAT_ID, [`ملاحظة من الوكيل على حساب «${waiting.name}»`, `الجوال: +${waiting.phone}`, decision.team_note.trim().slice(0, 1200), "لو عندك تعليمات لهذا الحساب رد باقتباس هذي الملاحظة، مثل: تصنيفه كذا، أو موافق"].join("\n")).catch(() => null);
    }
    if (decision.opt_out && !teamMember) await stopOutreachFor(senderPhone);
    if (decision.action === "escalate") await pauseChat(chatId, settings.pause_hours, true);
    if (revisit) {
      // Answered or done now: the hand-off closes and the agent goes on as usual. Silent: it stays with the team
      const handled = (Boolean(reply) || Boolean(executed)) && !reply.includes("واللي ما اكتمل");
      await db.from("whatsapp_agent_messages").insert({ chat_id: chatId, role: "notice", kind: "revisit", body: (handled ? `عالجه الوكيل: ${executed || reply}${decision.team_note.trim() ? ` · باقي للفريق: ${decision.team_note.trim()}` : ""}` : "بقي عند الفريق").slice(0, 8000) });
      // Part of it still with the team: the hand-off stays open and the team is still reminded
      const leftover = decision.team_note.trim();
      if (handled && !leftover) await db.from("whatsapp_agent_chats").update({ escalated_at: null, paused_until: null }).eq("chat_id", chatId);
      else if (handled) await db.from("whatsapp_agent_chats").update({ paused_until: null }).eq("chat_id", chatId);
      return handled ? "revisit_handled" : "revisit_left";
    }
    await db.from("whatsapp_agent_chats").update({ last_reply_at: new Date().toISOString() }).eq("chat_id", chatId);
    return decision.action === "none" ? "replied" : decision.action;
  } finally {
    await db.from("whatsapp_agent_chats").update({ lock_until: null, lock_token: null }).eq("chat_id", chatId).eq("lock_token", token);
  }
}

const REVISIT_CONTEXT = [
  "مراجعة طلب مفتوح: هذي المحادثة حوّلناها لفريق برندة قبل وما ردوا للحين، والعميل ما كتب شي جديد",
  "صار عندك الحين أدوات ما كانت عندك وقت التحويل: ألوان البطاقة، لغة الحساب، حذف فرع، كلمة مرور جديدة، إيقاف المنيو أو تشغيل خدمة في الشهر المجاني، وكل ضبط الحساب",
  "اقرأ آخر طلب للعميل. إذا تقدر تنفذه الحين نفذه بـ setup، أو إذا تقدر تجاوبه من معلوماتك جاوبه، واكتب له رسالة قصيرة إنك رجعت لطلبه وهذا اللي انضبط أو هذا الجواب، بدون ترحيب",
  "وإذا بقي جزء من طلبه ما تقدر عليه، اكتب هذا الجزء بس في team_note عشان يبقى عند الفريق",
  "إذا ما تقدر تنفذه ولا تجاوبه، اختر none واترك reply فاضي: الطلب يبقى عند الفريق ولا نكتب للعميل شي. لا تختر escalate، ولا تسأله أسئلة إلا معلومة صغيرة تحتاجها عشان تنفذ طلبه",
].join("\n");
// Hand-offs older than the agent's new tools (main 53054e2a, live 2026-12-08 10:41 UTC) are read again once
const REVISIT_BEFORE = "2026-12-08T10:42:00Z";
const REVISIT_GAP_MS = 3 * 60_000;

/** One open hand-off a run, at most every three minutes, daytime in Riyadh: read again by the agent (user's word of 2026-12-08) */
export async function revisitOpenHandoffs() {
  // User's word of 2026-12-09: the agent no longer acts on requests, so open hand-offs stay with the team
  if (EXPLAIN_ONLY) return "explain_only";
  const hour = Number(new Intl.DateTimeFormat("en-GB", { hour: "numeric", hourCycle: "h23", timeZone: "Asia/Riyadh" }).format(new Date()));
  if (hour < 9 || hour >= 23) return "night";
  const settings = await agentSettings();
  if (!settings?.enabled) return "off";
  const db = createAdminClient();
  const { data: last } = await db.from("whatsapp_agent_messages").select("created_at").eq("role", "notice").eq("kind", "revisit")
    .gte("created_at", new Date(Date.now() - REVISIT_GAP_MS).toISOString()).limit(1);
  if (last?.length) return "paced";
  const { data: chats } = await db.from("whatsapp_agent_chats").select("chat_id,escalated_at").not("escalated_at", "is", null)
    .lt("escalated_at", REVISIT_BEFORE).gte("escalated_at", new Date(Date.now() - 7 * 86_400_000).toISOString()).order("escalated_at", { ascending: true }).limit(200);
  for (const chat of chats ?? []) {
    if (!await openHandoff(chat.chat_id, chat.escalated_at)) continue;
    const { data: done } = await db.from("whatsapp_agent_messages").select("id").eq("chat_id", chat.chat_id).eq("role", "notice").eq("kind", "revisit").limit(1);
    if (done?.length) continue;
    // A chat stopped for a loop of automatic replies stays stopped
    const { data: notice } = await db.from("whatsapp_agent_messages").select("body").eq("chat_id", chat.chat_id).eq("role", "notice").in("kind", ["escalate", "failure"])
      .order("created_at", { ascending: false }).limit(5);
    if ((notice ?? []).some(row => (row.body ?? "").includes("رسائل كثيرة ورا بعض"))) {
      await db.from("whatsapp_agent_messages").insert({ chat_id: chat.chat_id, role: "notice", kind: "revisit", body: "بقي عند الفريق: محادثة موقوفة لرسائل آلية" });
      continue;
    }
    return await answerChat(chat.chat_id, false, true);
  }
  return "none_left";
}

const REMIND_EVERY_MS = 6 * 3_600_000;
const REMIND_GAP_MS = 10 * 60_000;
const REMIND_FOR_MS = 3 * 86_400_000;
const REMINDER_HEAD = "⏰ تذكير";
const LATEST_HEAD = "آخر ما كتبه العميل:";

/** A notice about this chat reached the team within the window */
async function noticedWithin(chatId: string, windowMs: number) {
  const { data } = await createAdminClient().from("whatsapp_agent_messages").select("id").eq("chat_id", chatId).eq("role", "notice")
    .in("kind", ["escalate", "failure"]).gte("created_at", new Date(Date.now() - windowMs).toISOString()).limit(1);
  return Boolean(data?.length);
}

/**
 * User's word of 2026-12-07 («خله يرجع يرسل لي ايش يبغى»): a hand-off the team has not answered is sent to the team
 * again, as a notice it can quote to answer the customer. One reminder every ten minutes at most, each hand-off at most
 * every six hours, for three days, between 9 in the morning and midnight Riyadh time.
 */
export async function remindOpenHandoffs() {
  const hour = Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Riyadh", hour: "numeric", hourCycle: "h23" }).format(new Date()));
  if (hour < 9) return { reminded: 0, reason: "night" };
  const db = createAdminClient();
  const now = Date.now();
  const { data: lastReminder } = await db.from("whatsapp_agent_messages").select("id").eq("role", "notice").like("body", `${REMINDER_HEAD}%`)
    .gte("created_at", new Date(now - REMIND_GAP_MS).toISOString()).limit(1);
  if (lastReminder?.length) return { reminded: 0, reason: "gap" };
  const { data: chats } = await db.from("whatsapp_agent_chats").select("chat_id,escalated_at").not("escalated_at", "is", null)
    .gte("escalated_at", new Date(now - REMIND_FOR_MS).toISOString()).order("escalated_at", { ascending: true }).limit(200);
  for (const chat of chats ?? []) {
    if (!await openHandoff(chat.chat_id, chat.escalated_at)) continue;
    const { data: notices } = await db.from("whatsapp_agent_messages").select("body,created_at").eq("chat_id", chat.chat_id).eq("role", "notice")
      .in("kind", ["escalate", "failure"]).order("created_at", { ascending: false }).limit(1);
    const notice = notices?.[0];
    if (!notice?.body || now - Date.parse(notice.created_at) < REMIND_EVERY_MS) continue;
    const { data: said } = await db.from("whatsapp_agent_messages").select("body").eq("chat_id", chat.chat_id).eq("role", "customer")
      .order("created_at", { ascending: false }).limit(1);
    const hours = Math.max(1, Math.round((now - Date.parse(chat.escalated_at)) / 3_600_000));
    const original = String(notice.body).split("\n").filter((row, index) => !(index === 0 && row.startsWith(REMINDER_HEAD)) && !row.startsWith(LATEST_HEAD)).join("\n");
    const latest = String(said?.[0]?.body ?? "").trim().slice(0, 500);
    const message = [
      `${REMINDER_HEAD}: هذا الاستفسار ينتظر ردك من ${hours < 48 ? `${hours} ساعة` : `${Math.round(hours / 24)} يوم`}`,
      original,
      latest ? `${LATEST_HEAD} ${latest}` : "",
    ].filter(Boolean).join("\n");
    // Reminders follow the notice: from the number the customer wrote to, to that number's team phone
    const line = await lineOfChat(chat.chat_id);
    const sent = await sendFromPrimary(teamChatOf(line), message, line).catch(() => null);
    if (sent && sent !== "unknown") await db.from("whatsapp_agent_messages").insert({ chat_id: chat.chat_id, provider_id: sent, role: "notice", kind: "escalate", body: message.slice(0, 8000) });
    return { reminded: sent ? 1 : 0 };
  }
  return { reminded: 0 };
}

/** Backstop for answers an interrupted webhook did not finish. */
export async function answerWaitingChats(limit = 6) {
  const settings = await agentSettings();
  if (!settings?.enabled) return { checked: 0 };
  const since = new Date(Date.now() - 6 * 3_600_000).toISOString();
  const quiet = new Date(Date.now() - 45_000).toISOString();
  // Every chat of the last six hours is read: on 2026-12-06 over fifty answered chats filled a window of the
  // fifty oldest, and a customer who wrote while the number was down was never reached
  const { data } = await createAdminClient().from("whatsapp_agent_chats").select("chat_id,last_in_at,last_reply_at,paused_until,escalated_at")
    .gte("last_in_at", since).lte("last_in_at", quiet).order("last_in_at", { ascending: true }).limit(1000);
  const candidates = (data ?? []).filter(chat =>
    (!settings.only_chats.length || settings.only_chats.includes(chat.chat_id)) &&
    (!chat.last_reply_at || chat.last_reply_at < chat.last_in_at) && (!chat.paused_until || new Date(chat.paused_until) < new Date()),
  );
  // Held chats never take a slot from a customer the agent may answer
  const waiting: typeof candidates = [];
  for (const chat of candidates) {
    if (waiting.length >= limit) break;
    if (!await heldForTeam(chat.chat_id, chat.escalated_at)) waiting.push(chat);
  }
  const results = await Promise.allSettled(waiting.map(chat => answerChat(chat.chat_id, false)));
  return { checked: waiting.length, results: results.map(result => result.status === "fulfilled" ? result.value : "error") };
}
