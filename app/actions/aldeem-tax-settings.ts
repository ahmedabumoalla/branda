"use server";

import { z } from "zod";
import { getBrandFinanceContext } from "@/lib/data/brand-finance";
import { executeBrandFinanceCommand } from "@/lib/data/brand-finance";
import { actionResult } from "@/lib/platform/action-result";

export type AldeemTaxStatus = {
  vatRate: number; taxInclusive: boolean; closedThrough: string | null;
  legalName: string | null; vatNumber: string; address: string; identifierType: string; identifier: string;
  missing: string[]; canEdit: boolean;
};

const SLUG = "khayal-aldeem";

/** Aldeem's tax readiness: the VAT rate from finance settings and the seller identity from Account Settings */
export async function readAldeemTaxStatusAction() {
  return actionResult(async () => {
    const { client, cafe } = await getBrandFinanceContext(SLUG);
    if (cafe.slug !== SLUG) throw new Error("هذه المساحة خاصة بحساب الديم");
    const { data, error } = await client.rpc("aldeem_tax_status", { p_cafe: cafe.id });
    if (error) throw new Error(error.message);
    return data as AldeemTaxStatus;
  }, "تعذر قراءة إعدادات الضريبة");
}

/** The rate and inclusive pricing are saved through the original finance settings operation (owner only, closed period kept) */
export async function saveAldeemVatAction(input: { vatRate: number; taxInclusive: boolean; closedThrough: string | null }, requestId: string) {
  return actionResult(async () => {
    const parsed = z.object({
      vatRate: z.number().min(0.01, "أدخل نسبة الضريبة").max(100),
      taxInclusive: z.boolean(),
      closedThrough: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
    }).strict().parse(input);
    const { cafe } = await getBrandFinanceContext(SLUG);
    if (cafe.slug !== SLUG || cafe.role !== "owner") throw new Error("تعديل الضريبة متاح لمالك الحساب");
    await executeBrandFinanceCommand({ operation: "settings", requestId: z.uuid().parse(requestId), payload: { vatRate: parsed.vatRate, taxInclusive: parsed.taxInclusive, closedThrough: parsed.closedThrough ?? "" } }, SLUG);
    return true;
  }, "تعذر حفظ نسبة الضريبة");
}
