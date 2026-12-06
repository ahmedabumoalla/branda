"use server";

import { decideCouponRequestAsStaff, lookupCoupons, redeemCoupon, removeStaffCouponPush, saveStaffCouponPush, staffCouponRequests } from "@/lib/data/coupons-staff";

/** The staff screen's coupon actions; every answer is a value so the reason reaches the screen */
async function result<T>(work: () => Promise<T>, fallback: string): Promise<{ ok: true; data: T } | { ok: false; message: string }> {
  try { return { ok: true, data: await work() }; }
  catch (error) { return { ok: false, message: error instanceof Error && /[\u0600-\u06FF]/.test(error.message) ? error.message : fallback }; }
}

export async function lookupCouponsAction(identifier: string) {
  return result(() => lookupCoupons(identifier), "تعذر البحث عن العميل");
}

export async function staffCouponRequestsAction() {
  return result(() => staffCouponRequests(), "تعذر تحميل الطلبات");
}

export async function redeemCouponAction(subscriptionId: string, productIds: string[], requestKey: string) {
  return result(() => redeemCoupon(subscriptionId, productIds, requestKey), "تعذر صرف الكوبون");
}

export async function decideCouponRequestAsStaffAction(redemptionId: string, accept: boolean) {
  return result(async () => { await decideCouponRequestAsStaff(redemptionId, accept); return true; }, "تعذر حفظ الرد");
}

export async function saveStaffCouponPushAction(subscription: { endpoint: string; p256dh: string; auth: string }) {
  return result(async () => { await saveStaffCouponPush(subscription); return true; }, "تعذر تفعيل الإشعارات");
}

export async function removeStaffCouponPushAction(endpoint: string) {
  return result(async () => { await removeStaffCouponPush(endpoint); return true; }, "تعذر إيقاف الإشعارات");
}
