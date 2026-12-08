import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { isTestBrand } from "@/lib/admin/brand-health";
import { customerOrigin } from "@/lib/whatsapp/agent/dialect";
import { canStartChats, sendFromPrimary } from "@/lib/whatsapp/agent/primary";
import { openHandoff } from "@/lib/whatsapp/agent/hold";

/**
 * Renewal reminders on WhatsApp (user's word of 2026-12-08). A brand with more than ten loyalty cards whose period
 * ends soon, still on trial or paying without automatic renewal, is reminded 72, 48, 24 and 12 hours before the end
 * with the payment link, until its owner answers. A card that fails to renew brings the link and the choice to try the
 * card again. The owner's answers («جدد» or «الغ الاشتراك») are handled by the agent through handleRenewalAnswer.
 * Candidates and every write live in the database (migration 20261208100000_renewal_reminders.sql)
 */

const HOUR = 3_600_000;
const STAGES = [{ id: "72h", hours: 72 }, { id: "48h", hours: 48 }, { id: "24h", hours: 24 }, { id: "12h", hours: 12 }] as const;
const PER_RUN = 5;

type Candidate = {
  cafeId: string; name: string; slug: string; periodEnd: string | null; ownerPhone: string | null; ownerName: string | null;
  trial: boolean; autoRenew: boolean; optedOut: boolean; failedAttempt: { id: string; try: number; at: string } | null;
};
type Outcome = { cafeId: string; attemptId: string; chatId: string | null; status: "paid" | "failed"; name: string; periodEnd: string | null };

function siteUrl() {
  return (process.env.NEXT_PUBLIC_APP_URL?.trim() || process.env.APP_URL?.trim() || "https://barndaksa.com").replace(/\/+$/, "");
}
export const renewalPaymentLink = () => `${siteUrl()}/dashboard/subscription`;

function riyadhHour(now = new Date()) {
  return Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Riyadh", hour: "2-digit", hour12: false }).format(now));
}
function riyadhDate(value: string) {
  return new Intl.DateTimeFormat("ar-SA-u-ca-gregory-nu-latn", { timeZone: "Asia/Riyadh", weekday: "long", day: "numeric", month: "long" }).format(new Date(value));
}
const timeLeft = (stage: typeof STAGES[number]["id"]) => ({ "72h": "3 أيام", "48h": "يومين", "24h": "يوم واحد", "12h": "12 ساعة" })[stage];

export function reminderMessage(row: Pick<Candidate, "name" | "ownerName" | "trial">, stage: typeof STAGES[number]["id"]) {
  const what = row.trial ? "الفترة التجريبية" : "اشتراك";
  const greeting = `السلام عليكم${row.ownerName ? ` ${row.ownerName}` : ""} 👋`;
  if (stage === "72h") return [
    greeting,
    `باقي ${timeLeft(stage)} على نهاية ${what} ${row.name} في برندة`,
    `تقدرون تجددون وتدفعون بالبطاقة من هنا ويتفعّل الاشتراك فورًا، ومعه خيار التجديد التلقائي عشان ما يتوقف حسابكم`,
    renewalPaymentLink(),
    "حابين نجدد لكم؟ ردوا «جدد» أو «الغ الاشتراك»",
  ].join("\n");
  return [
    `تذكير من برندة: باقي ${timeLeft(stage)} على نهاية ${what} ${row.name}`,
    `للتجديد والدفع بالبطاقة: ${renewalPaymentLink()}`,
    "ردوا «جدد» أو «الغ الاشتراك»",
  ].join("\n");
}

const cardFailedMessage = (name: string) => [
  `ما قدرنا نخصم تجديد اشتراك ${name} في برندة من البطاقة المحفوظة`,
  `تقدرون تدفعون من هنا ويتفعّل الاشتراك فورًا: ${renewalPaymentLink()}`,
  "أو ردوا «جدد» ونحاول نخصم من البطاقة مرة ثانية، أو «الغ الاشتراك» لو ما تبون التجديد",
].join("\n");

async function send(chatId: string, message: string) {
  const db = createAdminClient();
  const sent = await sendFromPrimary(chatId, message, "primary").catch(() => "failed" as const);
  if (sent && sent !== "failed") {
    const origin = customerOrigin(chatId);
    await db.from("whatsapp_agent_chats").upsert({ chat_id: chatId, country: origin.country, updated_at: new Date().toISOString() }, { onConflict: "chat_id" });
    await db.from("whatsapp_agent_messages").insert({ chat_id: chatId, provider_id: sent === "unknown" ? null : sent, role: "agent", kind: "renewal", body: message });
    await db.from("whatsapp_agent_chats").update({ last_reply_at: new Date().toISOString() }).eq("chat_id", chatId);
  }
  return sent;
}

/** Claims a notice before its message leaves, so it is never sent twice. Released only when nothing left this server */
async function claim(row: { cafe_id: string; period_end: string | null; stage: string; attempt_id?: string | null; chat_id: string }) {
  const db = createAdminClient();
  const { data, error } = await db.from("subscription_renewal_notices").insert(row).select("id").maybeSingle();
  return error || !data ? null : String(data.id);
}
async function release(id: string) {
  await createAdminClient().from("subscription_renewal_notices").delete().eq("id", id);
}

export async function runRenewalReminders() {
  const db = createAdminClient();
  const { data: settings } = await db.from("whatsapp_agent_settings").select("enabled").eq("id", true).maybeSingle();
  if (!settings?.enabled) return "off";
  const hour = riyadhHour();
  if (hour < 8 || hour >= 23) return "night";
  if (!await canStartChats()) return "restricted";
  let sent = 0;

  // A try the owner asked for has finished: tell them how it went
  const outcomes = await db.rpc("renewal_requested_outcomes");
  for (const row of (Array.isArray(outcomes.data) ? outcomes.data : []) as Outcome[]) {
    if (sent >= PER_RUN || !row.chatId) break;
    const id = await claim({ cafe_id: row.cafeId, period_end: null, stage: "retry_result", attempt_id: row.attemptId, chat_id: row.chatId });
    if (!id) continue;
    const message = row.status === "paid"
      ? `تم تجديد اشتراك ${row.name} في برندة من البطاقة المحفوظة ✅${row.periodEnd ? `\nيستمر الاشتراك إلى ${riyadhDate(row.periodEnd)}` : ""}`
      : `حاولنا مرة ثانية وما قدرنا نخصم من البطاقة\nادفعوا من بوابة الدفع هنا ويتفعّل اشتراككم فورًا: ${renewalPaymentLink()}`;
    const result = await send(row.chatId, message);
    if (result === null) await release(id); else if (result !== "failed") sent++;
  }

  const candidates = await db.rpc("renewal_reminder_candidates");
  if (candidates.error || !Array.isArray(candidates.data)) return candidates.error ? "candidates_unavailable" : sent;
  const now = Date.now();
  for (const row of candidates.data as Candidate[]) {
    if (sent >= PER_RUN) break;
    if (!row.ownerPhone || row.optedOut || isTestBrand(row)) continue;
    const chatId = `${row.ownerPhone}@c.us`;
    if (!customerOrigin(chatId).servable) continue;
    const { data: chat } = await db.from("whatsapp_agent_chats").select("last_in_at,escalated_at").eq("chat_id", chatId).maybeSingle();
    // The team is talking with this owner: leave it to them
    if (await openHandoff(chatId, chat?.escalated_at).catch(() => false)) continue;

    // The saved card was refused on its first try: the link, and the choice to try it again
    if (row.failedAttempt && row.failedAttempt.try === 1) {
      const { data: asked } = await db.from("subscription_renewal_notices").select("id").eq("attempt_id", row.failedAttempt.id).eq("stage", "retry_requested").limit(1);
      if (!asked?.length) {
        const id = await claim({ cafe_id: row.cafeId, period_end: row.periodEnd, stage: "card_failed", attempt_id: row.failedAttempt.id, chat_id: chatId });
        if (id) {
          const result = await send(chatId, cardFailedMessage(row.name));
          if (result === null) await release(id); else if (result !== "failed") sent++;
          continue;
        }
      }
    }

    // A card that renews by itself needs no reminder
    if (row.autoRenew || !row.periodEnd) continue;
    const left = (Date.parse(row.periodEnd) - now) / HOUR;
    if (!(left > 0)) continue;
    const due = [...STAGES].reverse().find(stage => stage.hours >= left);
    if (!due) continue;
    const { data: notices } = await db.from("subscription_renewal_notices").select("stage,created_at")
      .eq("cafe_id", row.cafeId).eq("period_end", row.periodEnd).is("attempt_id", null).order("created_at", { ascending: false });
    if ((notices ?? []).some(notice => notice.stage === due.id)) continue;
    // The owner answered a reminder of this period: the agent carries on the conversation, no more reminders
    const last = notices?.[0]?.created_at;
    if (last && chat?.last_in_at && Date.parse(chat.last_in_at) > Date.parse(last)) continue;
    const id = await claim({ cafe_id: row.cafeId, period_end: row.periodEnd, stage: due.id, chat_id: chatId });
    if (!id) continue;
    const result = await send(chatId, reminderMessage(row, due.id));
    if (result === null) await release(id); else if (result !== "failed") sent++;
  }
  return sent;
}

/**
 * The owner answered a reminder with «جدد» or «الغ الاشتراك». The model only recognises the answer; what is done and
 * what the owner is told come from here, so the reply never promises what did not happen. Among the owner's brands,
 * the one most recently reminded is meant
 */
export async function handleRenewalAnswer(answer: "renew" | "cancel", brands: { id: string; name: string }[], chatId: string) {
  if (!brands.length) return null;
  const db = createAdminClient();
  const { data: recent } = await db.from("subscription_renewal_notices").select("cafe_id").in("cafe_id", brands.map(brand => brand.id))
    .order("created_at", { ascending: false }).limit(1);
  const brand = brands.find(item => item.id === recent?.[0]?.cafe_id) ?? brands[0];

  if (answer === "cancel") {
    const { data, error } = await db.rpc("agent_stop_subscription_renewal", { p_cafe_id: brand.id });
    if (error) return null;
    const result = (data ?? {}) as { periodEnd?: string | null; autoRenewStopped?: boolean };
    return {
      reply: [
        `تم، أوقفنا تنبيهات التجديد${result.autoRenewStopped ? " والتجديد التلقائي" : ""} لـ${brand.name}`,
        result.periodEnd ? `يبقى الاشتراك شغال إلى ${riyadhDate(result.periodEnd)} وبعدها يتوقف الحساب` : "",
        `لو غيرتوا رأيكم تقدرون تجددون في أي وقت من هنا: ${renewalPaymentLink()}`,
      ].filter(Boolean).join("\n"),
      note: `أوقف صاحب ${brand.name} تنبيهات التجديد والتجديد التلقائي`,
    };
  }

  const { data, error } = await db.rpc("agent_request_card_renewal", { p_cafe_id: brand.id });
  if (error) return null;
  const result = (data ?? {}) as { result?: string; attemptId?: string };
  if (result.result === "queued" && result.attemptId) {
    await db.from("subscription_renewal_notices").insert({ cafe_id: brand.id, period_end: null, stage: "retry_requested", attempt_id: result.attemptId, chat_id: chatId });
    return { reply: `تمام، بنحاول نخصم تجديد ${brand.name} من البطاقة المحفوظة خلال دقائق ونبلغكم بالنتيجة`, note: `طلب صاحب ${brand.name} تجديد الاشتراك من البطاقة` };
  }
  return {
    reply: [
      `تقدرون تجددون اشتراك ${brand.name} وتدفعون بالبطاقة من هنا ويتفعّل فورًا`,
      renewalPaymentLink(),
      "وتقدرون تفعّلون التجديد التلقائي من نفس الصفحة عشان يتجدد بدون ما تحتاجون تدفعون كل مرة",
    ].join("\n"),
    note: `وجهنا صاحب ${brand.name} لبوابة الدفع للتجديد`,
  };
}
