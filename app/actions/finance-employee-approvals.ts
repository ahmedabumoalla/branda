"use server";

import { z } from "zod";
import { getBrandFinanceContext } from "@/lib/data/brand-finance";
import type { EmployeeApproval } from "@/lib/finance/employee-approvals";
import { employeePermissionKeys } from "@/lib/finance/employee-permissions";

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function collectIds(value: unknown, out: Set<string>, depth = 0) {
  if (depth > 6 || value == null) return;
  if (typeof value === "string") { if (uuidPattern.test(value)) out.add(value.toLowerCase()); return; }
  if (Array.isArray(value)) { for (const entry of value.slice(0, 200)) collectIds(entry, out, depth + 1); return; }
  if (typeof value === "object") for (const entry of Object.values(value).slice(0, 200)) collectIds(entry, out, depth + 1);
}
/** Names of the accounts, parties, items, warehouses, branches, categories and employees a request refers to, so the approver
 *  reads «صندوق الجنوب الرئيسي» instead of an identifier. The database answers only for identifiers inside requests this viewer may see */
async function recordNames(client: Awaited<ReturnType<typeof getBrandFinanceContext>>["client"], cafeId: string, rows: EmployeeApproval[]) {
  const ids = new Set<string>();
  for (const row of rows) collectIds(row.payload, ids);
  ids.delete(cafeId);
  const list = [...ids].slice(0, 200);
  if (!list.length) return {};
  const { data, error } = await client.rpc("brand_finance_approval_names", { p_cafe_id: cafeId, p_ids: list });
  if (error) return {};
  return (data ?? {}) as Record<string, string>;
}

export async function loadEmployeeApprovals(slug: string) {
  const { client, cafe } = await getBrandFinanceContext(slug);
  const { data, error } = await client.rpc("brand_finance_approvals", { p_cafe_id: cafe.id });
  if (error) throw new Error("تعذر تحميل طلبات الاعتماد حاول مجددًا");
  const rows = (data ?? []) as EmployeeApproval[];
  return { rows, name: cafe.name, names: await recordNames(client, cafe.id, rows).catch(() => ({} as Record<string, string>)) };
}

export async function reviewEmployeeApproval(slug: string, input: unknown) {
  try {
    const parsed = z.object({ requestId: z.guid(), permission: z.enum(employeePermissionKeys), decision: z.enum(["approved", "rejected"]), note: z.string().trim().max(1000) }).parse(input);
    const { client, cafe } = await getBrandFinanceContext(slug);
    const { error } = await client.rpc("brand_finance_approval_review", { p_cafe_id: cafe.id, p_request_id: parsed.requestId, p_permission: parsed.permission, p_decision: parsed.decision, p_note: parsed.note });
    if (error) return { ok: false as const, message: error.code === "40001" ? "تغير الطلب أو صلاحيات الموظف بعد تقديمه حدّث الصفحة لترى حالته الحالية" : parsed.decision === "rejected" ? "تعذر رفض الطلب تحقق من صلاحيتك وحالة الطلب ثم أعد المحاولة" : "تعذر اعتماد الطلب تحقق من صلاحيتك وحالة الطلب ثم أعد المحاولة" };
    const fresh = await loadEmployeeApprovals(slug);
    return { ok: true as const, rows: fresh.rows, names: fresh.names };
  } catch { return { ok: false as const, message: "تعذر اعتماد الطلب تحقق من صلاحيتك وحالة الطلب ثم أعد المحاولة" }; }
}
