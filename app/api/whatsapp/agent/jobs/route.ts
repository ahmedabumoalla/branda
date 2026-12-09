import { timingSafeEqual } from "node:crypto";
import { dispatchManualOwnerWelcome } from "@/lib/data/admin-brand-onboarding";
import { answerWaitingChats, remindOpenHandoffs, revisitOpenHandoffs } from "@/lib/whatsapp/agent/run";
import { processApprovedDrafts, retryRefusedWelcomes } from "@/lib/whatsapp/agent/drafts";
import { runOutreach } from "@/lib/whatsapp/agent/outreach";
import { EXPLAIN_ONLY } from "@/lib/whatsapp/agent/explain-only-text";
import { runRenewalReminders } from "@/lib/whatsapp/agent/renewal-reminders";
import { runSignupContact } from "@/lib/whatsapp/agent/signups";
import { sendAppointmentReminders } from "@/lib/whatsapp/agent/appointment-reminders";
import { sendAgentMorningIfDue, sendAgentReportIfDue } from "@/lib/whatsapp/agent/report";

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
  const manualHandoff = step(dispatchManualOwnerWelcome);
  // First, so a slow answer never makes a reminder late
  const reminders = await step(() => sendAppointmentReminders());
  // The team's report at noon and at midnight, Riyadh time (user's word of 2026-12-05)
  const report = await step(() => sendAgentReportIfDue());
  // At 10 in the morning: open questions and every request still waiting for approval (user's word of 2026-12-05)
  const morning = await step(() => sendAgentMorningIfDue());
  // An owner who just registered is still on the phone: one first message or one reminder a run, before the backstop for answers.
  const signups = await step(() => runSignupContact());
  const answers = await step(() => answerWaitingChats());
  const drafts = await step(() => processApprovedDrafts());
  // A login message the provider refused at account creation, sent again once an owner handoff sender is ready
  const welcomes = await step(() => retryRefusedWelcomes());
  // User's word of 2026-12-09: the agent only answers with explanations, it starts no follow-up
  const outreach = EXPLAIN_ONLY ? "explain_only" as const : await step(() => runOutreach());
  // Renewal reminders 72, 48, 24 and 12 hours before the end, and the card's renewal results (user's word of 2026-12-08)
  const renewals = await step(() => runRenewalReminders());
  // Hand-offs the team has not answered, sent to it again (user's word of 2026-12-07)
  // Open hand-offs from before the agent's new tools, read again one at a time (user's word of 2026-12-08)
  const revisit = await step(() => revisitOpenHandoffs());
  const handoffs = await step(() => remindOpenHandoffs());
  return Response.json({ answers, drafts, welcomes, manualHandoff: await manualHandoff, signups, outreach, renewals, reminders, report, morning, revisit, handoffs }, { headers });
}
