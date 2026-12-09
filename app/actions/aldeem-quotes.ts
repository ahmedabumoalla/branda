"use server";

import { z } from "zod";
import { getBrandFinanceContext } from "@/lib/data/brand-finance";
import { actionResult } from "@/lib/platform/action-result";
import { ALDEEM_INVOICE_VAT_RATE } from "@/lib/finance/aldeem-sales-policy";

/** Explicit editor intent only: no full finance snapshot, accounts or catalog in the response. */
export async function getAldeemQuoteDefaults() {
  return actionResult(async () => {
    const { client, cafe } = await getBrandFinanceContext("khayal-aldeem");
    if (cafe.slug !== "khayal-aldeem" || cafe.role !== "owner") throw new Error("لا تملك صلاحية إدارة عروض الديم");
    // Every Aldeem sale is a tax invoice at the Saudi rate, so a quote is priced the same way
    const options = await client.rpc("aldeem_invoice_payment_options", { p_cafe_id: cafe.id });
    if (options.error) throw new Error("تعذر قراءة مستودعات العرض وإعدادات الضريبة أعد المحاولة");
    const parsed = z.object({
      warehouses: z.array(z.object({ id: z.uuid(), name: z.string(), active: z.boolean() })),
      settings: z.object({ tax_inclusive: z.boolean() }),
    }).parse(options.data);
    return { brand: cafe.name, warehouses: parsed.warehouses.filter(warehouse => warehouse.active), taxRate: ALDEEM_INVOICE_VAT_RATE, taxInclusive: parsed.settings.tax_inclusive };
  }, "تعذر تجهيز خيارات عرض السعر");
}
