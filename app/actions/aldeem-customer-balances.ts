"use server";

import { z } from "zod";
import { getBrandFinanceContext } from "@/lib/data/brand-finance";
import { actionResult } from "@/lib/platform/action-result";

export type AldeemBalanceRow = { id: string; name: string; phone: string; code: string; balance: number; enabled: boolean; limit: number; days: number; available: number; overdue: boolean; lastSale: string | null };
export type AldeemBalances = { rows: AldeemBalanceRow[]; more: boolean; summary: { customers: number; due: number; dueCustomers: number; advance: number; overdue: number; overdueAmount: number } };

/** «أرصدة العملاء»: each customer's receivable from the ledger with credit limit and overdue state (migration 20261204170000) */
export async function readAldeemCustomerBalances(input: { query: string; filter: "all" | "due" | "credit" | "overdue"; offset: number }) {
  return actionResult(async (): Promise<AldeemBalances> => {
    const f = z.object({ query: z.string().trim().max(100), filter: z.enum(["all", "due", "credit", "overdue"]), offset: z.number().int().min(0).max(1_000_000) }).parse(input);
    const { client, cafe } = await getBrandFinanceContext("khayal-aldeem");
    if (cafe.slug !== "khayal-aldeem") throw new Error("هذه الصفحة متاحة لفريق الديم");
    const { data, error } = await client.rpc("aldeem_customer_balances", { p_query: f.query, p_filter: f.filter, p_offset: f.offset });
    if (error) throw new Error(/[؀-ۿ]/.test(error.message ?? "") && (error.message ?? "").length < 200 ? error.message : "تعذر تحميل أرصدة العملاء");
    return data as AldeemBalances;
  }, "تعذر تحميل أرصدة العملاء");
}
