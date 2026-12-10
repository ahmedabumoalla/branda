import type { FinanceAccount, FinanceDocument, FinanceParty, FinanceProduct, FinanceShift } from "@/lib/finance/brand-finance";
import type { PointsBalance, PointsSettings } from "@/lib/erp/points";

export type AldeemPoint = {
  id: string; revision: number; name: string; branchId: string; branch: string; employeeId: string; employee: string;
  warehouseId: string; cashAccountId: string; cardAccountId: string; enabled: boolean;
  sales: number; orders: number; cash: number; card: number; earned: number; redeemed: number;
  shift: FinanceShift | null;
};
export type AldeemPointInput = Pick<AldeemPoint, "id" | "revision" | "name" | "branchId" | "employeeId" | "warehouseId" | "cashAccountId" | "cardAccountId" | "enabled">;
export type AldeemPosRegister = {
  points: AldeemPoint[]; userId: string; canManage: boolean;
  branches: { id: string; name: string }[]; staff: { id: string; name: string }[];
  warehouses: { id: string; name: string }[]; accounts: FinanceAccount[];
};
export type AldeemPosContext = {
  point: AldeemPoint; products: (FinanceProduct & { catalogSource: "inventory"; sku: string; barcode: string; unitName: string; unitFactor: number; priceSource?: "point" | "branch" | "default"; pricingError?: string | null; imagePath?: string | null })[]; userId: string; shift: FinanceShift | null;
  settings: { vat_rate: number; tax_inclusive: boolean }; pointsSettings: PointsSettings;
  operations?: import("./pos-operations").SellerOperations;
  /** The signed-in seller's options from «تعريف البائعين»; null for the owner or a user outside the employee register */
  seller?: import("./seller-permissions").SellerDefinition | null;
  cashBalance: number;
};
/** A sale found for an exchange at the till (aldeem_pos_exchange_lookup) */
export type AldeemExchangeLine = { id: string; name: string; quantity: number; returned_quantity: number; unit_price: number; net: number; tax: number; returned_net: number; returned_tax: number; sku: string; barcode: string };
export type AldeemExchangeSale = { id: string; number: number; displayNumber: string; customerName: string; partyId: string | null; createdAt: string; total: number; outstanding: number; counter: string; otherCounter: boolean; lines: AldeemExchangeLine[] };
export type AldeemPosCustomer = FinanceParty & { points: PointsBalance };
export type AldeemCustomerAccount = {
  customer: FinanceParty; points: PointsBalance; documents: FinanceDocument[];
  entries: { id: string; kind: string; points: number; createdAt: string; note: string }[];
};
export const posMoney = (value: number) => Number(value || 0).toLocaleString("ar-SA", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export function localCustomerPhone(value: string) {
  const digits = value.replace(/[٠-٩]/g, c => String(c.charCodeAt(0) - 1632)).replace(/\D/g, "");
  return digits.replace(/^(?:00966|966)/, "0");
}
