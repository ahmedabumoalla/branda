"use server";
import { actionResult } from "@/lib/platform/action-result";
import {
  deleteEmployee, deleteJobRole, enableEmployeePortal, readEmployeeLinks, unlinkEmployee, readBranchAssets, readBranchStock, readEmployeePageAccess, readJobRoles, saveEmployeeAccess, saveJobRole, readEmployeePreview, readWarehouseAccess, readBranchDetail, readBranchDirectory, setBranchManager, readEmployeeProfile, readEmployeeRegister, readOrgDirectory, readLevelRoles, readPortalState, requestEmployeeCode, revokeEmployeePortal, setEmployeeEmailLogin, setLevelRole, signInEmployeeWithPassword, verifyEmployeeCode,
} from "@/lib/data/aldeem-people";
import type { AldeemPortalRole } from "@/lib/aldeem/people";

export async function readAldeemLevelRolesAction() {
  return actionResult(() => readLevelRoles(), "تعذر تحميل أدوار المستويات");
}
export async function setAldeemLevelRoleAction(levelId: string, roleId: string | null) {
  return actionResult(() => setLevelRole(levelId, roleId), "تعذر ربط المستوى بالدور");
}
export async function readAldeemPortalStateAction() {
  return actionResult(() => readPortalState(), "تعذر تحميل حالة دخول الموظفين");
}
export async function enableAldeemEmployeePortalAction(employeeId: string, role: AldeemPortalRole) {
  return actionResult(() => enableEmployeePortal(employeeId, role), "تعذر تفعيل دخول الموظف");
}
export async function revokeAldeemEmployeePortalAction(employeeId: string) {
  return actionResult(() => revokeEmployeePortal(employeeId), "تعذر إيقاف دخول الموظف");
}
export async function requestAldeemEmployeeCodeAction(phone: string) {
  try { return await requestEmployeeCode(phone); }
  catch { return { ok: false as const, message: "تعذر طلب الرمز تحقق من رقم الجوال وحاول مجددًا" }; }
}
export async function verifyAldeemEmployeeCodeAction(phone: string, code: string) {
  try { return await verifyEmployeeCode(phone, code); }
  catch { return { ok: false as const, message: "تعذر تأكيد الرمز تحقق من البيانات وحاول مجددًا" }; }
}
export async function setAldeemEmployeeEmailLoginAction(employeeId: string, email: string, password: string, role: AldeemPortalRole) {
  return actionResult(() => setEmployeeEmailLogin(employeeId, email, password, role), "تعذر حفظ بيانات الدخول");
}
export async function signInAldeemEmployeeWithPasswordAction(email: string, password: string) {
  try { return await signInEmployeeWithPassword(email, password); }
  catch { return { ok: false as const, message: "تعذر الدخول حاول مجددًا" }; }
}
export async function readAldeemBranchDirectoryAction() {
  return actionResult(() => readBranchDirectory(), "تعذر تحميل الفروع");
}
export async function setAldeemBranchManagerAction(branchId: string, employeeId: string | null) {
  return actionResult(() => setBranchManager(branchId, employeeId), "تعذر حفظ مدير الفرع");
}
export async function readAldeemOrgDirectoryAction(kind: string) {
  return actionResult(() => readOrgDirectory(kind), "تعذر تحميل البيانات");
}
export async function readAldeemEmployeeRegisterAction(filter: unknown) {
  return actionResult(() => readEmployeeRegister(filter), "تعذر تحميل سجل الموظفين");
}
export async function readAldeemEmployeeProfileAction(employeeId: string) {
  return actionResult(() => readEmployeeProfile(employeeId), "تعذر تحميل ملف الموظف");
}
export async function readAldeemBranchDetailAction(branchId: string) {
  return actionResult(() => readBranchDetail(branchId), "تعذر تحميل بيانات الفرع");
}
export async function readAldeemWarehouseAccessAction() {
  return actionResult(() => readWarehouseAccess(), "تعذر تحميل صلاحيات المستودعات");
}
export async function readAldeemEmployeePreviewAction(employeeId: string) {
  return actionResult(() => readEmployeePreview(employeeId), "تعذر فتح لوحة الموظف");
}
export async function readAldeemEmployeePageAccessAction(employeeId: string) {
  return actionResult(() => readEmployeePageAccess(employeeId), "تعذر تحميل صلاحيات الموظف");
}
/** The permissions window in one request: server actions from one page run one after another, so two calls cost two round trips */
export async function readAldeemEmployeeAccessBundleAction(employeeId: string) {
  return actionResult(async () => {
    const [access, roles] = await Promise.all([readEmployeePageAccess(employeeId), readJobRoles().catch(() => null)]);
    return { access, roles: roles?.roles ?? null };
  }, "تعذر تحميل صلاحيات الموظف");
}
export async function readAldeemJobRolesAction() {
  return actionResult(() => readJobRoles(), "تعذر تحميل الأدوار الوظيفية");
}
export async function saveAldeemJobRoleAction(input: unknown) {
  return actionResult(() => saveJobRole(input), "تعذر حفظ الدور");
}
export async function deleteAldeemJobRoleAction(id: string, revision: number) {
  return actionResult(() => deleteJobRole(id, revision), "تعذر حذف الدور");
}
export async function saveAldeemEmployeeAccessAction(employeeId: string, roleId: string | null, actions: unknown, revision: number) {
  return actionResult(() => saveEmployeeAccess(employeeId, roleId, actions, revision), "تعذر حفظ صلاحيات الموظف");
}
export async function readAldeemBranchAssetsAction(branchId: string) {
  return actionResult(() => readBranchAssets(branchId), "تعذر تحميل مستودعات الفرع ونقاط بيعه");
}
export async function readAldeemBranchStockAction(branchId: string, warehouseId: string) {
  return actionResult(() => readBranchStock(branchId, warehouseId), "تعذر تحميل مخزون المستودع");
}
export async function readAldeemEmployeeLinksAction(employeeId: string) {
  return actionResult(() => readEmployeeLinks(employeeId), "تعذر قراءة ارتباطات الموظف");
}
export async function unlinkAldeemEmployeeAction(employeeId: string, key: string) {
  return actionResult(() => unlinkEmployee(employeeId, key), "تعذر إزالة الارتباط");
}
export async function deleteAldeemEmployeeAction(employeeId: string, revision: number | null, purge: boolean) {
  return actionResult(() => deleteEmployee(employeeId, revision, purge), "تعذر حذف الموظف");
}
