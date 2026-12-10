import type { HrEmployee, HrSnapshot } from "@/lib/erp/hr";
import type { BranchRecord } from "@/lib/erp/branches";
import type { OrganizationUnit } from "@/lib/erp/organization";

// Roles a team account can hold in Branda Finance. What the employee may do inside each page comes from the pages
// ticked in «الصلاحيات»; this role sets the baseline of the finance workspace
export const ALDEEM_PORTAL_ROLES = [
  { id: "auditor", title: "عرض ومتابعة", hint: "يطّلع على الصفحات المسموحة دون تعديل في المالية" },
  { id: "warehouse", title: "تشغيل ومستودعات", hint: "ينفذ أعمال المخزون والتشغيل في الصفحات المسموحة" },
  { id: "accountant", title: "محاسب", hint: "القيود والسندات والتقارير في الصفحات المسموحة" },
  { id: "cashier", title: "كاشير", hint: "البيع من نقاط البيع والورديات" },
  { id: "manager", title: "مدير", hint: "صلاحيات إدارية واسعة داخل الصفحات المسموحة" },
] as const;
export type AldeemPortalRole = typeof ALDEEM_PORTAL_ROLES[number]["id"];
export const portalRoleTitle = (role: string | null | undefined) => ALDEEM_PORTAL_ROLES.find(item => item.id === role)?.title ?? "—";

export type AldeemPortalState = Record<string, { userId: string | null; active: boolean; role: AldeemPortalRole | null; approverId: string | null }>;
export type AldeemLevelRoles = { links: Record<string, string>; roles: { id: string; name: string; kind: string; active: boolean }[] };
export type AldeemEmployeeSelf = {
  employee: HrEmployee;
  role: AldeemPortalRole;
  /** Effective buttons from the database: job role + personal ticks */
  actions?: Record<string, string[]>;
  jobRole?: string | null;
  department: string | null;
  designation: string | null;
  branch: string | null;
  manager: string | null;
  approverActive: boolean;
  reports: number;
};

export const ALDEEM_EMPLOYEE_LOGIN = "/finance/khayal-aldeem/login?access=employee";

// Lean reads: only what each page displays
/** The branch manager named in the branch form (migration 20261210150100) */
export type AldeemBranchManager = { id: string; name: string };
export type AldeemBranchDirectory = { branches: (BranchRecord & { manager?: AldeemBranchManager | null })[]; team: Record<string, { count: number; names: string[] }>; staff?: { id: string; name: string; code: string; branchId: string | null }[]; canWrite: boolean };
export type AldeemOrgUnit = OrganizationUnit & { members: number; names: string[]; heads: string[] };
export type AldeemOrgDirectory = { units: AldeemOrgUnit[]; departments: { id: string; name: string; active: boolean }[]; staff: { id: string; name: string }[]; canWrite: boolean };
export type AldeemRegisterRow = { id: string; code: string; name: string; mobile: string; jobRole?: string | null; departmentId: string | null; designationId: string | null; branchId: string | null;
  managerId: string | null; idType: string; idExpiry: string | null; active: boolean; userId: string | null; login: { active: boolean; role: AldeemPortalRole } | null };
export type AldeemEmployeeRegister = { total: number; rows: AldeemRegisterRow[]; units: Record<string, string>; branches: Record<string, string>; managers: Record<string, string>; canWrite: boolean };
/** One employee, read when their window opens */
export type AldeemEmployeeProfile = { employee: HrEmployee; data: HrSnapshot };
export type AldeemBranchDetail = {
  branch: BranchRecord & { created_at: string; manager?: AldeemBranchManager | null };
  team: { id: string; code: string; name: string; designation: string | null; department: string | null; mobile: string; active: boolean; manager: string; login: boolean }[];
  activity: { sales: number; salesTotal: number; refunds: number; refundsTotal: number; purchases: number; documents: number; lastAt: string | null };
  events: { id: string; action: string; created_at: string; actor: string; detail?: { name: string | null; branch: string | null } | null }[];
  canWrite: boolean;
};
export type AldeemWarehouseAccess = {
  warehouses: { id: string; name: string; address: string }[];
  employees: { id: string; code: string; name: string; department: string | null; designation: string | null; branch: string | null; login: boolean; role: AldeemPortalRole | null }[];
  access: { employeeId: string; warehouseId: string; rights: string[] }[];
};
