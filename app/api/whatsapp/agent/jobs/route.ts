import { timingSafeEqual } from "node:crypto";
import { answerWaitingChats } from "@/lib/whatsapp/agent/run";
import { expireDrafts, processApprovedDrafts } from "@/lib/whatsapp/agent/drafts";
import { runOutreach } from "@/lib/whatsapp/agent/outreach";
import { runSignupContact } from "@/lib/whatsapp/agent/signups";
import { sendAppointmentReminders } from "@/lib/whatsapp/agent/appointment-reminders";
import { sendAgentReportIfDue } from "@/lib/whatsapp/agent/report";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** Every minute: the team's twice-daily report, unfinished answers, accounts an administrator approved, owners who registered on the site and wait for activation, at most one gentle follow-up, and the team's appointment reminders. */
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  const expected = Buffer.from(secret ? `Bearer ${secret}` : "");
  const supplied = Buffer.from(request.headers.get("authorization") ?? "");
  const headers = { "cache-control": "no-store" };
  if (!secret || secret.length < 32 || supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) return new Response(null, { status: 401, headers });
  const step = async <T,>(work: () => Promise<T>) => { try { return await work(); } catch { return "error" as const; } };
  // First, so a slow answer never makes a reminder late
  const reminders = await step(() => sendAppointmentReminders());
  // The team's report at noon and at midnight, Riyadh time (user's word of 2026-12-05)
  const report = await step(() => sendAgentReportIfDue());
  // An owner who just registered is still on the phone: one first message or one reminder a run, before the backstop for answers.
  const signups = await step(() => runSignupContact());
  const answers = await step(() => answerWaitingChats());
  await step(() => expireDrafts());
  const drafts = await step(() => processApprovedDrafts());
  const outreach = await step(() => runOutreach());
  return Response.json({ answers, drafts, signups, outreach, reminders, report }, { headers });
}
