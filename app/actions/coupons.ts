"use server";

import { revalidatePath } from "next/cache";
import {
  archiveCouponPackage, cancelCouponSubscription, decideCouponRequest, issueCouponPackage, lookupCoupons, readCouponAdmin,
  redeemCoupon, requestCouponMeal, saveCouponPackage, staffCouponRequests,
} from "@/lib/data/coupons";
import type { CouponPackageInput } from "@/lib/coupons/types";

/** Every answer is a value: a thrown server error reaches the browser masked, and people must read the reason */
async function result<T>(work: () => Promise<T>, fallback: string): Promise<{ ok: true; data: T } | { ok: false; message: string }> {
  try { return { ok: true, data: await work() }; }
  catch (error) { return { ok: false, message: error instanceof Error && /[؀-ۿ]/.test(error.message) ? error.message : fallback }; }
}

export async function readCouponAdminAction() {
  return result(() => readCouponAdmin(), "تعذر تحميل الباقات");
}

export async function saveCouponPackageAction(input: CouponPackageInput) {
  return result(async () => { const id = await saveCouponPackage(input); revalidatePath("/dashboard/coupon-packages"); return id; }, "تعذر حفظ الباقة");
}

export async function archiveCouponPackageAction(packageId: string) {
  return result(async () => { await archiveCouponPackage(packageId); revalidatePath("/dashboard/coupon-packages"); return true; }, "تعذر إيقاف الباقة");
}

export async function issueCouponPackageAction(input: { packageId: string; name: string; phone: string; amount: number; method: string; requestKey: string }) {
  return result(() => issueCouponPackage(input as Parameters<typeof issueCouponPackage>[0]), "تعذر إصدار الباقة");
}

export async function cancelCouponSubscriptionAction(subscriptionId: string, why: string) {
  return result(async () => { await cancelCouponSubscription(subscriptionId, why); return true; }, "تعذر إلغاء الباقة");
}

export async function decideCouponRequestAction(redemptionId: string, accept: boolean, by: "owner" | "staff") {
  return result(async () => { await decideCouponRequest(redemptionId, accept, by); return true; }, "تعذر حفظ الرد");
}

export async function lookupCouponsAction(identifier: string) {
  return result(() => lookupCoupons(identifier), "تعذر البحث عن العميل");
}

export async function staffCouponRequestsAction() {
  return result(() => staffCouponRequests(), "تعذر تحميل الطلبات");
}

export async function redeemCouponAction(subscriptionId: string, productId: string, requestKey: string) {
  return result(() => redeemCoupon(subscriptionId, productId, requestKey), "تعذر صرف الكوبون");
}

export async function requestCouponMealAction(token: string, subscriptionId: string, productId: string) {
  return result(async () => { await requestCouponMeal(token, subscriptionId, productId); revalidatePath(`/coupons/${token}`); return true; }, "تعذر إرسال الطلب");
}
