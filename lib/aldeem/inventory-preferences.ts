import type { ScaleSettings } from "@/lib/aldeem/scale-barcode";

/** Every «إعدادات المخزون» option an Aldeem screen applies, as aldeem_inventory_preferences returns it (migration 20261209110000).
 *  A missing key keeps the option's default: stock requests on, the other switches off */
export type AldeemInventoryPreferences = ScaleSettings & {
  bundlesEnabled?: boolean; salesRequisitions?: boolean; showAvailableStock?: boolean; countByDate?: boolean; stockRequests?: boolean;
  advancedPricing?: boolean; displayUnit?: "base" | "buy" | "sale";
  itemFields?: { id: string; label: string; type?: string }[];
  defaultAdjustmentAccount?: { id: string; name: string; code?: string; kind?: string };
  /** The warehouse set for the signed-in employee in «مستودعات الموظفين», preselected on transfers and workshop orders */
  defaultWarehouse?: string;
  defaultBranch?: string;
};
