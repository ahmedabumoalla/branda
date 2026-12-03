import type { PromotionBook, PromotionChoice } from "@/lib/aldeem/promotions";

export type CounterBinding = { id: string; number: string; name: string; center: string; deliveryEnabled: boolean };
export type PosTerminal = { id: string; name: string; bank: string; accountId: string; active: boolean };
export type SellerOperations = {
  sellers: { id: string; name: string; userId: string | null }[];
  sellerRequired: boolean; networkRequired: boolean; networks: Pick<PosTerminal, "id" | "name" | "bank">[];
};
export type PointConfiguration = {
  revision: number; counter: CounterBinding | null; employees: { id: string; name: string; code: string }[];
  assigned: string[]; networks: PosTerminal[]; accounts: { id: string; name: string }[];
};
export type SaleDirectory = {
  customer: import("./pos-directories").PosCheckoutDirectories["customer"];
  company: { id: string; name: string; phone?: string } | null;
};
export type PosEvent = { id: string; at: string; action: string; number: number | null; total: number | null; paid: number | null;
  method: string | null; seller: string | null; network: string | null; customer: string | null; account: string | null; directory?: SaleDirectory | null };
export type PromotionSettings = { book: PromotionBook; branches: PromotionChoice[]; counters: PromotionChoice[]; employees: PromotionChoice[]; products: PromotionChoice[] };
export type CheckoutQuote = { discount: number; bonus: number; signature: string; voucherError: string; labels: string[] };
