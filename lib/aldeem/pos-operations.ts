import type { PromotionBook, PromotionChoice } from "@/lib/aldeem/promotions";

export type CounterBinding = { id: string; number: string; name: string; center: string; deliveryEnabled: boolean };
export type PosTerminal = { id: string; name: string; bank: string; accountId: string; active: boolean };
export type SellerOperations = {
  sellers: { id: string; name: string; userId: string | null }[];
  sellerRequired: boolean; networkRequired: boolean; networks: Pick<PosTerminal, "id" | "name" | "bank">[];
  /** The bound counter's default payment from «تعريف الكاونترات», empty when the seller's options decide */
  defaultSale?: "" | "نقدي" | "شبكة";
  /** The bound counter from «تعريف الكاونترات» and the options the till applies, absent when the point has no counter */
  counter?: CounterOptions & { number: string; name: string } | null;
};
/** Counter options the till, the receipt and the database apply (migration 20261209120000) */
export type CounterOptions = {
  device: string; salesMessage: string; returnMessage: string;
  receipts: boolean; payments: boolean; exchangeVoucher: boolean; cashReturns: boolean; printMain: boolean; lostSales: boolean; customerDisplay: boolean;
};
/** A counter definition kept in the Aldeem account (aldeem_pos_counters) */
export type AccountCounter = {
  id: string; revision: number; number: string; name: string; center: string;
  type: "مبيعات" | "مرتجعات" | "مبيعات ومرتجعات"; deliveryCompanies: boolean; defaultSale: "" | "نقدي" | "شبكة";
  pointId: string | null; pointName: string | null;
} & CounterOptions;
export type CounterRegister = {
  canEdit: boolean; userId: string; counters: AccountCounter[]; branches: { id: string; name: string }[];
  points: { id: string; name: string; branchId: string; branch: string; enabled: boolean }[];
};
export type PointConfiguration = {
  revision: number; counter: CounterBinding | null; employees: { id: string; name: string; code: string }[];
  assigned: string[]; networks: PosTerminal[]; accounts: { id: string; name: string }[];
};
export type SaleDirectory = {
  customer: import("./pos-directories").PosCheckoutDirectories["customer"];
  company: { id: string; name: string; phone?: string } | null;
};
export type PosEvent = { id: string; at: string; action: string; number: number | null; /** The account tax invoice or return number (migration 20261209120000) */ display_number?: string | null; total: number | null; paid: number | null;
  method: string | null; seller: string | null; network: string | null; customer: string | null; account: string | null; directory?: SaleDirectory | null; item?: string | null };
export type PromotionSettings = { book: PromotionBook; branches: PromotionChoice[]; counters: PromotionChoice[]; employees: PromotionChoice[]; products: PromotionChoice[] };
export type CheckoutQuote = { discount: number; bonus: number; signature: string; voucherError: string; labels: string[] };
