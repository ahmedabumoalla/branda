"use server";

import { z } from "zod";
import { getBrandFinanceContext } from "@/lib/data/brand-finance";
import { canFinance } from "@/lib/finance/permissions";
import { normalizeSalesReturnQuery, salesReturnFiltersSchema, type SalesReturnDetail, type SalesReturnStockResult, type SalesReturnSummary } from "@/lib/finance/sales-return";
import { actionResult } from "@/lib/platform/action-result";
import { invalidateFinanceViews } from "@/lib/performance/finance-route-invalidation";
import { salesReturnPreview } from "@/lib/finance/sales-return-print";
import type { InvoiceDetail } from "@/lib/finance/invoice-management";

function failure(error: { code?: string; message: string }): never {
  if (["PGRST202", "42P01", "42883"].includes(error.code ?? "")) throw new Error("تحتاج الفواتير المرتجعة إلى تحديث قاعدة البيانات");
  if (error.code === "40001") throw new Error("تغير إذن الاستلام افتح النسخة المحفوظة قبل المتابعة");
  throw new Error(/[\u0600-\u06ff]/.test(error.message) ? error.message : "تعذر تنفيذ العملية أعد تحميل الفاتورة ثم حاول مجددًا");
}
// Reading returns: a finance role with reports, or an Aldeem employee whose file holds «عرض» on «مرتجعات الفواتير» (the showroom
// supervisor may hold a cashier portal role); the database checks the same ticks on every read
async function canReadReturns(cafe: { role: string; slug: string }, client: Awaited<ReturnType<typeof getBrandFinanceContext>>["client"]) {
  if (canFinance(cafe.role, "reports")) return true;
  if (cafe.slug !== "khayal-aldeem") return false;
  const self = await client.rpc("aldeem_employee_self");
  const actions = (self.data as { actions?: Record<string, string[]> | null } | null)?.actions;
  return !self.error && !!actions && (actions["sales-returns"] ?? []).includes("view");
}
export async function readSalesReturnsAction(slug: string, filters: unknown = {}) {
  return actionResult(async () => {
    const parsed = salesReturnFiltersSchema.safeParse(filters);
    if (!parsed.success) throw new Error("راجع خيارات البحث");
    const { client, cafe } = await getBrandFinanceContext(slug);
    if (!await canReadReturns(cafe, client)) throw new Error("لا تملك صلاحية عرض الفواتير المرتجعة");
    const { data, error } = await client.rpc("brand_finance_sales_returns", { p_cafe_id: cafe.id, p_filters: { ...parsed.data, query: normalizeSalesReturnQuery(parsed.data.query) } });
    if (error) failure(error);
    return data as { items: SalesReturnSummary[]; total: number; offset: number; limit: number };
  }, "تعذر تحميل الفواتير المرتجعة");
}
export async function readSalesReturnAction(id: string, slug: string) {
  return actionResult(async () => {
    if (!z.uuid().safeParse(id).success) throw new Error("الفاتورة المرتجعة غير متاحة");
    const { client, cafe } = await getBrandFinanceContext(slug);
    if (!await canReadReturns(cafe, client)) throw new Error("لا تملك صلاحية عرض الفاتورة المرتجعة");
    const { data, error } = await client.rpc("brand_finance_sales_returns", { p_cafe_id: cafe.id, p_id: id });
    if (error) failure(error);
    if (!data) throw new Error("الفاتورة المرتجعة غير موجودة أو غير متاحة");
    return data as SalesReturnDetail;
  }, "تعذر تحميل الفاتورة المرتجعة");
}
export async function readSalesReturnPrintAction(id: string, slug: string) {
  return actionResult(async () => {
    if (!z.uuid().safeParse(id).success) throw new Error("الفاتورة المرتجعة غير متاحة");
    const { client, cafe } = await getBrandFinanceContext(slug);
    if (!await canReadReturns(cafe, client)) throw new Error("لا تملك صلاحية عرض الفاتورة المرتجعة");
    const returned = await client.rpc("brand_finance_sales_returns", { p_cafe_id: cafe.id, p_id: id });
    if (returned.error) failure(returned.error);
    if (!returned.data) throw new Error("المرتجع غير معتمد أو غير متاح");
    const record = returned.data as SalesReturnDetail;
    const source = await client.rpc("brand_finance_invoice_detail", { p_cafe_id: cafe.id, p_id: record.sourceId });
    if (source.error) failure(source.error);
    if (!source.data) throw new Error("تعذر تحميل الفاتورة الأصلية للمرتجع");
    return salesReturnPreview(record, { cafe }, source.data as InvoiceDetail);
  }, "تعذر إعداد مستند المرتجع للطباعة");
}

export async function transitionSalesReturnStockAction(input: unknown, slug: string) {
  return actionResult(async () => {
    const parsed = z.object({ id: z.uuid(), revision: z.number().int().positive(), operation: z.enum(["receive", "reject"]), requestId: z.uuid(), note: z.string().max(500).default("") }).strict().safeParse(input);
    if (!parsed.success) throw new Error("راجع بيانات إذن الاستلام");
    const { client, cafe } = await getBrandFinanceContext(slug);
    if (!canFinance(cafe.role, "inventory_write")) throw new Error("لا تملك صلاحية استلام المخزون");
    const p = parsed.data;
    const { data, error } = await client.rpc("brand_finance_sales_return_stock", { p_cafe_id: cafe.id, p_id: p.id, p_revision: p.revision, p_operation: p.operation, p_request_id: p.requestId, p_note: p.note });
    if (error) failure(error);
    invalidateFinanceViews(slug);
    return data as SalesReturnDetail | SalesReturnStockResult;
  }, "تعذر تأكيد العملية أعد المحاولة بنفس الطلب");
}
