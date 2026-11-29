import { timingSafeEqual } from "node:crypto";
import { answerWaitingChats } from "@/lib/whatsapp/agent/run";
import { expireDrafts, processApprovedDrafts } from "@/lib/whatsapp/agent/drafts";
import { runOutreach } from "@/lib/whatsapp/agent/outreach";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** Every minute: unfinished answers, accounts an administrator approved, then at most one gentle follow-up. */
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  const expected = Buffer.from(secret ? `Bearer ${secret}` : "");
  const supplied = Buffer.from(request.headers.get("authorization") ?? "");
  const headers = { "cache-control": "no-store" };
  if (!secret || secret.length < 32 || supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) return new Response(null, { status: 401, headers });
  const step = async <T,>(work: () => Promise<T>) => { try { return await work(); } catch { return "error" as const; } };
  const answers = await step(() => answerWaitingChats());
  await step(() => expireDrafts());
  const drafts = await step(() => processApprovedDrafts());
  const outreach = await step(() => runOutreach());
  return Response.json({ answers, drafts, outreach }, { headers });
}
