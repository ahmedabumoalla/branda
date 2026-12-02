import { timingSafeEqual } from "node:crypto";
import { settleCardPayment } from "@/lib/payments/card-settlement";
import { cardPaymentsEnabled, isPaymentId } from "@/lib/payments/moyasar";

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

// The gateway's own notice that a payment changed. It covers the payer who paid and closed the window before
// coming back. The notice is only a pointer: nothing in its body is believed except the payment's id, and the
// payment itself is then read from the gateway with the secret key.
export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as { type?: unknown; secret_token?: unknown; data?: { id?: unknown } } | null;
  if (!body || !sameSecret(body.secret_token)) return new Response(null, { status: 401, headers });
  if (!cardPaymentsEnabled()) return Response.json({ ok: true, ignored: "off" }, { headers });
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
