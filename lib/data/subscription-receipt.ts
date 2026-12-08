import "server-only";
import { createClient } from "@/lib/supabase/server";
import { requireOwnerCafeContext } from "@/lib/data/cafes";
import { isPaymentId, lastFourOf, listPaymentsNamingRequest, requestIdFromDescription } from "@/lib/payments/moyasar";

/**
 * The payment receipt a brand owner opens after a card payment (user's word of 2026-12-08). The seller is Branda under
 * the freelance certificate, by its number and issuer only (lib/marketing/legal-content.ts). The amount and the period
 * come from the approved request and its subscription; the card's network and last four digits from Moyasar
 */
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
};

export async function getOwnerSubscriptionReceipt(requestId: string): Promise<SubscriptionReceipt | null> {
  if (!isPaymentId(requestId)) return null;
  const cafe = await requireOwnerCafeContext();
  if (cafe.role !== "owner") return null;
  const supabase = await createClient();
  const { data: request } = await supabase.from("subscription_payment_requests")
    .select("id,plan_name,amount_sar,duration_count,status,payment_method,reviewed_at,updated_at")
    .eq("id", requestId).eq("cafe_id", cafe.id).maybeSingle();
  if (!request || request.status !== "approved" || request.payment_method !== "card_moyasar") return null;
  const { data: subscription } = await supabase.from("subscriptions").select("started_at,expires_at")
    .eq("payment_request_id", requestId).eq("cafe_id", cafe.id).order("created_at", { ascending: false }).limit(1).maybeSingle();
  const payments = await listPaymentsNamingRequest(requestId).catch(() => []);
  const paid = payments.find(payment => payment.status === "paid" && requestIdFromDescription(payment.description) === requestId);
  const paidAt = (paid as { created_at?: string } | undefined)?.created_at ?? String(request.reviewed_at ?? request.updated_at);
  return {
    requestId,
    brandName: cafe.name,
    planName: String(request.plan_name),
    durationMonths: Number(request.duration_count),
    amount: paid ? paid.amount / 100 : Number(request.amount_sar),
    paidAt,
    startsAt: subscription?.started_at ? String(subscription.started_at) : null,
    endsAt: subscription?.expires_at ? String(subscription.expires_at) : null,
    cardNetwork: paid?.source?.company ?? "",
    lastFour: paid ? lastFourOf(paid) : "",
    paymentId: paid?.id ?? "",
    renewal: paid?.metadata?.kind === "renewal",
  };
}
