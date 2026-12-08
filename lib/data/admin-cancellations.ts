import "server-only";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { requirePlatformAdmin } from "@/lib/data/cafes";
import { MoyasarError, fetchPayment, moyasarMode, refundPayment } from "@/lib/payments/moyasar";

export type CancellationFilter = "open" | "approved" | "rejected" | "all";
export type CancellationItem = {
  requestId: string; planName: string; durationCount: number; durationUnit: string; amount: number; method: "card_moyasar" | "bank_transfer";
  paidAt: string; paymentId: string | null; cardBrand: string; lastFour: string;
};
export type AdminCancellation = {
  id: string; cafeId: string; cafeName: string; cafeSlug: string; ownerName: string; ownerPhone: string; ownerEmail: string;
  requestedAt: string; onBehalf: boolean; withinWindow: boolean; items: CancellationItem[]; amount: number;
  status: "pending" | "processing" | "approved" | "rejected"; refundStatus: string | null; adminNote: string | null; reviewedAt: string | null;
  result: { cancelledSubscriptions?: number; restoredSubscriptions?: number; deadline?: string; autoRenewRestored?: boolean } | null;
  paymentStates: Record<string, string>;
};
export type AdminCancellationPage = { filter: CancellationFilter; openCount: number; requests: AdminCancellation[] };

const CLOSED = "حُسم هذا الطلب من قبل حدّث القائمة";

function mapItem(raw: Record<string, unknown>): CancellationItem {
  return {
    requestId: String(raw.requestId ?? ""), planName: String(raw.planName ?? ""), durationCount: Number(raw.durationCount) || 1,
    durationUnit: String(raw.durationUnit ?? "month"), amount: Number(raw.amount) || 0,
    method: raw.method === "bank_transfer" ? "bank_transfer" : "card_moyasar", paidAt: String(raw.paidAt ?? ""),
    paymentId: raw.paymentId ? String(raw.paymentId) : null, cardBrand: String(raw.cardBrand ?? ""), lastFour: String(raw.lastFour ?? ""),
  };
}

export async function getAdminCancellations(input?: unknown): Promise<AdminCancellationPage> {
  await requirePlatformAdmin();
  const { filter } = z.object({ filter: z.enum(["open", "approved", "rejected", "all"]).default("open") }).parse(input ?? {});
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("admin_subscription_cancellations", { p_filter: filter });
  if (error) throw error;
  const page = (data ?? {}) as { openCount?: number; requests?: Record<string, unknown>[] };
  return {
    filter, openCount: Number(page.openCount) || 0,
    requests: (page.requests ?? []).map(row => ({
      id: String(row.id), cafeId: String(row.cafeId), cafeName: String(row.cafeName ?? ""), cafeSlug: String(row.cafeSlug ?? ""),
      ownerName: String(row.ownerName ?? ""), ownerPhone: String(row.ownerPhone ?? ""), ownerEmail: String(row.ownerEmail ?? ""),
      requestedAt: String(row.requestedAt), onBehalf: row.onBehalf === true, withinWindow: row.withinWindow === true,
      items: Array.isArray(row.items) ? (row.items as Record<string, unknown>[]).map(mapItem) : [], amount: Number(row.amount) || 0,
      status: (["pending", "processing", "approved", "rejected"].includes(String(row.status)) ? row.status : "pending") as AdminCancellation["status"],
      refundStatus: row.refundStatus ? String(row.refundStatus) : null, adminNote: row.adminNote ? String(row.adminNote) : null,
      reviewedAt: row.reviewedAt ? String(row.reviewedAt) : null, result: (row.result ?? null) as AdminCancellation["result"],
      paymentStates: (row.paymentStates ?? {}) as Record<string, string>,
    })),
  };
}

export type CancellationDecision =
  | { done: true; refundStatus: string; cancelledSubscriptions: number; deadline: string }
  | { done: false; waiting: number };

/**
 * Approval: the request is held, every card payment it covers goes back to the same card at Moyasar, then the
 * database cancels what they paid for. A refund the gateway refuses leaves the request open and the subscription as
 * it is, and pressing approve again repeats only what is left (a payment already returned is read back as returned)
 */
export async function approveCancellation(id: string): Promise<CancellationDecision> {
  await requirePlatformAdmin();
  const supabase = await createClient();
  const { data: begun, error } = await supabase.rpc("admin_begin_cancellation_refund", { p_id: id });
  if (error) throw new Error(error.message.includes("cancellation_closed") ? CLOSED : "تعذر بدء الاسترجاع حدّث القائمة وحاول مجددًا");
  const payments = ((begun as { payments?: { paymentId: string; status: string }[] })?.payments ?? []);
  if (payments.some(payment => payment.status !== "refunded") && !moyasarMode()) throw new Error("مفاتيح ميسر غير متاحة على الخادم فلا يمكن الاسترجاع الآن");

  const results: { paymentId: string; status: "refunded" | "refund_needed" }[] = [];
  for (const payment of payments) {
    if (payment.status === "refunded") continue;
    let status: "refunded" | "refund_needed" = "refunded";
    try {
      await refundPayment(payment.paymentId);
    } catch (refusal) {
      // A second press, or the gateway's own page, may have returned it already
      const now = await fetchPayment(payment.paymentId).catch(() => null);
      if (now?.status !== "refunded") {
        status = "refund_needed";
        console.error("[admin-cancellation:refund]", payment.paymentId, refusal instanceof MoyasarError ? `${refusal.status} ${refusal.type}` : "error");
      }
    }
    results.push({ paymentId: payment.paymentId, status });
  }

  const { data, error: finishError } = await supabase.rpc("admin_finish_cancellation_refund", { p_id: id, p_results: results });
  if (finishError) {
    console.error("[admin-cancellation:finish]", id, finishError.message);
    throw new Error(results.some(result => result.status === "refunded")
      ? "استُرجع المبلغ من ميسر لكن تعذر إكمال الإلغاء اضغط الموافقة مجددًا لإكماله"
      : "تعذر إكمال الطلب حدّث القائمة وحاول مجددًا");
  }
  const row = data as Record<string, unknown>;
  return row.done === true
    ? { done: true, refundStatus: String(row.refundStatus ?? ""), cancelledSubscriptions: Number(row.cancelledSubscriptions) || 0, deadline: String(row.deadline ?? "unchanged") }
    : { done: false, waiting: Number(row.waiting) || 0 };
}

export async function rejectCancellation(id: string, note: string) {
  await requirePlatformAdmin();
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("admin_reject_subscription_cancellation", { p_id: id, p_note: note.trim().slice(0, 1000) });
  if (error) {
    if (error.message.includes("refund_started")) throw new Error("بدأ استرجاع جزء من المبلغ فلا يمكن الرفض الآن أكمل الموافقة");
    throw new Error(error.message.includes("cancellation_closed") ? CLOSED : "تعذر رفض الطلب حاول مجددًا");
  }
  return { autoRenewRestored: (data as { autoRenewRestored?: boolean })?.autoRenewRestored === true };
}
