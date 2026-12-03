"use server";

import { z } from "zod";
import { getBrandFinanceContext } from "@/lib/data/brand-finance";
import { actionResult } from "@/lib/platform/action-result";

/** Aldeem customers saved by the «إدارة العملاء» create or update tick (migration 20261203280000_aldeem_customer_save) */
export async function saveAldeemCustomerAction(payload: unknown, requestId: string) {
  return actionResult(async () => {
    const { client, cafe } = await getBrandFinanceContext("khayal-aldeem");
    if (cafe.slug !== "khayal-aldeem") throw new Error("لا تملك صلاحية هذا الحساب");
    const parsed = z.record(z.string().max(80), z.unknown()).parse(payload);
    const { data, error } = await client.rpc("aldeem_customer_save", { p_payload: parsed, p_request: z.uuid().parse(requestId) });
    if (error) throw new Error(/[؀-ۿ]/.test(error.message) && error.message.length < 200 ? error.message : "تعذر حفظ العميل");
    return data as Record<string, unknown>;
  }, "تعذر حفظ العميل");
}
