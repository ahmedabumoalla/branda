"use server";

import { actionResult } from "@/lib/platform/action-result";
import {
  readSupplierInvoice, readSupplierOrder, readSupplierPortalState, readSupplierStatement, revokeSupplierPortal, setSupplierPortalLogin,
  signInSupplierWithPassword, signOutSupplier,
} from "@/lib/data/aldeem-supplier-portal";

// The supplier's own page: every read is scoped to the signed-in supplier by the database
export async function readAldeemSupplierStatementAction() { return actionResult(() => readSupplierStatement(), "تعذر تحميل كشف الحساب"); }
export async function readAldeemSupplierInvoiceAction(id: string) { return actionResult(() => readSupplierInvoice(id), "تعذر فتح المستند"); }
export async function readAldeemSupplierOrderAction(id: string) { return actionResult(() => readSupplierOrder(id), "تعذر فتح أمر الشراء"); }

export async function signInAldeemSupplierAction(email: string, password: string) {
  try { return await signInSupplierWithPassword(email, password); }
  catch { return { ok: false as const, message: "تعذر الدخول حاول مجددًا" }; }
}
export async function signOutAldeemSupplierAction() {
  await signOutSupplier().catch(() => undefined);
  return { ok: true as const };
}

// The supplier record: reading needs suppliers.read, any change suppliers.update (checked by the database)
export async function readAldeemSupplierPortalStateAction(supplierId: string) { return actionResult(() => readSupplierPortalState(supplierId), "تعذر قراءة دخول المورد"); }
export async function setAldeemSupplierPortalLoginAction(supplierId: string, email: string, password: string) {
  return actionResult(() => setSupplierPortalLogin(supplierId, email, password), "تعذر حفظ دخول المورد");
}
export async function revokeAldeemSupplierPortalAction(supplierId: string) { return actionResult(() => revokeSupplierPortal(supplierId), "تعذر إيقاف دخول المورد"); }
