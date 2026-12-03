"use server";

import { actionResult } from "@/lib/platform/action-result";
import {
  readCustomerInvoice, readCustomerInvoices, readCustomerLedger, readPointsTrail, requestCustomerCode, signOutCustomer, verifyCustomerCode,
} from "@/lib/data/aldeem-customers";

export async function requestAldeemCustomerCodeAction(phone: string) {
  try { return await requestCustomerCode(phone); }
  catch { return { ok: false as const, message: "تعذر طلب الرمز حاول مجددًا" }; }
}
export async function verifyAldeemCustomerCodeAction(phone: string, code: string) {
  try { return await verifyCustomerCode(phone, code); }
  catch { return { ok: false as const, message: "تعذر تأكيد الرمز حاول مجددًا" }; }
}
export async function readAldeemCustomerLedgerAction(offset: number) {
  return actionResult(() => readCustomerLedger(offset), "تعذر تحميل حركة النقاط");
}
export async function readAldeemCustomerInvoicesAction(offset: number) {
  return actionResult(() => readCustomerInvoices(offset), "تعذر تحميل الفواتير");
}
export async function readAldeemCustomerInvoiceAction(id: string) {
  return actionResult(() => readCustomerInvoice(id), "تعذر فتح الفاتورة");
}
export async function signOutAldeemCustomerAction() {
  await signOutCustomer();
  return { ok: true as const };
}
export async function readAldeemPointsTrailAction(from: string, to: string) {
  return actionResult(() => readPointsTrail(from, to), "تعذر تحميل مسار النقاط");
}
