"use server";

import { actionResult } from "@/lib/platform/action-result";
import {
  readFamilyDetail, readFamilyList, readFamilyOptions, readFamilyPortalPeriod, readFamilyReceipts, readFamilySales, readFamilySettlements,
  requestFamilyCode, signOutFamily, verifyFamilyCode, writeFamily,
} from "@/lib/data/aldeem-families";
import type { FamilyAction } from "@/lib/aldeem/families";

export async function readAldeemFamiliesAction() { return actionResult(() => readFamilyList(), "تعذر تحميل الأسر المنتجة"); }
export async function readAldeemFamilyOptionsAction() { return actionResult(() => readFamilyOptions(), "تعذر تحميل الخيارات"); }
export async function readAldeemFamilyReceiptsAction() { return actionResult(() => readFamilyReceipts(), "تعذر تحميل الاستلامات"); }
export async function readAldeemFamilySettlementsAction() { return actionResult(() => readFamilySettlements(), "تعذر تحميل التسويات"); }
export async function readAldeemFamilyAction(id: string, from?: string, to?: string) { return actionResult(() => readFamilyDetail(id, from, to), "تعذر فتح ملف الأسرة"); }
export async function readAldeemFamilySalesAction(from: string, to: string) { return actionResult(() => readFamilySales(from, to), "تعذر تحميل المبيعات"); }
export async function writeAldeemFamilyAction(request: string, action: FamilyAction, payload: unknown) {
  return actionResult(() => writeFamily(request, action, payload), "تعذر حفظ العملية");
}

export async function requestAldeemFamilyCodeAction(phone: string) {
  try { return await requestFamilyCode(phone); }
  catch { return { ok: false as const, message: "تعذر طلب الرمز حاول مجددًا" }; }
}
export async function verifyAldeemFamilyCodeAction(phone: string, code: string) {
  try { return await verifyFamilyCode(phone, code); }
  catch { return { ok: false as const, message: "تعذر تأكيد الرمز حاول مجددًا" }; }
}
export async function readAldeemFamilyPortalAction(from: string, to: string) {
  return actionResult(() => readFamilyPortalPeriod(from, to), "تعذر تحميل المبيعات");
}
export async function signOutAldeemFamilyAction() {
  await signOutFamily();
  return { ok: true as const };
}
