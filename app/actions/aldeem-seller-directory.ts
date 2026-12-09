"use server";

import { z } from "zod";
import { getBrandFinanceContext } from "@/lib/data/brand-finance";
import { actionResult } from "@/lib/platform/action-result";

type SellerEmployee = { id: string; code: string; name: string; branch: string; phone: string };

/** The account's active employees by employee ID for POS seller definitions, read by the POS settings ticks rather than the HR page */
export async function readAldeemSellerEmployees(page: number) {
  return actionResult(async () => {
    const { client, cafe } = await getBrandFinanceContext("khayal-aldeem");
    if (cafe.slug !== "khayal-aldeem") throw new Error("حساب الديم غير متاح");
    const { data, error } = await client.rpc("aldeem_seller_directory", { p_page: z.number().int().min(1).max(100000).parse(page) });
    if (error) throw new Error(error.message && /[؀-ۿ]/u.test(error.message) && error.message.length < 300 ? error.message : "تعذر تحميل سجل الموظفين");
    const result = data as { total?: number; employees?: SellerEmployee[] } | null;
    return {
      total: Number(result?.total ?? 0),
      employees: (result?.employees ?? []).map(employee => ({
        id: employee.id, code: employee.code ?? "", name: employee.name ?? "", branch: employee.branch ?? "", phone: employee.phone ?? "",
      })),
    };
  }, "تعذر تحميل سجل الموظفين");
}
