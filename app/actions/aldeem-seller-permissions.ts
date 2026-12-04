"use server";

import { z } from "zod";
import { getBrandFinanceContext } from "@/lib/data/brand-finance";
import { actionResult } from "@/lib/platform/action-result";
import type { SellerDefinition } from "@/lib/aldeem/seller-permissions";

async function client() {
  const { client, cafe } = await getBrandFinanceContext("khayal-aldeem");
  if (cafe.slug !== "khayal-aldeem") throw new Error("هذه الإعدادات متاحة لفريق الديم");
  return client;
}
const arabic = (message: string | undefined, fallback: string) => message && /[؀-ۿ]/.test(message) && message.length < 300 ? message : fallback;

export async function readAldeemSellerPermissions(employeeId: string) {
  return actionResult(async (): Promise<SellerDefinition> => {
    const { data, error } = await (await client()).rpc("aldeem_seller_permissions_read", { p_employee: z.uuid().parse(employeeId) });
    if (error) throw new Error(arabic(error.message, "تعذر قراءة تعريف البائع"));
    return data as SellerDefinition;
  }, "تعذر قراءة تعريف البائع");
}

export async function saveAldeemSellerPermissions(employeeId: string, flags: string[], choices: Record<string, string>, limits: Record<string, string>, revision: number) {
  return actionResult(async (): Promise<SellerDefinition> => {
    const input = z.object({
      employee: z.uuid(), flags: z.array(z.string().max(80)).max(60),
      choices: z.record(z.string().max(60), z.string().max(60)), limits: z.record(z.string().max(20), z.string().max(20)), revision: z.number().int().min(0),
    }).parse({ employee: employeeId, flags, choices: Object.fromEntries(Object.entries(choices).filter(([, value]) => value)), limits, revision });
    const { data, error } = await (await client()).rpc("aldeem_seller_permissions_save", { p_employee: input.employee, p_flags: input.flags, p_choices: input.choices, p_limits: input.limits, p_revision: input.revision });
    if (error) throw new Error(arabic(error.message, "تعذر حفظ تعريف البائع"));
    return data as SellerDefinition;
  }, "تعذر حفظ تعريف البائع");
}
