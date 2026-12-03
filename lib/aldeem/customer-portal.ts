// Shapes returned by the Aldeem customer portal and points trail (migration 20261203140000_aldeem_customer_portal)
export type AldeemCustomerPortal = {
  brand: string; name: string | null; phone: string;
  points: { enabled: boolean; balance: number; value: number; earned: number; redeemed: number; nextExpiry: { at: string; points: number } | null };
  rules: { earnPerRiyal: number; minInvoice: number; pointValue: number; minRedeemPoints: number; maxRedeemPercent: number; expiryDays: number };
  invoices: { count: number; spent: number };
};
export type AldeemPointsKind = "earn" | "redeem" | "reverse" | "adjust";
export type AldeemCustomerLedger = {
  total: number;
  rows: { id: string; kind: AldeemPointsKind; points: number; amount: number; note: string; at: string; expiresAt: string | null; branch: string | null; document: string | null; number: number | null }[];
};
export type AldeemCustomerInvoices = {
  total: number;
  rows: { id: string; number: number; kind: "sale" | "refund"; at: string; total: number; tax: number; branch: string | null }[];
};
export type AldeemCustomerInvoice = {
  id: string; number: number; kind: "sale" | "refund"; at: string; subtotal: number; discount: number; tax: number; total: number; vatRate: number; taxInclusive: boolean;
  seller: { name: string; branch: string | null; taxNumber: string | null };
  points: { kind: AldeemPointsKind; points: number; amount: number }[];
  lines: { name: string; quantity: number; unit: string | null; price: number; net: number; tax: number; vatRate: number | null }[];
};
export type AldeemPointsTrail = {
  branches: { branch: string | null; name: string; earned: number | null; redeemed: number | null; redeemedValue: number | null; adjusted: number | null; customers: number }[];
  flows: { from: string | null; fromName: string; to: string | null; toName: string; points: number }[];
  outstanding: number;
};
export const POINTS_KIND_LABEL: Record<AldeemPointsKind, string> = { earn: "اكتساب", redeem: "استبدال", reverse: "تسوية مرتجع", adjust: "تعديل إداري" };
