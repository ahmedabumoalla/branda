import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { BRANDA_TEAM_CHAT_ID } from "@/lib/whatsapp/green-api";
import { sendFromPrimary } from "@/lib/whatsapp/agent/primary";
import { announcePendingDrafts, pendingDraftCount } from "@/lib/whatsapp/agent/drafts";
import { pendingSignups, type PendingSignup } from "@/lib/whatsapp/agent/signups";

const HOUR = 3_600_000;
const NEWLINE = "\n";
const RIYADH_OFFSET = 3 * HOUR;

/**
 * User's word of 2026-12-05: the agent reports to the team at noon and at midnight, Riyadh time: how many people
 * wrote, how many questions still wait for the team with their numbers, and how many brands registered. The run
 * every minute sends it in the first half hour of the slot, once: the slot's key is claimed before sending.
 */
export function agentReportSlot(now = Date.now()) {
  const local = new Date(now + RIYADH_OFFSET);
  const hour = local.getUTCHours();
  if ((hour !== 0 && hour !== 12) || local.getUTCMinutes() >= 30) return null;
  const until = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate(), hour) - RIYADH_OFFSET;
  return { key: `agent-report:${new Date(until + RIYADH_OFFSET).toISOString().slice(0, 13)}`, since: until - 12 * HOUR, until, noon: hour === 12 };
}

const riyadh = (iso: string) => new Date(iso).toLocaleString("ar-SA-u-ca-gregory-nu-latn", {
  timeZone: "Asia/Riyadh", weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit",
});
const phoneOf = (chatId: string) => chatId.endsWith("@lid") ? "رقمه مخفي في واتساب" : `+${chatId.replace(/@c\.us$/, "")}`;

export type AgentReport = { wrote: number; open: { chatId: string; name: string | null; since: string }[]; brands: string[]; approvals?: number };

/** The figures for one slot, read from the agent's own records and the brands table */
export async function readAgentReport(since: number, until: number): Promise<AgentReport> {
  const db = createAdminClient();
  const from = new Date(since).toISOString(), to = new Date(until).toISOString();
  const [incoming, escalated, brands] = await Promise.all([
    db.from("whatsapp_agent_messages").select("chat_id").eq("role", "customer").gte("created_at", from).lt("created_at", to).limit(5000),
    db.from("whatsapp_agent_chats").select("chat_id,customer_name,escalated_at").not("escalated_at", "is", null).order("escalated_at", { ascending: true }).limit(200),
    db.from("cafes").select("name").is("deleted_at", null).gte("created_at", from).lt("created_at", to).order("created_at", { ascending: true }).limit(200),
  ]);
  if (incoming.error || escalated.error || brands.error) throw new Error("AGENT_REPORT_UNREADABLE");
  const wrote = new Set((incoming.data ?? []).map(row => row.chat_id).filter(id => id !== BRANDA_TEAM_CHAT_ID)).size;
  const open: AgentReport["open"] = [];
  for (const chat of escalated.data ?? []) {
    const answered = await db.from("whatsapp_agent_messages").select("id").eq("chat_id", chat.chat_id).eq("role", "team").gt("created_at", chat.escalated_at).limit(1);
    if (answered.error) throw new Error("AGENT_REPORT_UNREADABLE");
    if (!answered.data?.length) open.push({ chatId: chat.chat_id, name: chat.customer_name, since: chat.escalated_at });
  }
  return { wrote, open, brands: (brands.data ?? []).map(row => String(row.name ?? "").trim()).filter(Boolean) };
}

export function agentReportText(report: AgentReport, noon: boolean, until: number) {
  const day = new Date(until).toLocaleDateString("ar-SA-u-ca-gregory-nu-latn", { timeZone: "Asia/Riyadh", weekday: "long", day: "numeric", month: "long" });
  const lines = [
    `📋 تقرير الوكيل · ${noon ? "12 الظهر" : "12 الليل"} · ${day}`,
    `آخر 12 ساعة، ${noon ? "من 12 الليل إلى 12 الظهر" : "من 12 الظهر إلى 12 الليل"}`,
    "",
    `👥 عملاء راسلوا: ${report.wrote}`,
    `⏳ استفسارات مفتوحة تنتظر ردك: ${report.open.length}`,
    `🏪 براندات جديدة سجلت: ${report.brands.length}`,
    ...(report.approvals ? [`✅ براندات تنتظر موافقتك: ${report.approvals}`] : []),
  ];
  if (report.brands.length) lines.push(`${report.brands.slice(0, 15).join("، ")}${report.brands.length > 15 ? ` و${report.brands.length - 15} غيرها` : ""}`);
  if (report.open.length) {
    lines.push("", "الاستفسارات المفتوحة، والوكيل ساكت فيها لين ترد:");
    report.open.slice(0, 40).forEach((item, index) => lines.push(`${index + 1}. ${item.name?.trim() || "بدون اسم"} · ${phoneOf(item.chatId)} · من ${riyadh(item.since)}`));
    if (report.open.length > 40) lines.push(`و${report.open.length - 40} استفسار غيرها`);
    lines.push("", "رد باقتباس تنبيه العميل أو راسله بنفسك، والوكيل يكمل معه بعد ساعة من ردك");
  }
  return lines.join("\n");
}

/** Called every minute by the agent jobs. Returns what it did, never raises for a report that waits */
export async function sendAgentReportIfDue(now = Date.now()) {
  const slot = agentReportSlot(now);
  if (!slot) return "not_due";
  const db = createAdminClient();
  const done = await db.from("whatsapp_agent_messages").select("id").eq("provider_id", slot.key).limit(1);
  if (done.error) return "error";
  if (done.data?.length) return "sent_before";
  const report = await readAgentReport(slot.since, slot.until);
  report.approvals = await waitingApprovals().then(found => found.drafts + found.signups.length).catch(() => 0);
  // The messages table keeps one row per report: it needs the team chat to exist as a chat row
  const chat = await db.from("whatsapp_agent_chats").upsert({ chat_id: BRANDA_TEAM_CHAT_ID, updated_at: new Date(now).toISOString() }, { onConflict: "chat_id" });
  if (chat.error) return "error";
  const text = agentReportText(report, slot.noon, slot.until);
  const claim = await db.from("whatsapp_agent_messages").upsert({ chat_id: BRANDA_TEAM_CHAT_ID, provider_id: slot.key, role: "agent", kind: "report", body: text.slice(0, 8000) },
    { onConflict: "provider_id", ignoreDuplicates: true }).select("id");
  if (claim.error) return "error";
  if (!claim.data?.length) return "sent_before";
  const sent = await sendFromPrimary(BRANDA_TEAM_CHAT_ID, text).catch(() => null);
  // Not sent: the claim is released so the next minute tries again inside the slot
  if (!sent) { await db.from("whatsapp_agent_messages").delete().eq("provider_id", slot.key); return "not_sent"; }
  return "sent";
}

/** Self-registered accounts waiting for activation that the team has not put on hold */
async function waitingApprovals(): Promise<{ drafts: number; signups: PendingSignup[] }> {
  const [drafts, signups] = await Promise.all([pendingDraftCount(), pendingSignups()]);
  return { drafts, signups: (signups ?? []).filter(signup => !signup.hold && !signup.gaveUpAt) };
}

/** 10 in the morning, Riyadh time, the first half hour only */
export function agentMorningSlot(now = Date.now()) {
  const local = new Date(now + RIYADH_OFFSET);
  if (local.getUTCHours() !== 10 || local.getUTCMinutes() >= 30) return null;
  return { key: `agent-morning:${local.toISOString().slice(0, 10)}` };
}

/** The activation notice the team answers by quoting it: its head and «الجوال:» line are what the signup handler reads */
export function signupNotice(signup: PendingSignup) {
  return [
    `حساب ينتظر التفعيل: «${signup.name}»`,
    `الجوال: +${signup.phone}`,
    signup.activity ? `النشاط: ${signup.activity}` : "",
    signup.ownerName ? `صاحب الحساب: ${signup.ownerName}` : "",
    `اللوقو: ${signup.hasLogo ? "موجود" : "ما رفعه"} · اللوكيشن: ${signup.hasLocation ? "موجود" : "ما حدده"}`,
    "رد باقتباس هذي الرسالة: «موافق» وأفعّله، أو «تواصل معه»، أو «لا تفعّله»",
  ].filter(Boolean).join(NEWLINE);
}

/**
 * User's word of 2026-12-05: from 10 in the morning the agent hands the team what waits for it: the open questions,
 * then every account request and self-registered account still waiting, each as its own message to quote. It waits
 * for the answer: approval creates or activates the account, any other instruction (a better logo, an edit) is
 * carried out first. Nothing is sent on a morning with nothing waiting.
 */
export async function sendAgentMorningIfDue(now = Date.now()) {
  const slot = agentMorningSlot(now);
  if (!slot) return "not_due";
  const db = createAdminClient();
  const done = await db.from("whatsapp_agent_messages").select("id").eq("provider_id", slot.key).limit(1);
  if (done.error) return "error";
  if (done.data?.length) return "sent_before";
  const report = await readAgentReport(now - 24 * HOUR, now);
  const waiting = await waitingApprovals();
  if (!report.open.length && !waiting.drafts && !waiting.signups.length) return "nothing_waiting";
  const chat = await db.from("whatsapp_agent_chats").upsert({ chat_id: BRANDA_TEAM_CHAT_ID, updated_at: new Date(now).toISOString() }, { onConflict: "chat_id" });
  if (chat.error) return "error";
  const lines = [
    "☀️ صباح الخير، هذا اللي ينتظرك اليوم",
    `⏳ استفسارات مفتوحة: ${report.open.length}`,
    `✅ براندات تنتظر موافقتك: ${waiting.drafts + waiting.signups.length}`,
  ];
  if (report.open.length) {
    lines.push("", "الاستفسارات، والوكيل ساكت فيها لين ترد:");
    report.open.slice(0, 40).forEach((item, index) => lines.push(`${index + 1}. ${item.name?.trim() || "بدون اسم"} · ${phoneOf(item.chatId)} · من ${riyadh(item.since)}`));
    lines.push("رد باقتباس تنبيه العميل أو راسله بنفسك، والوكيل يكمل معه بعد ساعة من ردك");
  }
  if (waiting.drafts + waiting.signups.length) lines.push("", "أرسل لك كل براند في رسالة لحاله، رد عليه باقتباسه: «موافق» وأنشئ الحساب، أو قل لي وش تبغى، مثل: جيب لوقو العميل صح");
  const text = lines.join(NEWLINE);
  const claim = await db.from("whatsapp_agent_messages").upsert({ chat_id: BRANDA_TEAM_CHAT_ID, provider_id: slot.key, role: "agent", kind: "report", body: text.slice(0, 8000) },
    { onConflict: "provider_id", ignoreDuplicates: true }).select("id");
  if (claim.error) return "error";
  if (!claim.data?.length) return "sent_before";
  const sent = await sendFromPrimary(BRANDA_TEAM_CHAT_ID, text).catch(() => null);
  if (!sent) { await db.from("whatsapp_agent_messages").delete().eq("provider_id", slot.key); return "not_sent"; }
  await announcePendingDrafts().catch(() => 0);
  for (const signup of waiting.signups.slice(0, 15)) await sendFromPrimary(BRANDA_TEAM_CHAT_ID, signupNotice(signup)).catch(() => null);
  return "sent";
}
