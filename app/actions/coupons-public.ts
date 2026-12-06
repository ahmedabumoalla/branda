"use server";

import { requestCouponMeal } from "@/lib/data/coupons-public";

/** The customer asks for a meal from the coupon card; the answer is a value so the reason reaches the page */
export async function requestCouponMealAction(token: string, subscriptionId: string, productIds: string[]): Promise<{ ok: true } | { ok: false; message: string }> {
  try { await requestCouponMeal(token, subscriptionId, productIds); return { ok: true }; }
  catch (error) { return { ok: false, message: error instanceof Error && /[؀-ۿ]/.test(error.message) ? error.message : "تعذر إرسال الطلب حاول مجددًا" }; }
}
