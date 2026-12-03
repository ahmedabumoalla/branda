export type PromotionKind = "voucher" | "discount" | "promotion" | "bonus" | "general";
export type PromotionRule = {
  id: string; revision: number; kind: PromotionKind; name: string; enabled: boolean;
  branch: string; counterId: string; sellerId: string; groupId: string; sku: string;
  code: string; mode: "fixed" | "percent"; value: number; minimum: number; quantity: number;
  from: string; until: string;
};
export type PromotionGroup = { id: string; revision: number; name: string; skus: string[] };
export type PromotionEntry = {
  id: string; saleId: string; day: string; branch: string; sellerId: string; counterId: string;
  offerId: string; voucherId: string; bonusId: string; offerAmount: number; voucherAmount: number; bonus: number;
};
export type PromotionBook = { rules: PromotionRule[]; groups: PromotionGroup[]; entries: PromotionEntry[] };
export type PromotionChange = { kind: "rule"; value: PromotionRule } | { kind: "group"; value: PromotionGroup };
export type PromotionChoice = { id: string; name: string };
export type PromotionInput = {
  branch: string; counterId: string; sellerId: string; customerId?: string; day: string; voucherCode?: string;
  lines: readonly { sku: string; qty: number; price: number }[];
};
export const emptyPromoBook = (): PromotionBook => ({ rules: [], groups: [], entries: [] });
export const blankPromotion = (kind: PromotionKind): PromotionRule => ({
  id: "", revision: 0, kind, name: "", enabled: true, branch: "", counterId: "", sellerId: "", groupId: "", sku: "",
  code: "", mode: ["voucher","general","bonus"].includes(kind) ? "fixed" : "percent", value: 0, minimum: 0, quantity: 1, from: "", until: "",
});
