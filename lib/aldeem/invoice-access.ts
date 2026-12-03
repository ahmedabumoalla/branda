import { canFinance } from "@/lib/finance/permissions";
import type { EmployeePermissions } from "@/lib/finance/employee-permissions";

/** Company invoices: the finance role as before, and for Aldeem an employee whose «فواتير المبيعات» create tick gives
 *  sales.create. The database checks the same key on every draft and issue (employee_access_private rpc_keys) */
export function canWriteCompanyInvoices(cafe: { role: string; slug?: string; employeePermissions?: EmployeePermissions }) {
  return canFinance(cafe.role, "accounting_write") || (cafe.slug === "khayal-aldeem" && cafe.employeePermissions?.["sales.create"]?.enabled === true);
}
