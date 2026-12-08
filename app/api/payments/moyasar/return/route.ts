import { NextResponse } from "next/server";
import { settleCardPayment } from "@/lib/payments/card-settlement";
import { isPaymentId, moyasarMode } from "@/lib/payments/moyasar";
import { cardFailureCode } from "@/lib/platform/subscription-card";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

// Where the bank's confirmation page sends the payer back. The address carries a payment id and words like
// "status=paid": only the id is used, to read the payment from the gateway. Anyone may open this address with any
// id; all they get is the same check, and a payment that is not paid for its request changes nothing.
export async function GET(request: Request) {
  const url = new URL(request.url);
  const to = (state: string) => NextResponse.redirect(new URL(`/dashboard/subscription?card=${state}`, url), { status: 303, headers: { "cache-control": "no-store" } });
  // The switch closes new payments only. A payment already made while it was on is still settled or refunded
  if (moyasarMode() === null) return to("off");
  const paymentId = url.searchParams.get("id")?.toLowerCase() ?? "";
  if (!isPaymentId(paymentId)) return to("unknown");
  try {
    const settled = await settleCardPayment(paymentId);
    // The page opens a window with the result: a refused payment carries the bank's reason as a fixed code, a paid one
    // the request its receipt is filed under
    if (settled.state === "failed") return to(`failed&reason=${cardFailureCode(settled.message)}`);
    if (settled.state === "paid" && isPaymentId(settled.requestId)) return to(`paid&request=${settled.requestId}`);
    return to(settled.state === "refund_needed" ? "refund" : settled.state);
  } catch (error) {
    console.error("[moyasar:return]", error instanceof Error ? error.message : "error");
    return to("pending");
  }
}
