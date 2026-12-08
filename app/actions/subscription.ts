"use server";
import { getOwnerSubscriptionPaymentLog } from "@/lib/data/subscription-receipt";
import { actionResult } from "@/lib/platform/action-result";

import {
  completeOwnerPlanPayment,
  failOwnerPlanPayment,
  getOwnerPendingSubscription,
  getOwnerSubscriptionHistory,
  startOwnerPlanCheckout,
  validateOwnerPlanCoupon,
  createOwnerBankRequest,
  submitOwnerBankReceipt,
  cancelOwnerOpenRequest,
  getOwnerSubscriptionRequests,
  previewOwnerBankSubscription,
  createOwnerSubscriptionCheckout,
  type SubscriptionCheckoutItem,
} from "@/lib/data/subscription";
import { getOwnerSubscriptionCard, removeOwnerSavedCard, setOwnerCardAutoRenew, settleOwnerCardRequest } from "@/lib/data/subscription-card";

export async function fetchOwnerSubscriptionHistoryAction() {
  return getOwnerSubscriptionHistory();
}

export async function fetchOwnerPendingSubscriptionAction() {
  return getOwnerPendingSubscription();
}

export async function startPlanCheckoutAction(planId: string, couponCode?: string, durationMonths = 1) {
  return startOwnerPlanCheckout(planId, couponCode, durationMonths);
}

export async function validatePlanCouponAction(planId: string, couponCode?: string, durationMonths = 1) {
  return validateOwnerPlanCoupon(planId, couponCode, durationMonths);
}

export async function completePlanPaymentAction(subscriptionId?: string) {
  return completeOwnerPlanPayment(subscriptionId);
}

export async function failPlanPaymentAction() {
  await failOwnerPlanPayment();
}

export async function createBankSubscriptionRequestAction(planId: string, durationMonths: number, couponCode?: string, expectedTotalAmount?: number, expectedUpgradeCreditAmount?: number, expectedExtensionSeconds?: number) {
  return actionResult(() => createOwnerBankRequest(planId, durationMonths, couponCode, expectedTotalAmount, expectedUpgradeCreditAmount, expectedExtensionSeconds), "تعذر إنشاء طلب الاشتراك حاول مجددًا");
}

/** Two plans or more paid together in one card payment */
export async function createSubscriptionCheckoutAction(items: SubscriptionCheckoutItem[], expectedTotal: number) {
  return actionResult(() => createOwnerSubscriptionCheckout(items, expectedTotal), "تعذر إنشاء طلب الاشتراك حاول مجددًا");
}

export async function previewBankSubscriptionAction(planId: string, durationMonths: number, couponCode?: string) {
  return actionResult(() => previewOwnerBankSubscription(planId, durationMonths, couponCode), "تعذر احتساب السعر حاول مجددًا");
}

export async function uploadSubscriptionReceiptAction(requestId: string, formData: FormData) {
  return actionResult(() => submitOwnerBankReceipt(requestId, formData), "تعذر إرسال الإيصال حاول مجددًا");
}

export async function cancelSubscriptionRequestAction(requestId: string) {
  return actionResult(() => cancelOwnerOpenRequest(requestId), "تعذر إلغاء الطلب حاول مجددًا");
}

export async function submitSubscriptionWhatsappAction(requestId: string) {
  return actionResult(() => submitOwnerBankReceipt(requestId), "تعذر إرسال الطلب للمراجعة حاول مجددًا");
}

export async function setCardAutoRenewAction(enabled: boolean) {
  return actionResult(() => setOwnerCardAutoRenew(enabled), "تعذر تحديث التجديد التلقائي حاول مجددًا");
}

export async function removeSavedCardAction() {
  return actionResult(() => removeOwnerSavedCard(), "تعذر حذف البطاقة حاول مجددًا");
}

// Looks at the gateway for a card payment of this request, then returns the requests and the card as they now stand
export async function refreshCardPaymentAction(requestId: string) {
  return actionResult(async () => {
    const state = await settleOwnerCardRequest(requestId);
    return { state, requests: await getOwnerSubscriptionRequests(), card: await getOwnerSubscriptionCard(), log: await getOwnerSubscriptionPaymentLog() };
  }, "تعذر تحديث حالة الدفع حاول مجددًا");
}

export async function refreshSubscriptionRequestsAction() {
  return actionResult(() => getOwnerSubscriptionRequests(), "تعذر تحديث حالة الطلب حاول مجددًا");
}
