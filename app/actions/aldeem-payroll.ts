"use server";
// Aldeem payroll: the run bank file data and the account's email switch. The database checks each call: the payroll page's
// view tick for the bank file, the update tick of «قوالب الرواتب» (or the owner) for the switch
import { z } from "zod";
import { actionResult } from "@/lib/platform/action-result";
import { getBrandFinanceContext } from "@/lib/data/brand-finance";
import type { PayrollBankData } from "@/lib/export/aldeem-payroll-bank-file";

function failure(error: { code?: string; message?: string } | null) {
  if (!error) return;
  if (error.message && /[؀-ۿ]/.test(error.message) && error.message.length < 300) throw new Error(error.message);
  if (error.code === "42501") throw new Error("هذه الصفحة أو هذا الزر ليس ضمن صلاحياتك");
  throw new Error("تعذر تجهيز البيانات أعد المحاولة");
}

export async function readAldeemPayrollBankFile(slug: string, runId: string, download: boolean) {
  return actionResult(async () => {
    if (!z.uuid().safeParse(runId).success) throw new Error("مسير الرواتب غير صالح");
    const { client, cafe } = await getBrandFinanceContext(slug);
    if (cafe.slug !== "khayal-aldeem") throw new Error("ملف البنك غير متاح لهذا الحساب");
    const r = await client.rpc("aldeem_payroll_bank_file", { p_cafe: cafe.id, p_run: runId, p_download: download === true });
    failure(r.error);
    return r.data as PayrollBankData;
  }, "تعذر تجهيز ملف البنك");
}

export async function setAldeemEmailDelivery(slug: string, enabled: boolean) {
  return actionResult(async () => {
    if (typeof enabled !== "boolean") throw new Error("راجع الإعداد");
    const { client, cafe } = await getBrandFinanceContext(slug);
    if (cafe.slug !== "khayal-aldeem") throw new Error("هذا الإعداد غير متاح لهذا الحساب");
    const r = await client.rpc("aldeem_email_delivery_set", { p_cafe: cafe.id, p_enabled: enabled });
    failure(r.error);
    return { enabled: r.data === true };
  }, "تعذر حفظ إعداد البريد");
}
