"use server";

import { getBrandFinanceContext } from "@/lib/data/brand-finance";
import { actionResult } from "@/lib/platform/action-result";
import type { AldeemInventoryPreferences } from "@/lib/aldeem/inventory-preferences";

/** The options of «إعدادات المخزون» that the Aldeem cashier, sales invoice, warehouses and item card apply (migration 20261209110000).
 *  Any member of the account reads them; the values hold no prices or balances */
export async function readAldeemInventoryPreferences() {
  return actionResult(async (): Promise<AldeemInventoryPreferences> => {
    const { cafe, client } = await getBrandFinanceContext("khayal-aldeem");
    if (cafe.slug !== "khayal-aldeem") throw new Error("هذه الإعدادات متاحة لحساب الديم");
    const { data, error } = await client.rpc("aldeem_inventory_preferences", { p_cafe: cafe.id });
    if (error || !data || typeof data !== "object") throw new Error("تعذر قراءة إعدادات الباركود");
    const value = data as Record<string, unknown>;
    const flag = (key: string) => typeof value[key] === "boolean" ? value[key] as boolean : undefined;
    const amount = (key: string) => typeof value[key] === "number" && Number.isFinite(value[key]) ? value[key] as number : undefined;
    return {
      embeddedBarcode: flag("embeddedBarcode"), barcodeMerge: flag("barcodeMerge"), multiUnits: flag("multiUnits"),
      barcodePattern: typeof value.barcodePattern === "string" ? value.barcodePattern : undefined,
      barcodeFormat: typeof value.barcodeFormat === "string" ? value.barcodeFormat : undefined,
      barcodeWeightDivisor: amount("barcodeWeightDivisor"), barcodePriceDivisor: amount("barcodePriceDivisor"),
      bundlesEnabled: flag("bundlesEnabled"), salesRequisitions: flag("salesRequisitions"), showAvailableStock: flag("showAvailableStock"),
      countByDate: flag("countByDate"), stockRequests: flag("stockRequests"), advancedPricing: flag("advancedPricing"),
      displayUnit: value.displayUnit === "buy" || value.displayUnit === "sale" || value.displayUnit === "base" ? value.displayUnit : undefined,
      itemFields: Array.isArray(value.itemFields) ? (value.itemFields as unknown[]).filter((field): field is { id: string; label: string; type?: string } =>
        !!field && typeof field === "object" && typeof (field as { id?: unknown }).id === "string" && typeof (field as { label?: unknown }).label === "string") : undefined,
      defaultAdjustmentAccount: value.defaultAdjustmentAccount && typeof value.defaultAdjustmentAccount === "object" && typeof (value.defaultAdjustmentAccount as { id?: unknown }).id === "string"
        ? value.defaultAdjustmentAccount as { id: string; name: string; code?: string; kind?: string } : undefined,
      defaultWarehouse: typeof value.defaultWarehouse === "string" ? value.defaultWarehouse : undefined,
      defaultBranch: typeof value.defaultBranch === "string" ? value.defaultBranch : undefined,
    };
  }, "تعذر قراءة إعدادات الباركود");
}
