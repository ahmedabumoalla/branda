"use server";

import { z } from "zod";
import { getBrandFinanceContext } from "@/lib/data/brand-finance";
import { getMenuDiscount } from "@/lib/data/menu-discount";
import { actionResult } from "@/lib/platform/action-result";
import { invalidateFinanceViews } from "@/lib/performance/finance-route-invalidation";

export type DiscountSettings = { enabled: boolean; scope: "all" | "hospital"; percent: number; updatedAt: string | null };
const settingsSchema = z.object({ enabled: z.boolean(), scope: z.enum(["all", "hospital"]), percent: z.coerce.number(), updatedAt: z.string().nullable() });
const inputSchema = z.object({
  enabled: z.boolean(), scope: z.enum(["all", "hospital"]),
  percent: z.number().finite().gt(0, "نسبة الخصم من 1 إلى 100").max(100, "نسبة الخصم من 1 إلى 100").refine(value => Math.abs(value * 100 - Math.round(value * 100)) < 0.000001, "نسبة الخصم بحد أقصى منزلتين عشريتين"),
}).strict();

async function managerContext(slug: string) {
  const context = await getBrandFinanceContext(slug);
  if (context.cafe.role !== "owner" && context.cafe.role !== "manager") throw new Error("الخصومات متاحة للمالك والمدير");
  return context;
}

export async function readDiscountSettingsAction(slug: string) {
  return actionResult(async () => {
    const { client, cafe } = await managerContext(slug);
    const { data, error } = await client.rpc("brand_discount_settings", { p_cafe: cafe.id, p_action: "read", p_payload: {} });
    if (error) throw new Error("تعذر تحميل الخصومات أعد المحاولة");
    return settingsSchema.parse(data) as DiscountSettings;
  }, "تعذر تحميل الخصومات");
}

export async function saveDiscountSettingsAction(slug: string, input: unknown) {
  return actionResult(async () => {
    const parsed = inputSchema.parse(input);
    const { client, cafe } = await managerContext(slug);
    const { data, error } = await client.rpc("brand_discount_settings", { p_cafe: cafe.id, p_action: "save", p_payload: parsed });
    if (error) throw new Error(error.message.includes("DISCOUNT_INVALID") ? "راجع نسبة الخصم ونوعه" : "تعذر حفظ الخصم أعد المحاولة");
    invalidateFinanceViews(slug);
    return settingsSchema.parse(data) as DiscountSettings;
  }, "تعذر حفظ الخصم");
}

/** For the cashier: the discount that applies to every sale right now, if any */
export async function readActiveDiscountAction(slug: string) {
  return actionResult(async () => {
    const { cafe } = await getBrandFinanceContext(slug);
    return getMenuDiscount(cafe.id);
  }, "تعذر قراءة الخصم");
}
