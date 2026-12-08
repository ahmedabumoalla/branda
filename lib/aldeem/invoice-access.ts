import { canFinance } from "@/lib/finance/permissions";
import type { EmployeePermissions } from "@/lib/finance/employee-permissions";

/** Company invoices: the finance role as before, and for Aldeem an employee whose «فواتير المبيعات» create tick gives
 *  sales.create. The database checks the same key on every draft and issue (employee_access_private rpc_keys) */
export function canWriteCompanyInvoices(cafe: { role: string; slug?: string; employeePermissions?: EmployeePermissions }) {
  return canFinance(cafe.role, "accounting_write") || (cafe.slug === "khayal-aldeem" && cafe.employeePermissions?.["sales.create"]?.enabled === true);
}

type InvoiceViewer = { role: string; slug?: string; employeePermissions?: EmployeePermissions };
const aldeemSalesKey = (cafe: InvoiceViewer, keys: string[]) => cafe.slug === "khayal-aldeem" && keys.some(key => cafe.employeePermissions?.[key as keyof EmployeePermissions]?.enabled === true);

/** Reading invoices, their rules and details: the finance roles as before, and for Aldeem any employee whose «فواتير المبيعات»
 *  ticks give a sales key, whatever his finance role card (the database accepts the same ticks, migration 20261208210000) */
export function canReadCompanyInvoices(cafe: InvoiceViewer) {
  return ["owner", "manager", "accountant", "auditor"].includes(cafe.role) || aldeemSalesKey(cafe, ["sales.read", "sales.create", "sales.update"]);
}
/** Changing an invoice's attachments, notes or extensions: accounting roles, or an Aldeem employee with the add or edit tick */
export function canChangeCompanyInvoices(cafe: InvoiceViewer) {
  return canFinance(cafe.role, "accounting_write") || aldeemSalesKey(cafe, ["sales.create", "sales.update"]);
}
