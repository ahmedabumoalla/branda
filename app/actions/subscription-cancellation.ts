"use server";

import { actionResult } from "@/lib/platform/action-result";
import { requestOwnerSubscriptionCancellation } from "@/lib/data/subscription-cancellation";

export async function requestSubscriptionCancellationAction() {
  return actionResult(() => requestOwnerSubscriptionCancellation(), "تعذر تسجيل طلب الإلغاء حاول مجددًا");
}
