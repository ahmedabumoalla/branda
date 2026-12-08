"use server";

import { z } from "zod";
import { getBrandFinanceContext } from "@/lib/data/brand-finance";
import { actionResult } from "@/lib/platform/action-result";
import { defaults, policySchema, type AldeemSalesPolicyState } from "@/lib/finance/aldeem-sales-policy";

const stateSchema = z.object({ policy: policySchema, revision: z.number().int().positive() }).strict();
async function context() {
  const result = await getBrandFinanceContext("khayal-aldeem");
  if (result.cafe.slug !== "khayal-aldeem" || result.cafe.role !== "owner") throw new Error("لا تملك صلاحية إدارة إعدادات الديم");
  return result;
}
// Reading the policy: the owner, or an employee who issues invoices (the database checks the sales ticks)
async function readContext() {
  const result = await getBrandFinanceContext("khayal-aldeem");
  if (result.cafe.slug !== "khayal-aldeem") throw new Error("هذه الإعدادات متاحة لفريق الديم");
  return result;
}

export async function getAldeemSalesPolicy() {
  return actionResult(async (): Promise<AldeemSalesPolicyState> => {
    const { client, cafe } = await readContext();
    const { data, error } = await client.rpc("aldeem_sales_policy", { p_cafe_id: cafe.id });
    if (error) throw new Error("تعذر تحميل إعدادات حساب الديم أعد المحاولة");
    return data === null ? { policy: { ...defaults }, revision: 0 } : stateSchema.parse(data);
  }, "تعذر تحميل إعدادات حساب الديم");
}

export async function saveAldeemSalesPolicy(policy: unknown, revision: number) {
  return actionResult(async (): Promise<AldeemSalesPolicyState> => {
    const { client, cafe } = await context();
    const parsed = z.object({ policy: policySchema, revision: z.number().int().nonnegative() }).safeParse({ policy, revision });
    if (!parsed.success) throw new Error("راجع إعدادات الفاتورة واختر طريقة دفع وطريقة إصدار واحدة على الأقل");
    const { data, error } = await client.rpc("aldeem_sales_policy", { p_cafe_id: cafe.id, p_action: "save", p_policy: parsed.data.policy, p_revision: parsed.data.revision });
    if (error?.code === "40001") throw new Error("تغيرت إعدادات الحساب من جلسة أخرى أعد تحميل الإعدادات قبل الحفظ");
    if (error?.code === "42501") throw new Error("إعدادات فواتير المبيعات يغيرها المالك");
    if (error) throw new Error("تعذر حفظ إعدادات حساب الديم أعد المحاولة");
    return stateSchema.parse(data);
  }, "تعذر حفظ إعدادات حساب الديم");
}

/** The stock display switch, stored beside the policy (migration 20261204140000) */
export async function readAldeemSalesDisplay() {
  return actionResult(async (): Promise<{ showStock: boolean }> => {
    const { client } = await readContext();
    const { data, error } = await client.rpc("aldeem_sales_display");
    if (error) throw new Error("تعذر تحميل إعدادات عرض الفاتورة");
    return { showStock: (data as { showStock?: boolean } | null)?.showStock === true };
  }, "تعذر تحميل إعدادات عرض الفاتورة");
}
export async function saveAldeemSalesDisplay(showStock: boolean) {
  return actionResult(async (): Promise<{ showStock: boolean }> => {
    const { client } = await context();
    const { data, error } = await client.rpc("aldeem_sales_display", { p_show_stock: z.boolean().parse(showStock) });
    if (error?.code === "42501") throw new Error("إعدادات فواتير المبيعات يغيرها المالك");
    if (error) throw new Error("تعذر حفظ إعداد عرض الرصيد");
    return { showStock: (data as { showStock?: boolean } | null)?.showStock === true };
  }, "تعذر حفظ إعداد عرض الرصيد");
}
/** Stock of the invoice items in the chosen warehouse, in each item's base unit */
export async function readAldeemInvoiceStock(itemIds: string[], warehouseId: string) {
  return actionResult(async (): Promise<Record<string, number>> => {
    const ids = z.array(z.uuid()).max(100).parse([...new Set(itemIds)]);
    const warehouse = z.uuid().parse(warehouseId);
    if (!ids.length) return {};
    const { client } = await readContext();
    const { data, error } = await client.rpc("aldeem_invoice_item_stock", { p_items: ids, p_warehouse: warehouse });
    if (error) throw new Error("تعذر قراءة رصيد المستودع");
    return Object.fromEntries(((data ?? []) as { itemId: string; quantity: number }[]).map(row => [row.itemId, Number(row.quantity)]));
  }, "تعذر قراءة رصيد المستودع");
}
