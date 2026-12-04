/** A seller's options from «تعريف البائعين», as the database returns them (migration 20261204180000) */
export type SellerDefinition = { flags: string[]; choices: Record<string, string>; limits: Record<string, string>; revision: number; saved: boolean };

/** No definition means the owner or someone outside the employee register: nothing is restricted */
export function sellerCan(seller: SellerDefinition | null | undefined, flag: string) {
  return !seller || seller.flags.includes(flag);
}
export function sellerChoice(seller: SellerDefinition | null | undefined, label: string) {
  return seller?.choices[label] ?? "";
}
export function sellerDiscountCap(seller: SellerDefinition | null | undefined) {
  const raw = (seller?.limits.percent ?? "").trim();
  return /^\d{1,3}(\.\d{1,2})?$/.test(raw) ? Number(raw) : null;
}
