import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  MoyasarError, deleteToken, fetchPayment, fetchToken, isPaymentId, lastFourOf, listPaymentsNamingRequest,
  refundPayment, requestIdFromDescription, type MoyasarPayment,
} from "@/lib/payments/moyasar";

// One door for every card payment, whoever knocks: the page the bank sends the payer back to, the gateway's own
// notice, the owner's «تحديث حالة الدفع», and the renewal worker. Each of them only brings a payment id. The payment
// is read from the gateway here, and the database decides, once, whether it pays for the request it names.

export type CardSettlement =
  | { state: "paid"; requestId: string; subscriptionId: string | null }
  | { state: "pending"; requestId: string | null }
  | { state: "failed"; requestId: string | null; message: string }
  | { state: "refunded"; requestId: string | null; reason: string }
  | { state: "refund_needed"; requestId: string | null; reason: string }
  | { state: "unknown" };

/** The database refused for a reason that will not change: the money goes back */
const REFUSALS = new Set(["brand_unavailable", "request_missing", "request_closed", "nothing_due", "amount_mismatch", "plan_unavailable"]);
/** The request's price snapshot no longer holds. The approval rolled back whole, and the money goes back */
const BROKEN_SNAPSHOTS = ["Upgrade source changed", "Upgrade plan changed", "Invalid upgrade credit", "Renewal attempt is not open", "Plan unavailable"];

async function sendBack(payment: MoyasarPayment, requestId: string, reason: string, renewal: boolean): Promise<CardSettlement> {
  let status: "refunded" | "refund_needed" = "refunded";
  try {
    await refundPayment(payment.id);
  } catch (error) {
    // Two callers may arrive together for one payment: the second finds it already returned
    const now = await fetchPayment(payment.id).catch(() => null);
    if (now?.status !== "refunded") {
      status = "refund_needed";
      console.error("[card-settlement:refund]", payment.id, error instanceof MoyasarError ? `${error.status} ${error.type}` : "error");
    }
  }
  const { error } = await createAdminClient().rpc("record_card_payment_refund", {
    p_payment: {
      paymentId: payment.id, requestId, status, kind: renewal ? "renewal" : "checkout", amountHalalas: payment.amount,
      currency: payment.currency, brand: payment.source?.company ?? "", lastFour: lastFourOf(payment), note: reason,
    },
  });
  if (error) console.error("[card-settlement:refund-record]", payment.id, error.message);
  return { state: status, requestId, reason };
}

export async function settleCardPayment(paymentId: string, known?: MoyasarPayment): Promise<CardSettlement> {
  if (!isPaymentId(paymentId)) return { state: "unknown" };
  const payment = known?.id === paymentId ? known : await fetchPayment(paymentId);
  if (!payment) return { state: "unknown" };
  const requestId = requestIdFromDescription(payment.description);
  // Not a payment for a subscription request: nothing here is ours to act on
  if (!requestId) return { state: "unknown" };

  if (payment.status === "initiated") return { state: "pending", requestId };
  if (payment.status === "failed") return { state: "failed", requestId, message: String(payment.source?.message ?? "").slice(0, 200) };
  if (payment.status === "refunded" || Number(payment.refunded) > 0) return { state: "refunded", requestId, reason: "returned at the gateway" };
  if (payment.status !== "paid") return { state: "pending", requestId };

  // The worker sets this itself when it charges a saved card. A browser can type it too, and then the approval
  // finds no open renewal with this id and the money goes back.
  const renewal = payment.metadata?.kind === "renewal";
  const body: Record<string, unknown> = {
    provider: "moyasar", paymentId: payment.id, kind: renewal ? "renewal" : "checkout",
    amountHalalas: String(payment.amount), currency: payment.currency,
    brand: payment.source?.company ?? "", lastFour: lastFourOf(payment),
  };
  if (renewal) body.attemptId = payment.id;
  else if (payment.source?.type === "creditcard" && payment.source.token) {
    // The payer left automatic renewal ticked. Keep the card only when the gateway says it can be charged later
    const token = await fetchToken(payment.source.token).catch(() => null);
    if (token?.status === "active") {
      body.token = token.id;
      body.expMonth = String(Number(token.month ?? ""));
      body.expYear = String(token.year ?? "");
      if (token.last_four) body.lastFour = token.last_four;
    }
  }

  const admin = createAdminClient();
  const { data, error } = await admin.rpc("approve_card_paid_subscription_request", { p_request_id: requestId, p_payment: body });
  if (error) {
    if (BROKEN_SNAPSHOTS.some(message => error.message.includes(message))) return sendBack(payment, requestId, error.message.slice(0, 120), renewal);
    // Anything else may pass on its own (a busy row, a dropped connection). The payment stays paid at the gateway
    // and the next caller settles it.
    console.error("[card-settlement:approve]", payment.id, error.message);
    return { state: "pending", requestId };
  }
  const result = (data ?? {}) as { approved?: boolean; reason?: string; subscriptionId?: string | null; replacedToken?: string | null };
  if (result.approved === true) {
    if (result.replacedToken) await deleteToken(result.replacedToken).catch(() => undefined);
    return { state: "paid", requestId, subscriptionId: result.subscriptionId ?? null };
  }
  if (result.reason === "payment_refunded") return { state: "refunded", requestId, reason: "returned earlier" };
  if (result.reason && REFUSALS.has(result.reason)) return sendBack(payment, requestId, result.reason, renewal);
  return { state: "unknown" };
}

/**
 * The payer may close the window between the bank's page and ours. This looks at the gateway for payments that
 * named the request and settles each one. Used by the owner's refresh, never trusted beyond being a list of ids.
 */
export async function settlePaymentsNamingRequest(requestId: string): Promise<CardSettlement | null> {
  const payments = await listPaymentsNamingRequest(requestId);
  let last: CardSettlement | null = null;
  for (const payment of payments.slice(0, 10)) {
    if (requestIdFromDescription(payment.description) !== requestId) continue;
    if (payment.status !== "paid") { last ??= payment.status === "initiated" ? { state: "pending", requestId } : null; continue; }
    const settled = await settleCardPayment(payment.id, payment);
    if (settled.state === "paid") return settled;
    last = settled;
  }
  return last;
}
