import { PAGE_ACTION_LABELS, type PageAction } from "@/lib/aldeem/page-permissions";
import "server-only";
import { createHmac, randomBytes } from "node:crypto";
import { headers } from "next/headers";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getBrandFinanceContext } from "@/lib/data/brand-finance";
import { normalizeSaudiPhone } from "@/lib/auth/phone-utils";
import { getSupabaseServiceRoleKey } from "@/lib/barndaksa/env";
import { greenApiProviderInstanceKey } from "@/lib/whatsapp/green-api";
import type { JobRole } from "@/lib/aldeem/job-roles";
import { hrName, hrQuerySchema, type HrEmployee, type HrSnapshot } from "@/lib/erp/hr";
import { ALDEEM_PORTAL_ROLES, type AldeemBranchDetail, type AldeemWarehouseAccess, type AldeemBranchDirectory, type AldeemEmployeeProfile, type AldeemEmployeeRegister, type AldeemOrgDirectory, type AldeemEmployeeSelf, type AldeemLevelRoles, type AldeemPortalRole, type AldeemPortalState } from "@/lib/aldeem/people";

// Aldeem people: the employee's own sign-in, what it may open, who approves its work and which role each job level
// carries. The rules live in the database (migration 20261203030000_aldeem_employee_portal); this file only carries
// requests to it with the right session.

const SLUG = "khayal-aldeem";
const uuid = z.uuid();
const digits = (value: string) => value.replace(/[٠-٩۰-۹]/g, digit => String(digit.charCodeAt(0) - (digit >= "۰" ? 1776 : 1632)));
const phoneSchema = z.string().trim().max(30).transform(digits).refine(value => /^[+\d\s()-]+$/.test(value)).transform(normalizeSaudiPhone)
  .refine((value): value is string => value !== null, "أدخل رقم جوال سعودي صحيحًا");

function failure(error: { message?: string } | null, fallback: string) {
  if (!error) return;
  if (error.message && /[؀-ۿ]/.test(error.message) && error.message.length < 200) throw new Error(error.message);
  throw new Error(fallback);
}

async function ownerContext() {
  const context = await getBrandFinanceContext(SLUG);
  if (context.cafe.slug !== SLUG) throw new Error("هذه الإعدادات متاحة لمالك حساب الديم");
  // The platform administrator's maintenance entry acts as the owner here; the database checks the same in assert_owner
  if (context.cafe.role !== "owner") {
    const admin = await context.client.rpc("is_platform_admin");
    if (admin.error || admin.data !== true) throw new Error("هذه الإعدادات متاحة لمالك حساب الديم");
  }
  return context;
}

export async function readLevelRoles(): Promise<AldeemLevelRoles> {
  const { client } = await ownerContext();
  const result = await client.rpc("aldeem_level_roles");
  failure(result.error, "تعذر تحميل أدوار المستويات");
  return result.data as AldeemLevelRoles;
}

export async function setLevelRole(levelId: string, roleId: string | null): Promise<AldeemLevelRoles> {
  const { client } = await ownerContext();
  const result = await client.rpc("aldeem_level_role_set", { p_level: uuid.parse(levelId), p_role: roleId ? uuid.parse(roleId) : null });
  failure(result.error, "تعذر ربط المستوى بالدور");
  return result.data as AldeemLevelRoles;
}

export async function readPortalState(): Promise<AldeemPortalState> {
  const { client } = await ownerContext();
  const result = await client.rpc("aldeem_employee_portal_state");
  failure(result.error, "تعذر تحميل حالة دخول الموظفين");
  return (result.data ?? {}) as AldeemPortalState;
}

/** The owner opens an employee's own sign-in: a staff account on the employee's mobile, without a password */
export async function enableEmployeePortal(employeeId: string, role: AldeemPortalRole): Promise<AldeemPortalState> {
  const id = uuid.parse(employeeId);
  if (!ALDEEM_PORTAL_ROLES.some(item => item.id === role)) throw new Error("اختر دور الموظف");
  const context = await ownerContext();
  const read = await context.client.rpc("erp_hr_read", { p_cafe_id: context.cafe.id, p_filter: { id } });
  failure(read.error, "تعذر قراءة ملف الموظف");
  const employee = (read.data?.employees ?? [])[0] as HrEmployee | undefined;
  if (!employee || !employee.active) throw new Error("الموظف غير نشط أو غير موجود");
  const phone = normalizeSaudiPhone(employee.mobile ?? "");
  if (!phone) throw new Error("أضف رقم جوال سعودي صحيح للموظف في بيانات التواصل أولًا");

  let userId = employee.userId;
  let created = false;
  let previousMeta: Record<string, unknown> | null = null;
  const admin = createAdminClient();
  if (!userId) {
    const result = await admin.auth.admin.createUser({
      phone: `+${phone}`, phone_confirm: true, password: randomBytes(32).toString("base64url"),
      user_metadata: { full_name: hrName(employee) },
      app_metadata: { finance_staff_provisioned: true, finance_phone_staff: true, finance_cafe_id: context.cafe.id, aldeem_employee: true },
    });
    if (result.error || !result.data.user) {
      if (result.error?.code !== "phone_exists" && result.error?.code !== "user_already_exists") throw new Error("تعذر إنشاء حساب دخول الموظف حاول مجددًا");
      // The mobile already has a Branda account. Only a plain customer account (no brand, no team, no other
      // employee file) may become this employee's sign-in; the database decides which one, if any
      const candidate = await context.client.rpc("aldeem_employee_link_candidate", { p_employee: id });
      if (candidate.error || typeof candidate.data !== "string") throw new Error("رقم جوال الموظف مسجل لحساب في برندة لا يمكن ربطه مثل حساب مالك علامة أو عضو فريق آخر استخدم رقمًا آخر");
      const current = await admin.auth.admin.getUserById(candidate.data);
      if (current.error || !current.data.user) throw new Error("تعذر قراءة الحساب المرتبط بالجوال حاول مجددًا");
      previousMeta = current.data.user.app_metadata ?? {};
      const linked = await admin.auth.admin.updateUserById(candidate.data, { app_metadata: { ...previousMeta, finance_staff_provisioned: true, finance_phone_staff: true, finance_cafe_id: context.cafe.id, aldeem_employee: true } });
      if (linked.error) throw new Error("تعذر تجهيز الحساب المرتبط بالجوال حاول مجددًا");
      result.data.user = linked.data.user;
    }
    userId = result.data.user!.id;
    created = !previousMeta;
  }
  const grant = await context.client.rpc("aldeem_employee_portal_grant", { p_employee: id, p_user: userId, p_role: role });
  if (grant.error) {
    if (created) await admin.auth.admin.deleteUser(userId!).catch(() => undefined);
    else if (previousMeta) await admin.auth.admin.updateUserById(userId!, { app_metadata: previousMeta }).catch(() => undefined);
    failure(grant.error, "تعذر تفعيل دخول الموظف");
  }
  return readPortalState();
}

export async function revokeEmployeePortal(employeeId: string): Promise<AldeemPortalState> {
  const { client } = await ownerContext();
  const result = await client.rpc("aldeem_employee_portal_revoke", { p_employee: uuid.parse(employeeId) });
  failure(result.error, "تعذر إيقاف دخول الموظف");
  return readPortalState();
}

/** Step one of the employee's sign-in: a WhatsApp code, only to a phone the database admits */
export async function requestEmployeeCode(input: string) {
  const phone = phoneSchema.parse(input);
  if (process.env.PHONE_OTP_ENABLED?.trim().toLowerCase() !== "true" || process.env.WHATSAPP_PROVIDER?.trim().toLowerCase() !== "green_api") {
    return { ok: false as const, message: "الدخول برمز واتساب غير متاح مؤقتًا حاول لاحقًا" };
  }
  const admin = createAdminClient();
  const requestHeaders = await headers();
  const ip = process.env.VERCEL ? requestHeaders.get("x-vercel-forwarded-for")?.split(",")[0]?.trim() : "local";
  const ipHash = createHmac("sha256", getSupabaseServiceRoleKey()).update(`aldeem-employee-otp:v1:ip:${ip || "unknown"}`).digest("hex");
  const configured = Number.parseInt(process.env.PHONE_OTP_MAX_UNIQUE_RECIPIENTS_PER_DAY ?? "", 10);
  const admission = await admin.rpc("begin_aldeem_employee_otp_request", {
    p_phone_normalized: phone, p_provider_instance: greenApiProviderInstanceKey(), p_ip_hash: ipHash,
    p_global_daily_limit: Number.isFinite(configured) && configured > 0 ? configured : 20,
  });
  if (admission.error) throw new Error("Employee code unavailable");
  const row = Array.isArray(admission.data) ? admission.data[0] : admission.data;
  if (!row || !["created", "unavailable"].includes(row.result)) {
    return { ok: false as const, message: row?.result === "cooldown" ? "انتظر دقيقة قبل طلب رمز جديد" : "بلغت حد طلب الرموز حاول لاحقًا" };
  }
  // A phone that is not an active employee gets the same answer and no code
  if (row.result === "created") {
    const supabase = await createClient();
    try {
      const { error } = await supabase.auth.signInWithOtp({ phone: `+${phone}`, options: { shouldCreateUser: false } });
      if (error) throw new Error("Employee code not sent");
      await admin.rpc("complete_aldeem_employee_otp_request", { p_request_id: row.request_id, p_accepted: true });
    } catch {
      try { await admin.rpc("complete_aldeem_employee_otp_request", { p_request_id: row.request_id, p_accepted: false }); } catch { /* keep the safe answer */ }
      return { ok: false as const, message: "تعذر إرسال الرمز انتظر دقيقة ثم حاول مجددًا" };
    }
  }
  return { ok: true as const, message: "إذا كان الرقم لموظف مفعّل الدخول فسيصلك رمز الدخول على واتساب" };
}

export async function verifyEmployeeCode(input: string, code: string) {
  const phone = phoneSchema.parse(input);
  const token = z.string().max(6).transform(digits).pipe(z.string().regex(/^\d{6}$/)).parse(code);
  const allowed = await createAdminClient().rpc("aldeem_employee_phone_enabled", { p_phone: phone });
  if (allowed.error || allowed.data !== true) return { ok: false as const, message: "تعذر الدخول تحقق من الرمز ومن تفعيل دخولك" };
  const supabase = await createClient();
  const { data, error } = await supabase.auth.verifyOtp({ phone: `+${phone}`, token, type: "sms" });
  if (error || !data.user) return { ok: false as const, message: "الرمز غير صحيح أو انتهت صلاحيته اطلب رمزًا جديدًا" };
  return { ok: true as const, redirectTo: `/finance/${SLUG}/team` };
}

export async function readEmployeeSelf(): Promise<AldeemEmployeeSelf | null> {
  const supabase = await createClient();
  const result = await supabase.rpc("aldeem_employee_self");
  if (result.error || !result.data) return null;
  return result.data as AldeemEmployeeSelf;
}

// ── Lean reads: the columns each page shows, nothing more ──────────────────────────────────────────────────
async function teamContext() {
  const context = await getBrandFinanceContext(SLUG);
  if (context.cafe.slug !== SLUG) throw new Error("هذه المساحة متاحة لفريق حساب الديم");
  return context;
}

export async function readBranchDirectory(): Promise<AldeemBranchDirectory> {
  const { client } = await teamContext();
  const result = await client.rpc("aldeem_branch_directory");
  failure(result.error, "تعذر تحميل الفروع");
  return result.data as AldeemBranchDirectory;
}

export async function setBranchManager(branchId: string, employeeId: string | null) {
  const { client } = await teamContext();
  const result = await client.rpc("aldeem_branch_manager", { p_branch: uuid.parse(branchId), p_employee: employeeId ? uuid.parse(employeeId) : null });
  failure(result.error, "تعذر حفظ مدير الفرع");
  return result.data as { branch: string; manager: string | null };
}

export async function readOrgDirectory(kind: string): Promise<AldeemOrgDirectory> {
  const parsed = z.enum(["department", "designation", "level", "type"]).parse(kind);
  const { client } = await teamContext();
  const result = await client.rpc("aldeem_org_directory", { p_kind: parsed });
  failure(result.error, "تعذر تحميل البيانات");
  return result.data as AldeemOrgDirectory;
}

export async function readEmployeeRegister(filter: unknown): Promise<AldeemEmployeeRegister> {
  const parsed = hrQuerySchema.pick({ page: true, query: true, status: true, kind: true }).parse(filter ?? {});
  const { client } = await teamContext();
  const result = await client.rpc("aldeem_employee_register", { p_filter: parsed });
  failure(result.error, "تعذر تحميل سجل الموظفين");
  return result.data as AldeemEmployeeRegister;
}

export async function readEmployeeProfile(employeeId: string): Promise<AldeemEmployeeProfile> {
  const id = uuid.parse(employeeId);
  const { client, cafe } = await teamContext();
  const result = await client.rpc("erp_hr_read", { p_cafe_id: cafe.id, p_filter: { id } });
  failure(result.error, "تعذر تحميل ملف الموظف");
  const data = result.data as HrSnapshot;
  const employee = data.employees?.[0];
  if (!employee) throw new Error("ملف الموظف غير متاح");
  return { employee, data };
}

export async function readBranchDetail(branchId: string): Promise<AldeemBranchDetail> {
  const { client } = await teamContext();
  const result = await client.rpc("aldeem_branch_detail", { p_branch: uuid.parse(branchId) });
  failure(result.error, "تعذر تحميل بيانات الفرع");
  return result.data as AldeemBranchDetail;
}

export async function readWarehouseAccess(): Promise<AldeemWarehouseAccess> {
  const { client } = await ownerContext();
  const result = await client.rpc("aldeem_warehouse_access");
  failure(result.error, "تعذر تحميل صلاحيات المستودعات");
  return result.data as AldeemWarehouseAccess;
}

/** The owner's «الصلاحيات» window: the saved ticks per page and which of them the employee's level role caps */
export type EmployeePageAccess = { actions: Record<string, string[]>; capped: string[]; levelRole: string | null; levelRoleActions?: Record<string, string[]> | null; revision: number; self: boolean; role: { id: string; name: string; actions: Record<string, string[]>; active: boolean; portalRole: string } | null };
export async function readEmployeePageAccess(employeeId: string): Promise<EmployeePageAccess> {
  const { client } = await ownerContext();
  const result = await client.rpc("aldeem_employee_page_access", { p_employee: uuid.parse(employeeId) });
  failure(result.error, "تعذر تحميل صلاحيات الموظف");
  return result.data as EmployeePageAccess;
}

/** The owner sees an employee's own page as it appears to them */
export async function readEmployeePreview(employeeId: string): Promise<AldeemEmployeeSelf & { loginActive: boolean }> {
  const { client } = await ownerContext();
  const result = await client.rpc("aldeem_employee_preview", { p_employee: uuid.parse(employeeId) });
  failure(result.error, "تعذر فتح صفحة الموظف");
  return result.data as AldeemEmployeeSelf & { loginActive: boolean };
}

// ── Email and password sign-in, set by the owner ───────────────────────────────────────────────────────
const emailSchema = z.string().trim().toLowerCase().email("أدخل بريدًا إلكترونيًا صحيحًا").max(160);
// Owner's word 2026-12-07: 8 characters, digits alone are accepted
const passwordSchema = z.string().min(8, "كلمة المرور 8 خانات على الأقل").max(72);

/** The owner gives an employee an email and a password for their own page and the cashier. An existing sign-in keeps its
 *  account and gains the email; a new one is created as an Aldeem employee account only. The database grant decides the role */
export async function setEmployeeEmailLogin(employeeId: string, emailInput: string, passwordInput: string, role: AldeemPortalRole): Promise<AldeemPortalState> {
  const id = uuid.parse(employeeId);
  const email = emailSchema.parse(emailInput);
  const password = passwordSchema.parse(passwordInput);
  if (!ALDEEM_PORTAL_ROLES.some(item => item.id === role)) throw new Error("اختر دور الموظف");
  const context = await ownerContext();
  const read = await context.client.rpc("erp_hr_read", { p_cafe_id: context.cafe.id, p_filter: { id } });
  failure(read.error, "تعذر قراءة ملف الموظف");
  const employee = (read.data?.employees ?? [])[0] as HrEmployee | undefined;
  if (!employee || !employee.active) throw new Error("الموظف غير نشط أو غير موجود");
  const admin = createAdminClient();

  if (employee.userId) {
    const current = await admin.auth.admin.getUserById(employee.userId);
    const user = current.data.user;
    if (current.error || !user) throw new Error("تعذر قراءة حساب دخول الموظف");
    if (user.app_metadata?.aldeem_employee !== true || user.app_metadata?.finance_cafe_id !== context.cafe.id) throw new Error("حساب دخول هذا الموظف ليس من حسابات الديم");
    // A sign-in that already carries another email keeps it: the owner enters that same email or keeps phone sign-in
    if (user.email && user.email.toLowerCase() !== email) throw new Error("حساب الموظف مرتبط ببريد آخر أدخل البريد نفسه أو استمر بالدخول برمز الجوال");
    const updated = await admin.auth.admin.updateUserById(user.id, { email, password, email_confirm: true });
    if (updated.error) throw new Error(updated.error.code === "email_exists" ? "البريد مستخدم لحساب آخر في برندة" : "تعذر حفظ بيانات الدخول حاول مجددًا");
    const grant = await context.client.rpc("aldeem_employee_portal_grant", { p_employee: id, p_user: user.id, p_role: role });
    failure(grant.error, "تعذر تفعيل دخول الموظف");
    return readPortalState();
  }

  const created = await admin.auth.admin.createUser({
    email, password, email_confirm: true,
    user_metadata: { full_name: hrName(employee) },
    app_metadata: { finance_staff_provisioned: true, finance_cafe_id: context.cafe.id, aldeem_employee: true },
  });
  if (created.error || !created.data.user) throw new Error(created.error?.code === "email_exists" || created.error?.code === "user_already_exists" ? "البريد مستخدم لحساب آخر في برندة" : "تعذر إنشاء حساب دخول الموظف حاول مجددًا");
  const grant = await context.client.rpc("aldeem_employee_portal_grant", { p_employee: id, p_user: created.data.user.id, p_role: role });
  if (grant.error) {
    await admin.auth.admin.deleteUser(created.data.user.id).catch(() => undefined);
    failure(grant.error, "تعذر تفعيل دخول الموظف");
  }
  return readPortalState();
}

/** The employee signs in with the email and password the owner gave; only an active Aldeem employee stays signed in */
export async function signInEmployeeWithPassword(emailInput: string, passwordInput: string) {
  const email = emailSchema.safeParse(emailInput);
  if (!email.success || typeof passwordInput !== "string" || !passwordInput || passwordInput.length > 72) return { ok: false as const, message: "تحقق من البريد وكلمة المرور" };
  const supabase = await createClient();
  const { data, error } = await supabase.auth.signInWithPassword({ email: email.data, password: passwordInput });
  if (error || !data.user) return { ok: false as const, message: "البريد أو كلمة المرور غير صحيحة" };
  const self = await supabase.rpc("aldeem_employee_self");
  if (self.error || !self.data) {
    await supabase.auth.signOut();
    return { ok: false as const, message: "دخولك غير مفعل في الديم راجع مدير الحساب" };
  }
  return { ok: true as const, redirectTo: `/finance/${SLUG}/team` };
}

// ── Job roles: the database checks the owner or the «الأدوار الوظيفية» ticks, and that a delegate grants only what they hold ──
export async function readJobRoles(): Promise<{ roles: JobRole[]; can: { create: boolean; update: boolean; delete: boolean; owner: boolean } }> {
  const { client } = await teamContext();
  const result = await client.rpc("aldeem_job_roles_read");
  failure(result.error, "تعذر تحميل الأدوار الوظيفية");
  return result.data as { roles: JobRole[]; can: { create: boolean; update: boolean; delete: boolean; owner: boolean } };
}
const jobRoleInput = z.object({
  id: z.uuid().optional(), revision: z.number().int().positive().optional(), name: z.string().trim().min(1).max(80), description: z.string().max(300).default(""),
  portalRole: z.enum(["auditor", "warehouse", "accountant", "cashier", "manager"]), active: z.boolean().default(true),
  actions: z.record(z.string().max(80), z.array(z.enum(Object.keys(PAGE_ACTION_LABELS) as [PageAction, ...PageAction[]])).max(Object.keys(PAGE_ACTION_LABELS).length)),
}).strict();
export async function saveJobRole(input: unknown) {
  const parsed = jobRoleInput.parse(input);
  const { client } = await teamContext();
  const result = await client.rpc("aldeem_job_role_save", { p: parsed });
  failure(result.error, "تعذر حفظ الدور");
  return result.data as string;
}
export async function deleteJobRole(id: string, revision: number) {
  const { client } = await teamContext();
  const result = await client.rpc("aldeem_job_role_delete", { p_id: uuid.parse(id), p_revision: z.number().int().positive().parse(revision) });
  failure(result.error, "تعذر حذف الدور");
}
// A save refused for an old revision is answered here for ten minutes instead of reaching the database again:
// on 2026-12-04 a page resubmitted one stale save every second for hours and filled the database error log
const staleSaves = new Map<string, number>();
const STALE_MESSAGE = "تغير ملف الموظف أعد فتحه";
export async function saveEmployeeAccess(employeeId: string, roleId: string | null, actions: unknown, revision: number) {
  const key = `${employeeId}:${revision}`;
  const refusedAt = staleSaves.get(key);
  if (refusedAt && Date.now() - refusedAt < 10 * 60_000) throw new Error(STALE_MESSAGE);
  const { client } = await teamContext();
  const parsedActions = jobRoleInput.shape.actions.parse(actions);
  const result = await client.rpc("aldeem_employee_access_save", { p_employee: uuid.parse(employeeId), p_role: roleId ? uuid.parse(roleId) : null, p_actions: parsedActions, p_revision: z.number().int().positive().parse(revision) });
  if (result.error?.code === "40001" || result.error?.message === STALE_MESSAGE) {
    if (staleSaves.size > 500) staleSaves.clear();
    staleSaves.set(key, Date.now());
  }
  failure(result.error, "تعذر حفظ صلاحيات الموظف");
  return result.data as number;
}

/** Deleting an employee: every place they are linked, removing one place, or deleting with all their data */
export const EMPLOYEE_LINK_KEYS = ["attendance", "leaves", "payroll", "custodies", "assets", "requests", "documents", "flows", "sellers", "sales"] as const;
export type EmployeeLink = { key: typeof EMPLOYEE_LINK_KEYS[number]; label: string; removable: number; locked: number; action: "delete" | "detach"; note: string };
export type EmployeeLinks = { revision: number; links: EmployeeLink[] };
export async function readEmployeeLinks(employeeId: string): Promise<EmployeeLinks> {
  const { client } = await teamContext();
  const result = await client.rpc("aldeem_employee_links", { p_employee: uuid.parse(employeeId) });
  failure(result.error, "تعذر قراءة ارتباطات الموظف");
  return result.data as EmployeeLinks;
}
export async function unlinkEmployee(employeeId: string, key: string): Promise<EmployeeLinks> {
  const { client } = await teamContext();
  const result = await client.rpc("aldeem_employee_unlink", { p_employee: uuid.parse(employeeId), p_key: z.enum(EMPLOYEE_LINK_KEYS).parse(key) });
  failure(result.error, "تعذر إزالة الارتباط");
  return result.data as EmployeeLinks;
}
export async function deleteEmployee(employeeId: string, revision: number | null, purge: boolean) {
  const { client } = await teamContext();
  const result = await client.rpc("aldeem_employee_delete", { p_employee: uuid.parse(employeeId), p_revision: revision == null ? null : z.number().int().positive().parse(revision), p_purge: z.boolean().parse(purge) });
  failure(result.error, "تعذر حذف الموظف");
  return true;
}

/** The branch page: its warehouses with stock totals and its points of sale; one warehouse's items on demand */
export type BranchAssets = {
  warehouses: { id: string; name: string; kind: string; linked: boolean; center: string | null; items: number; value: number; low: number }[];
  points: { id: string; name: string; enabled: boolean; employee: string; warehouse: string | null; shiftOpen: boolean; todaySales: number; todayInvoices: number }[];
};
export type BranchStockRow = { id: string; name: string; sku: string | null; unit: string; quantity: number; value: number; minimum: number | null };
export async function readBranchAssets(branchId: string): Promise<BranchAssets> {
  const { client } = await teamContext();
  const result = await client.rpc("aldeem_branch_assets", { p_branch: uuid.parse(branchId), p_part: "summary" });
  failure(result.error, "تعذر تحميل مستودعات الفرع ونقاط بيعه");
  return result.data as BranchAssets;
}
export async function readBranchStock(branchId: string, warehouseId: string): Promise<BranchStockRow[]> {
  const { client } = await teamContext();
  const result = await client.rpc("aldeem_branch_assets", { p_branch: uuid.parse(branchId), p_part: "stock", p_warehouse: uuid.parse(warehouseId) });
  failure(result.error, "تعذر تحميل مخزون المستودع");
  return result.data as BranchStockRow[];
}
