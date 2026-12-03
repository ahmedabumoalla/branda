"use server";

import { z } from "zod";
import { getBrandFinanceContext } from "@/lib/data/brand-finance";
import { actionResult } from "@/lib/platform/action-result";
import type { FinanceDocument } from "@/lib/finance/brand-finance";

export type AldeemSalesRow = FinanceDocument & { customer_name: string | null; customer_party_phone: string | null; grade: "paid" | "partial" | "unpaid" | "refunded" };
export type AldeemSalesRegister = {
  rows: AldeemSalesRow[]; more: boolean;
  summary: { count: number; total: number; paid: number; outstanding: number; refunded: number; pos: number; unpaid: number };
};
const filters = z.object({
  source: z.enum(["all", "pos", "finance"]), status: z.enum(["all", "paid", "partial", "unpaid", "refunded"]),
  search: z.string().trim().max(120), from: z.iso.date().nullable(), to: z.iso.date().nullable(), offset: z.number().int().min(0).max(10_000_000),
});

/** Sale invoices only, filtered, searched and totalled in the database (migration 20261204130000) */
export async function readAldeemSalesRegister(input: z.input<typeof filters>) {
  return actionResult(async (): Promise<AldeemSalesRegister> => {
    const f = filters.parse(input);
    const { cafe, client } = await getBrandFinanceContext("khayal-aldeem");
    if (cafe.slug !== "khayal-aldeem") throw new Error("هذه الصفحة متاحة لفريق الديم");
    const result = await client.rpc("aldeem_sales_register", { p_source: f.source, p_status: f.status, p_search: f.search, p_from: f.from, p_to: f.to, p_offset: f.offset });
    if (result.error) throw new Error(/[؀-ۿ]/.test(result.error.message ?? "") && (result.error.message ?? "").length < 200 ? result.error.message : "تعذر تحميل فواتير المبيعات");
    return result.data as AldeemSalesRegister;
  }, "تعذر تحميل فواتير المبيعات");
}
