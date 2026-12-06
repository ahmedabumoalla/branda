"use server";

import { revalidatePath } from "next/cache";
import {
  archiveCouponPackage, cancelCouponSubscription, decideCouponRequest, issueCouponPackage, readCouponAdmin, readCouponRedemptionLog, saveCouponWhatsApp, removeOwnerCouponPush, saveCouponPackage, saveOwnerCouponPush,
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
  return result(async () => { const id = await saveCouponPackage(input); revalidatePath("/dashboard/offers"); return id; }, "تعذر حفظ الباقة");
}

export async function archiveCouponPackageAction(packageId: string) {
  return result(async () => { await archiveCouponPackage(packageId); revalidatePath("/dashboard/offers"); return true; }, "تعذر إيقاف الباقة");
}

export async function issueCouponPackageAction(input: { packageId: string; name: string; phone: string; amount: number; method: string; requestKey: string }) {
  return result(() => issueCouponPackage(input as Parameters<typeof issueCouponPackage>[0]), "تعذر إصدار الباقة");
}

export async function cancelCouponSubscriptionAction(subscriptionId: string, why: string) {
  return result(async () => { await cancelCouponSubscription(subscriptionId, why); return true; }, "تعذر إلغاء الباقة");
}

export async function decideCouponRequestAction(redemptionId: string, accept: boolean) {
  return result(async () => { await decideCouponRequest(redemptionId, accept); return true; }, "تعذر حفظ الرد");
}

export async function saveOwnerCouponPushAction(subscription: { endpoint: string; p256dh: string; auth: string }) {
  return result(async () => { await saveOwnerCouponPush(subscription); return true; }, "تعذر تفعيل الإشعارات");
}

export async function removeOwnerCouponPushAction(endpoint: string) {
  return result(async () => { await removeOwnerCouponPush(endpoint); return true; }, "تعذر إيقاف الإشعارات");
}

export async function readCouponLogAction() {
  return result(() => readCouponRedemptionLog(), "تعذر تحميل سجل الصرف");
}

export async function saveCouponWhatsAppAction(on: boolean) {
  return result(() => saveCouponWhatsApp(on), "تعذر حفظ الإعداد");
}
