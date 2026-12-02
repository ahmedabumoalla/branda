import { timingSafeEqual } from "node:crypto";
import { runCardRenewals } from "@/lib/payments/card-renewals";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

// The scheduler's knock for automatic renewals. Only the platform's own scheduler holds the secret.
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  const expected = Buffer.from(secret ? `Bearer ${secret}` : ""), supplied = Buffer.from(request.headers.get("authorization") ?? "");
  const headers = { "cache-control": "no-store" };
  if (!secret || secret.length < 32 || supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) return new Response(null, { status: 401, headers });
  try { return Response.json(await runCardRenewals(), { headers }); }
  catch { return Response.json({ error: "card_renewals_unavailable" }, { status: 503, headers }); }
}
