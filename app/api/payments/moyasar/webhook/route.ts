import { timingSafeEqual } from "node:crypto";
import { settleCardPayment } from "@/lib/payments/card-settlement";
import { isPaymentId, moyasarMode } from "@/lib/payments/moyasar";
import { createAdminClient } from "@/lib/supabase/admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const headers = { "cache-control": "no-store" };

function sameSecret(supplied: unknown) {
  const expected = process.env.MOYASAR_WEBHOOK_SECRET?.trim() ?? "";
  if (expected.length < 24 || typeof supplied !== "string") return false;
  const a = Buffer.from(supplied), b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

// Moyasar verifies a new webhook by sending a six digit code to its address, which the account holder then types
// into the dashboard. The code is kept in a private file for the team to read, with whether the shared secret
// matched, so a wrong secret in the deployment settings shows up before the first real payment. Nothing else is done
async function keepVerificationCode(body: { secret_token?: unknown; data?: { verification_code?: unknown } }) {
  const code = String(body.data?.verification_code ?? "").trim();
  if (!/^\d{6}$/.test(code)) return;
  const note = JSON.stringify({ code, secretMatches: sameSecret(body.secret_token), at: new Date().toISOString() });
  const { error } = await createAdminClient().storage.from("subscription-receipts")
    .upload("_moyasar/webhook-verification.json", new Blob([note], { type: "application/json" }), { upsert: true, contentType: "application/json" });
  if (error) console.error("[moyasar:webhook] verification", error.message);
}

// The gateway's own notice that a payment changed. It covers the payer who paid and closed the window before
// coming back. The notice is only a pointer: nothing in its body is believed except the payment's id, and the
// payment itself is then read from the gateway with the secret key.
export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as { type?: unknown; secret_token?: unknown; data?: { id?: unknown; verification_code?: unknown } } | null;
  if (body?.type === "webhook_verification") {
    await keepVerificationCode(body);
    return Response.json({ ok: true }, { headers });
  }
  if (!body || !sameSecret(body.secret_token)) return new Response(null, { status: 401, headers });
  // The switch closes new payments only: a payment made while it was on is still settled or refunded. Without keys
  // nothing can be read, so the gateway is asked to send the notice again later
  if (moyasarMode() === null) return Response.json({ ok: false, state: "keys" }, { status: 503, headers });
  const paymentId = typeof body.data?.id === "string" ? body.data.id.toLowerCase() : "";
  if (body.type !== "payment_paid" || !isPaymentId(paymentId)) return Response.json({ ok: true, ignored: "event" }, { headers });
  try {
    const settled = await settleCardPayment(paymentId);
    // Not settled yet for a passing reason: answer with an error so the gateway sends the notice again
    if (settled.state === "pending") return Response.json({ ok: false, state: "pending" }, { status: 503, headers });
    return Response.json({ ok: true, state: settled.state }, { headers });
  } catch (error) {
    console.error("[moyasar:webhook]", error instanceof Error ? error.message : "error");
    return Response.json({ ok: false }, { status: 503, headers });
  }
}
