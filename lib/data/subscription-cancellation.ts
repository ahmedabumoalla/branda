import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { requireOwnerCafeContext } from "@/lib/data/cafes";

export type CancellationReceipt = { requestedAt: string; lastPaidAt: string | null; withinRefundWindow: boolean; renewalStopped: boolean; brandName: string };

/**
 * The owner asks to cancel the Branda subscription (user's word of 2026-12-08). The request is recorded with its time
 * through the owner's own session, and automatic renewal stops. The refund itself is the team's, on WhatsApp: the
 * amount comes back when the request is made within 7 days of the payment date (lib/marketing/legal-content.ts)
 */
export async function requestOwnerSubscriptionCancellation(): Promise<CancellationReceipt> {
  const cafe = await requireOwnerCafeContext();
  // The owner, or a platform administrator inside the brand's maintenance workspace for an owner who asked on WhatsApp
  if (cafe.staff || (cafe.role !== "owner" && cafe.role !== "platform_admin")) throw new Error("طلب الإلغاء متاح من حساب المالك");
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("owner_request_subscription_cancellation", { p_cafe_id: cafe.id });
  if (error || !data) throw new Error("تعذر تسجيل طلب الإلغاء حاول مجددًا");
  const row = data as { requestedAt: string; lastPaidAt: string | null; withinRefundWindow: boolean };
  // A saved card stops renewing. A brand without one has nothing to stop
  const { data: user } = await supabase.auth.getUser();
  const renewal = await createAdminClient().rpc("subscription_card_set_auto_renew", { p_cafe_id: cafe.id, p_enabled: false, p_actor: user.user?.id ?? null });
  return { ...row, withinRefundWindow: row.withinRefundWindow === true, renewalStopped: !renewal.error && renewal.data === true, brandName: cafe.name };
}
