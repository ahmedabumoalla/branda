"use server";

import { z } from "zod";
import { getBrandFinanceContext } from "@/lib/data/brand-finance";
import { actionResult } from "@/lib/platform/action-result";
import { invalidateFinanceViews } from "@/lib/performance/finance-route-invalidation";

export type AldeemInvoiceDraft = { id: string; revision: number; updatedAt: string; createdAt: string; partyId: string | null; customerName: string | null; note: string | null; lines: number; author: string; mine: boolean; quote: number | null };

const failure = (message: string, fallback: string) => /[؀-ۿ]/.test(message) && message.length < 200 ? message : fallback;

/** The open (not issued) invoice drafts of the Aldeem account: own drafts with «إضافة», every draft with «تعديل» or «حذف» (migration 20261210131000) */
export async function listAldeemInvoiceDrafts() {
  return actionResult(async () => {
    const { client, cafe } = await getBrandFinanceContext("khayal-aldeem");
    if (cafe.slug !== "khayal-aldeem") throw new Error("لا تملك صلاحية هذا الحساب");
    const { data, error } = await client.rpc("aldeem_invoice_drafts", { p_action: "list", p_id: null });
    if (error) throw new Error(failure(error.message, "تعذر تحميل المسودات أعد المحاولة"));
    return data as AldeemInvoiceDraft[];
  }, "تعذر تحميل المسودات أعد المحاولة");
}

/** Deletes a draft that was never issued; needs «حذف» on «فواتير المبيعات», the database checks it */
export async function deleteAldeemInvoiceDraft(id: string) {
  return actionResult(async () => {
    const { client, cafe } = await getBrandFinanceContext("khayal-aldeem");
    if (cafe.slug !== "khayal-aldeem") throw new Error("لا تملك صلاحية هذا الحساب");
    const { data, error } = await client.rpc("aldeem_invoice_drafts", { p_action: "delete", p_id: z.uuid().parse(id) });
    if (error) throw new Error(failure(error.message, "تعذر حذف المسودة أعد المحاولة"));
    invalidateFinanceViews("khayal-aldeem");
    return data as { id: string; quote: string | null };
  }, "تعذر حذف المسودة أعد المحاولة");
}
