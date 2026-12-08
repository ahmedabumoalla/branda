import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { settleCardPayment } from "@/lib/payments/card-settlement";
import { MoyasarError, cardPaymentsEnabled, chargeToken, checkoutDescription, fetchPayment, moyasarMode, requestDescription, type MoyasarPayment } from "@/lib/payments/moyasar";

// Automatic renewal from the saved card. The database decides what is due and hands out tries; this worker only
// carries each try to the gateway and back. A try's id is the payment's id at the gateway, so a try that was cut
// off is read back, not charged again.

/** Several plans of one brand due together come as one job: one charge for their total, under their checkout group
 * (the owner's word of 2026-12-08, supabase/migrations/20261208140000) */
type RenewalJob = { attemptId: string; requestId: string; checkoutGroup?: string | null; cafeId: string; amountHalalas: number; resumed: boolean; token: string | null };

function siteUrl() {
  return (process.env.NEXT_PUBLIC_APP_URL?.trim() || process.env.APP_URL?.trim() || "https://barndaksa.com").replace(/\/+$/, "");
}

export async function runCardRenewals() {
  const result = { enabled: cardPaymentsEnabled(), claimed: 0, paid: 0, failed: 0, waiting: 0, refundsRetried: 0 };
  const admin = createAdminClient();
  // A refund the gateway refused once is tried again here until it goes through, even with the switch off
  if (moyasarMode() !== null) {
    const { data: due } = await admin.rpc("card_refunds_due", { p_limit: 5 });
    for (const paymentId of (Array.isArray(due) ? due : []) as string[]) {
      await settleCardPayment(paymentId).catch(error => console.error("[card-renewals:refund]", paymentId, error instanceof Error ? error.message : "error"));
      result.refundsRetried++;
    }
  }
  if (!result.enabled) return result;
  const { data, error } = await admin.rpc("claim_card_subscription_renewals", { p_limit: 5 });
  if (error) throw new Error("CARD_RENEWAL_CLAIM_FAILED");
  const jobs = (Array.isArray(data) ? data : []) as RenewalJob[];
  result.claimed = jobs.length;

  const fail = async (job: RenewalJob, message: string, retry: boolean) => {
    const failed = await admin.rpc("fail_card_subscription_renewal", { p_attempt_id: job.attemptId, p_message: message.slice(0, 300), p_retry: retry });
    if (failed.error) console.error("[card-renewals:fail]", job.attemptId, failed.error.message);
    result.failed++;
  };

  // One at a time: each approval takes the brand's lock, and a handful a minute is far above what is ever due
  for (const job of jobs) {
    try {
      let payment: MoyasarPayment | null = job.resumed ? await fetchPayment(job.attemptId) : null;
      if (!payment) {
        if (!job.token) { await fail(job, "the saved card is no longer there", false); continue; }
        try {
          payment = await chargeToken({
            token: job.token, amountHalalas: job.amountHalalas,
            description: job.checkoutGroup ? checkoutDescription(job.checkoutGroup) : requestDescription(job.requestId), givenId: job.attemptId,
            callbackUrl: `${siteUrl()}/dashboard/subscription`,
            metadata: job.checkoutGroup
              ? { request_id: job.requestId, checkout_group: job.checkoutGroup, cafe_id: job.cafeId, kind: "renewal" }
              : { request_id: job.requestId, cafe_id: job.cafeId, kind: "renewal" },
          });
        } catch (error) {
          if (error instanceof MoyasarError && error.refused) { await fail(job, `${error.type}: ${error.message}`, error.type !== "invalid_request_error"); continue; }
          // No answer, or the gateway is down: the try stays open and is read back on a later run
          result.waiting++;
          continue;
        }
      }
      if (payment.status === "paid") {
        const settled = await settleCardPayment(payment.id, payment);
        if (settled.state === "paid") result.paid++;
        else if (settled.state === "pending") result.waiting++;
        else await fail(job, `paid but not renewed: ${settled.state}`, false);
      } else if (payment.status === "initiated") {
        // The bank wants the cardholder in front of it. Nobody is: the owner pays from the page instead
        await fail(job, "the bank asked for the cardholder's confirmation", false);
      } else {
        await fail(job, String(payment.source?.message ?? payment.status), true);
      }
    } catch (error) {
      console.error("[card-renewals]", job.attemptId, error instanceof Error ? error.message : "error");
      result.waiting++;
    }
  }
  return result;
}
