import "server-only";
import { createClient } from "@/lib/supabase/server";
import { requireOwnerCafeContext } from "@/lib/data/cafes";

export type CancellationReceipt = { requestedAt: string; amount: number; withinRefundWindow: boolean; renewalStopped: boolean; existing: boolean; brandName: string };
export type CancellationState = {
  open: { id: string; requestedAt: string; amount: number; withinRefundWindow: boolean } | null;
  last: { status: "approved" | "rejected"; at: string; note: string | null; refundStatus: string | null; amount: number } | null;
  /** A payment of the last 7 days that has not been answered yet: the owner can ask from the page */
  eligible: boolean;
  amount: number;
  windowEndsAt: string | null;
};

const REFUSALS: Record<string, string> = {
  refund_window_closed: "مضت 7 أيام على آخر دفعة لطلب الإلغاء تواصل مع فريق برندة عبر واتساب",
  cancellation_rejected: "راجع فريق برندة طلبك السابق لأي استفسار تواصل معنا عبر واتساب",
  nothing_to_refund: "لا توجد دفعة مسجلة لهذا الحساب",
};

/**
 * The owner asks to cancel and get the money back (user's word of 2026-12-08). Only within 7 days of a payment. The
 * request waits in the administrator's «طلبات الإلغاء والاسترجاع», and automatic renewal stops at once. A platform
 * administrator in the brand's maintenance workspace may raise it after the 7 days for an owner who asked on WhatsApp
 */
export async function requestOwnerSubscriptionCancellation(): Promise<CancellationReceipt> {
  const cafe = await requireOwnerCafeContext();
  if (cafe.staff || (cafe.role !== "owner" && cafe.role !== "platform_admin")) throw new Error("طلب الإلغاء متاح من حساب المالك");
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("owner_request_subscription_cancellation", { p_cafe_id: cafe.id });
  if (error || !data) {
    const known = Object.keys(REFUSALS).find(code => error?.message?.includes(code));
    throw new Error(known ? REFUSALS[known] : "تعذر تسجيل طلب الإلغاء حاول مجددًا");
  }
  const row = data as { requestedAt: string; amount: number; withinRefundWindow: boolean; renewalStopped: boolean; existing: boolean };
  return { requestedAt: row.requestedAt, amount: Number(row.amount) || 0, withinRefundWindow: row.withinRefundWindow === true,
    renewalStopped: row.renewalStopped === true, existing: row.existing === true, brandName: cafe.name };
}

export async function getOwnerCancellationState(): Promise<CancellationState | null> {
  const cafe = await requireOwnerCafeContext();
  if (cafe.staff || (cafe.role !== "owner" && cafe.role !== "platform_admin")) return null;
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("owner_subscription_cancellation_state", { p_cafe_id: cafe.id });
  if (error || !data) return null;
  const row = data as Record<string, unknown>;
  const open = row.open as Record<string, unknown> | null;
  const last = row.last as Record<string, unknown> | null;
  return {
    open: open ? { id: String(open.id), requestedAt: String(open.requestedAt), amount: Number(open.amount) || 0, withinRefundWindow: open.withinRefundWindow === true } : null,
    last: last && (last.status === "approved" || last.status === "rejected") ? {
      status: last.status, at: String(last.at), note: last.note ? String(last.note) : null,
      refundStatus: last.refundStatus ? String(last.refundStatus) : null, amount: Number(last.amount) || 0,
    } : null,
    eligible: row.eligible === true,
    amount: Number(row.amount) || 0,
    windowEndsAt: row.windowEndsAt ? String(row.windowEndsAt) : null,
  };
}
