"use server";

import { z } from "zod";
import { getBrandFinanceContext } from "@/lib/data/brand-finance";
import { canFinance } from "@/lib/finance/permissions";
import { actionResult } from "@/lib/platform/action-result";
import type { PeriodSales } from "@/lib/finance/period-sales";

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

/** «تقارير الورديات»: every sale and return of the brand in a period, across all shifts (user's word of 2026-12-08) */
export async function readPeriodSalesAction(input: { from: string; to: string; offset?: number }) {
  return actionResult(async () => {
    const { from, to, offset } = z.object({ from: day, to: day, offset: z.number().int().min(0).max(100000).default(0) }).parse(input);
    if (to < from) throw new Error("تاريخ النهاية قبل تاريخ البداية");
    const { client, cafe } = await getBrandFinanceContext();
    if (!canFinance(cafe.role, "shifts_read")) throw new Error("لا تملك صلاحية عرض تقارير الورديات");
    const { data, error } = await client.rpc("brand_finance_period_sales", { p_cafe_id: cafe.id, p_from: from, p_to: to, p_offset: offset });
    if (error || !data) throw new Error(error?.message.includes("Invalid period") ? "اختر فترة لا تزيد على سنة" : "تعذر تحميل التقرير أعد المحاولة");
    return data as PeriodSales;
  }, "تعذر تحميل التقرير");
}
