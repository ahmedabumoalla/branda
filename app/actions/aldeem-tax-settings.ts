"use server";

import { z } from "zod";
import { getBrandFinanceContext } from "@/lib/data/brand-finance";
import { executeBrandFinanceCommand } from "@/lib/data/brand-finance";
import { actionResult } from "@/lib/platform/action-result";
import { aldeemTaxIdentityFields, aldeemTaxIdentityIssues, type AldeemTaxIdentity } from "@/lib/aldeem/tax-identity";

export type AldeemTaxStatus = {
  vatRate: number; taxInclusive: boolean; closedThrough: string | null;
  legalName: string | null; vatNumber: string; address: string; identifierType: string; identifier: string;
  building: string; street: string; secondary: string; district: string; city: string; postal: string; shortAddress: string; revision: number;
  missing: string[]; canEdit: boolean; canEditIdentity: boolean;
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

/** The VAT number, seller identifier and national address, saved into the central account settings by aldeem_tax_identity_save:
 *  the owner, a platform admin in maintenance, or Aldeem staff with the config-taxes update tick (checked in the database) */
export async function saveAldeemTaxIdentityAction(input: AldeemTaxIdentity & { revision: number }, requestId: string) {
  return actionResult(async () => {
    const revision = z.number().int().min(0).parse(input.revision);
    const values = Object.fromEntries(aldeemTaxIdentityFields.map(key => [key, z.string().max(200).parse(input[key]).trim()])) as AldeemTaxIdentity;
    const issue = Object.values(aldeemTaxIdentityIssues(values))[0];
    if (issue) throw new Error(issue);
    const { client, cafe } = await getBrandFinanceContext(SLUG);
    if (cafe.slug !== SLUG) throw new Error("هذه المساحة خاصة بحساب الديم");
    const { data, error } = await client.rpc("aldeem_tax_identity_save", { p_cafe: cafe.id, p_data: { ...values, revision }, p_request: z.uuid().parse(requestId) });
    if (error) throw new Error(error.message);
    return data as { revision: number; missing: string[] };
  }, "تعذر حفظ بيانات الضريبة");
}
