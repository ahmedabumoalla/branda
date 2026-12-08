import "server-only";
import { z } from "zod/v4";
import { createAdminClient } from "@/lib/supabase/admin";
import { assessBrand, isTestBrand, type BrandMonitorRow } from "@/lib/admin/brand-health";
import { customerOrigin } from "@/lib/whatsapp/agent/dialect";
import { structuredCall } from "@/lib/whatsapp/agent/brain";
import { canStartChats, sendFromPrimary } from "@/lib/whatsapp/agent/primary";
import { openHandoff } from "@/lib/whatsapp/agent/hold";

const HOUR = 3_600_000;
/** User's word of 2026-11-29: help idle brands gently. At most one reminder a week later, then silence. */
const MAX_ATTEMPTS = 2;
const REMINDER_AFTER = 7 * 24 * HOUR;
const MIN_GAP = 10 * 60_000;
/** User's word of 2026-12-01, after the primary number was restricted: at most ten idle brands a day, never more. */
const DAILY = 10;
/** User's word of 2026-12-08: a brand with three loyalty cards or more that goes idle for three days is followed up
 * automatically, without waiting for the team's switch. The team can still switch one brand off */
const AUTO_FOLLOW_CARDS = 3;

/** A brand that came back to work after its last follow-up starts again: a later idle spell is followed up anew */
function attemptsOf(row: BrandMonitorRow) {
  return row.lastUsage && row.outreachLast && Date.parse(row.lastUsage) > Date.parse(row.outreachLast) ? 0 : row.outreachAttempts;
}

/** The start of today in Riyadh, which keeps one offset all year. */
function riyadhDayStart(now = Date.now()) {
  const shifted = new Date(now + 3 * HOUR);
  shifted.setUTCHours(0, 0, 0, 0);
  return new Date(shifted.getTime() - 3 * HOUR).toISOString();
}

/** The owner asked not to be contacted: never follow up any of their brands again. */
export async function stopOutreachFor(phone: string) {
  // An empty phone (a hidden number) would match every brand without a phone on file
  if (!phone.replace(/\D/g, "")) return;
  const db = createAdminClient();
  const { data } = await db.from("cafe_settings").select("cafe_id").eq("owner_phone", phone);
  for (const row of data ?? []) {
    await db.from("whatsapp_agent_outreach").upsert({ cafe_id: row.cafe_id, chat_id: `${phone}@c.us`, opted_out: true, updated_at: new Date().toISOString() }, { onConflict: "cafe_id" });
  }
}

function riyadhHour(now = new Date()) {
  return Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Riyadh", hour: "2-digit", hour12: false }).format(now));
}

const Message = z.object({ message: z.string() });

/** The one gentle message an idle brand's owner receives. Never a template: written for that brand. */
export async function composeOutreachMessage(input: { brandName: string; ownerName: string | null; speech: string; reasons: string[]; reminder: boolean }) {
  const written = await structuredCall(Message,
    `أنت فريق برندة، منصة بطاقات الولاء والمنيو الإلكتروني. اكتب رسالة واتساب واحدة لصاحب محل عنده حساب عندنا وما استخدمه آخر أيام.
الهدف إنه يحس إننا معه ونساعده، مو إننا نلومه أو نضغط عليه. لا تزعله أبداً ولا تذكر إنه مقصر أو خامل أو إننا نراقب حسابه
- سطرين أو ثلاثة بالكثير، بدون روابط، بدون عناوين، رمز تعبيري واحد بالكثير، بدون نقطة في آخر الجمل
- ابدأ بالسلام وناده باسمه إذا موجود، واذكر اسم محله
- اسأله بلطف إذا فيه شي ما اتضح له في الحساب أو يحتاج نساعده خطوة بخطوة
- إذا فيه نقطة واحدة واضحة تساعده يبدأ، اعرض المساعدة فيها بلطف بدون قائمة
- ${input.reminder ? "هذه متابعة ثانية بعد أسبوع من رسالة سابقة ما رد عليها: خلها أخف وأقصر وقل إننا موجودين متى ما احتاج" : "هذه أول رسالة متابعة"}
- طريقة الكلام: ${input.speech}. لا تستخدم كلمة «وش»
- تكلم بصيغة الجمع باسم فريق برندة، ولا تستخدم اسم شخص من الفريق`,
    `اسم المحل: ${input.brandName}\nاسم صاحب الحساب: ${input.ownerName ?? "غير معروف"}\nملاحظات من سجل الحساب: ${input.reasons.join("، ") || "لا شي محدد"}`).catch(() => null);
  return written?.message.trim() || null;
}

/**
 * One follow-up per run at most, only in Riyadh daytime, spaced out and capped per hour, only to
 * owners who already received their login from the primary number. Off until the team switches it on:
 * for all brands (outreach_enabled) or for one brand (whatsapp_agent_outreach.follow). A brand the team
 * switched off stays out even while the switch for all is on.
 */
export async function runOutreach() {
  const db = createAdminClient();
  const { data: settings } = await db.from("whatsapp_agent_settings").select("enabled,outreach_enabled,outreach_hourly").eq("id", true).maybeSingle();
  if (!settings?.enabled) return "off";
  // Before the column exists this read fails and only the switch for all counts, as before.
  const { data: choices } = await db.from("whatsapp_agent_outreach").select("cafe_id,follow").not("follow", "is", null);
  const chosen = new Map((choices ?? []).map(row => [String(row.cafe_id), row.follow === true]));
  const hour = riyadhHour();
  if (hour < 10 || hour >= 21) return "night";
  if (!process.env.ANTHROPIC_API_KEY?.trim()) return "no_key";
  // A follow-up starts a chat: from the primary number only, and nothing is counted while it is not linked.
  if (!await canStartChats()) return "restricted";
  const today = await db.from("whatsapp_agent_outreach").select("cafe_id", { count: "exact", head: true }).gte("last_sent_at", riyadhDayStart());
  if (today.error) return "count_unavailable";
  if ((today.count ?? 0) >= DAILY) return "daily_cap";

  const { data: recent } = await db.from("whatsapp_agent_outreach").select("last_sent_at").gte("last_sent_at", new Date(Date.now() - HOUR).toISOString());
  const sentTimes = (recent ?? []).map(row => Date.parse(String(row.last_sent_at)));
  if (sentTimes.length >= settings.outreach_hourly) return "hourly_cap";
  if (sentTimes.some(time => Date.now() - time < MIN_GAP)) return "spacing";

  const monitor = await db.rpc("agent_brand_monitor_rows");
  if (monitor.error || !Array.isArray(monitor.data)) return "monitor_unavailable";
  const rows = monitor.data as BrandMonitorRow[];
  const now = Date.now();
  const candidates = rows.filter(row => {
    const choice = chosen.get(row.id);
    const automatic = row.cards >= AUTO_FOLLOW_CARDS;
    if (choice === false || !(choice === true || settings.outreach_enabled || automatic)) return false;
    // Owners who registered themselves are never messaged (user's word of 2026-12-01)
    if (!row.ownerPhone || row.selfSignup || isTestBrand(row) || row.outreachOptedOut || attemptsOf(row) >= MAX_ATTEMPTS) return false;
    if (attemptsOf(row) > 0 && row.outreachLast && now - Date.parse(row.outreachLast) < REMINDER_AFTER) return false;
    if (row.outreachHold && Date.parse(row.outreachHold) > now) return false;
    if (!customerOrigin(`${row.ownerPhone}@c.us`).servable) return false;
    return assessBrand(row, now).health === "idle";
  // Newer accounts first: they are the ones a little help can still get started.
  }).sort((a, b) => attemptsOf(a) - attemptsOf(b) || Date.parse(b.createdAt) - Date.parse(a.createdAt));

  for (const row of candidates.slice(0, 5)) {
    const chatId = `${row.ownerPhone}@c.us`;
    // Leave chats that are already talking or that the team is handling.
    const { data: chat } = await db.from("whatsapp_agent_chats").select("paused_until,last_in_at,escalated_at").eq("chat_id", chatId).maybeSingle();
    if (chat?.paused_until && Date.parse(chat.paused_until) > now) continue;
    if (await openHandoff(chatId, chat?.escalated_at)) continue;
    if (chat?.last_in_at && now - Date.parse(chat.last_in_at) < 72 * HOUR) continue;

    const origin = customerOrigin(chatId);
    const message = await composeOutreachMessage({
      brandName: row.name, ownerName: row.ownerName, speech: origin.speech,
      reasons: assessBrand(row, now).reasons, reminder: attemptsOf(row) > 0,
    });
    if (!message) return "compose_failed";

    // Count the attempt before sending: an uncertain send is never repeated.
    const claimed = await db.from("whatsapp_agent_outreach").upsert({ cafe_id: row.id, chat_id: chatId, attempts: attemptsOf(row) + 1, last_sent_at: new Date().toISOString(), updated_at: new Date().toISOString() }, { onConflict: "cafe_id" });
    if (claimed.error) return "claim_failed";
    await db.from("whatsapp_agent_chats").upsert({ chat_id: chatId, country: origin.country, updated_at: new Date().toISOString() }, { onConflict: "chat_id" });
    const sent = await sendFromPrimary(chatId, message, "primary").catch(() => null);
    if (!sent) return "send_failed";
    await db.from("whatsapp_agent_messages").insert({ chat_id: chatId, provider_id: sent === "unknown" ? null : sent, role: "agent", kind: "outreach", body: message });
    await db.from("whatsapp_agent_chats").update({ last_reply_at: new Date().toISOString() }).eq("chat_id", chatId);
    return "sent";
  }
  return "none";
}
