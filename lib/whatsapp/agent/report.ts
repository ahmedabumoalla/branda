import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { BRANDA_TEAM_CHAT_ID } from "@/lib/whatsapp/green-api";
import { sendFromPrimary } from "@/lib/whatsapp/agent/primary";

const HOUR = 3_600_000;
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

export type AgentReport = { wrote: number; open: { chatId: string; name: string | null; since: string }[]; brands: string[] };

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
