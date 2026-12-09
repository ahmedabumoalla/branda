import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { requireOwnerCafeContext } from "@/lib/data/cafes";
import { settlePaymentsNamingRequest } from "@/lib/payments/card-settlement";
import { cardPaymentsOpenFor, deleteToken, isPaymentId, moyasarMode, moyasarPublishableKey } from "@/lib/payments/moyasar";
import type { SubscriptionCardState } from "@/lib/platform/subscription-card";
import { maySubscribeAndPay } from "@/lib/platform/maintenance-payers";

// The owner's side of card payment. The saved card lives in a private schema that no browser session can read:
// everything goes through the service role here, after the caller has been confirmed as the brand's owner.

async function ownerWithCardPayment() {
  const cafe = await requireOwnerCafeContext();
  if (!maySubscribeAndPay(cafe.id, cafe.role) || !cardPaymentsOpenFor(cafe.id)) return null;
  return cafe;
}

async function actorId() {
  const supabase = await createClient();
  const { data } = await supabase.auth.getUser();
  return data.user?.id ?? null;
}

/** Null when card payment is not offered to this account: the page then shows the bank transfer alone, as before */
export async function getOwnerSubscriptionCard(): Promise<SubscriptionCardState | null> {
  const cafe = await ownerWithCardPayment().catch(() => null);
  if (!cafe) return null;
  const { data, error } = await createAdminClient().rpc("subscription_card_state", { p_cafe_id: cafe.id });
  if (error) { console.error("[subscription-card:state]", error.message); return null; }
  const state = (data ?? {}) as { card?: SubscriptionCardState["card"]; renewals?: SubscriptionCardState["renewals"] };
  return {
    cafeId: cafe.id, publishableKey: moyasarPublishableKey(), testMode: moyasarMode() === "test",
    card: state.card ?? null,
    renewals: (state.renewals ?? []).map(item => ({ ...item, amount: Number(item.amount) })),
  };
}

export async function setOwnerCardAutoRenew(enabled: boolean): Promise<SubscriptionCardState | null> {
  const cafe = await ownerWithCardPayment();
  if (!cafe) throw new Error("إدارة البطاقة متاحة من حساب المالك");
  const { data, error } = await createAdminClient().rpc("subscription_card_set_auto_renew", { p_cafe_id: cafe.id, p_enabled: enabled === true, p_actor: await actorId() });
  if (error || data !== true) throw new Error("تعذر تحديث التجديد التلقائي حاول مجددًا");
  return getOwnerSubscriptionCard();
}

export async function removeOwnerSavedCard(): Promise<SubscriptionCardState | null> {
  const cafe = await ownerWithCardPayment();
  if (!cafe) throw new Error("إدارة البطاقة متاحة من حساب المالك");
  const { data, error } = await createAdminClient().rpc("subscription_card_forget", { p_cafe_id: cafe.id, p_actor: await actorId() });
  if (error) throw new Error("تعذر حذف البطاقة حاول مجددًا");
  // Gone from Branda already. Deleting it at the gateway as well is the tidy end; a failure there charges nobody
  if (typeof data === "string" && data) await deleteToken(data).catch(() => console.error("[subscription-card:forget] token not deleted at the gateway"));
  return getOwnerSubscriptionCard();
}

/** The owner asks whether a card payment for this request went through, for when the way back from the bank was lost */
export async function settleOwnerCardRequest(requestId: string) {
  // Settling only reads the bank: maintenance runs it too, so a paid request is never cancelled from there
  const context = await requireOwnerCafeContext();
  const cafe = (context.role === "owner" || context.role === "platform_admin") && cardPaymentsOpenFor(context.id) ? context : null;
  if (!cafe || !isPaymentId(requestId)) return null;
  const supabase = await createClient();
  const { data: row } = await supabase.from("subscription_payment_requests").select("id,checkout_group").eq("id", requestId).eq("cafe_id", cafe.id).maybeSingle();
  if (!row) return null;
  // One of several plans paid together: the payment is looked for under the whole checkout
  const group = row.checkout_group && isPaymentId(String(row.checkout_group)) ? String(row.checkout_group) : null;
  return (await settlePaymentsNamingRequest(requestId, group))?.state ?? null;
}
