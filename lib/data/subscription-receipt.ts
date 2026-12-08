import "server-only";
import { createClient } from "@/lib/supabase/server";
import { requireOwnerCafeContext } from "@/lib/data/cafes";
import { checkoutGroupFromDescription, isPaymentId, lastFourOf, listPaymentsNamingCheckout, listPaymentsNamingRequest, requestIdFromDescription } from "@/lib/payments/moyasar";

/**
 * The payment receipt a brand owner opens after a card payment (user's word of 2026-12-08). The seller is Branda under
 * the freelance certificate, by its number and issuer only (lib/marketing/legal-content.ts). The amount and the period
 * come from the approved request and its subscription; the card's network and last four digits from Moyasar. Several
 * plans paid together in one payment share one receipt that lists every plan, whichever of them it is opened from
 */
export type SubscriptionReceiptItem = { requestId: string; planName: string; durationMonths: number; amount: number; startsAt: string | null; endsAt: string | null };

export type SubscriptionReceipt = {
  requestId: string;
  brandName: string;
  planName: string;
  durationMonths: number;
  amount: number;
  paidAt: string;
  startsAt: string | null;
  endsAt: string | null;
  cardNetwork: string;
  lastFour: string;
  paymentId: string;
  renewal: boolean;
  /** Every plan the payment paid for: one for a single plan */
  items: SubscriptionReceiptItem[];
  /** A subscription the team approved after a bank transfer: no card behind it */
  bankTransfer: boolean;
};

export async function getOwnerSubscriptionReceipt(requestId: string): Promise<SubscriptionReceipt | null> {
  if (!isPaymentId(requestId)) return null;
  const cafe = await requireOwnerCafeContext();
  if (cafe.role !== "owner" && cafe.role !== "platform_admin") return null;
  const supabase = await createClient();
  const columns = "id,plan_name,amount_sar,duration_count,status,payment_method,reviewed_at,updated_at,checkout_group";
  const { data: request } = await supabase.from("subscription_payment_requests").select(columns)
    .eq("id", requestId).eq("cafe_id", cafe.id).maybeSingle();
  if (!request || request.status !== "approved" || Number(request.amount_sar) <= 0) return null;
  // Every paid subscription has its receipt and invoice: by card, or by a bank transfer the team approved
  const bankTransfer = request.payment_method !== "card_moyasar";
  if (bankTransfer && request.payment_method !== "bank_transfer") return null;
  const group = request.checkout_group && isPaymentId(String(request.checkout_group)) ? String(request.checkout_group) : null;
  const { data: groupRows } = group
    ? await supabase.from("subscription_payment_requests").select(columns).eq("checkout_group", group).eq("cafe_id", cafe.id).order("created_at").order("id")
    : { data: null };
  const rows = (groupRows ?? [request]).filter(row => row.status === "approved");
  const lead = String(rows[0]?.id ?? requestId);
  const { data: subscriptions } = await supabase.from("subscriptions").select("payment_request_id,started_at,expires_at,created_at")
    .in("payment_request_id", rows.map(row => String(row.id))).eq("cafe_id", cafe.id).order("created_at", { ascending: false });
  const items = rows.map(row => {
    const subscription = (subscriptions ?? []).find(item => String(item.payment_request_id) === String(row.id));
    return {
      requestId: String(row.id), planName: String(row.plan_name), durationMonths: Number(row.duration_count), amount: Number(row.amount_sar),
      startsAt: subscription?.started_at ? String(subscription.started_at) : null, endsAt: subscription?.expires_at ? String(subscription.expires_at) : null,
    };
  });
  const payments = bankTransfer ? [] : await (group ? listPaymentsNamingCheckout(group) : listPaymentsNamingRequest(requestId)).catch(() => []);
  const paid = payments.find(payment => payment.status === "paid" && (group ? checkoutGroupFromDescription(payment.description) === group : requestIdFromDescription(payment.description) === requestId));
  const paidAt = (paid as { created_at?: string } | undefined)?.created_at ?? String(request.reviewed_at ?? request.updated_at);
  const subscription = items.find(item => item.requestId === requestId) ?? items[0];
  return {
    requestId: lead,
    brandName: cafe.name,
    planName: String(request.plan_name),
    durationMonths: Number(request.duration_count),
    amount: paid ? paid.amount / 100 : items.reduce((sum, item) => sum + Math.round(item.amount * 100), 0) / 100,
    paidAt,
    startsAt: subscription?.startsAt ?? null,
    endsAt: subscription?.endsAt ?? null,
    cardNetwork: paid?.source?.company ?? "",
    lastFour: paid ? lastFourOf(paid) : "",
    paymentId: paid?.id ?? "",
    renewal: paid?.metadata?.kind === "renewal",
    items,
    bankTransfer,
  };
}

/** One card operation in the owner's log: paid, refused by the bank, or returned */
export type SubscriptionPaymentLogEntry = {
  id: string; status: "paid" | "failed" | "refunded" | "refund_needed"; kind: "checkout" | "renewal"; amount: number;
  brand: string; lastFour: string; note: string | null; at: string; requestId: string | null; plans: string[];
};

/** The brand's card operations, newest first (supabase/migrations/20261208150000). Empty when the log cannot be read */
export async function getOwnerSubscriptionPaymentLog(): Promise<SubscriptionPaymentLogEntry[]> {
  const cafe = await requireOwnerCafeContext();
  if (cafe.role !== "owner" && cafe.role !== "platform_admin") return [];
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("owner_subscription_payment_log", { p_cafe_id: cafe.id });
  if (error || !Array.isArray(data)) return [];
  return (data as Record<string, unknown>[]).map(row => ({
    id: String(row.id), status: String(row.status) as SubscriptionPaymentLogEntry["status"], kind: row.kind === "renewal" ? "renewal" : "checkout",
    amount: Number(row.amount), brand: String(row.brand ?? ""), lastFour: String(row.lastFour ?? ""), note: row.note ? String(row.note) : null,
    at: String(row.at), requestId: row.requestId ? String(row.requestId) : null, plans: Array.isArray(row.plans) ? row.plans.map(String) : [],
  }));
}
