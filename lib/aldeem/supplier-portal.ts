// Aldeem supplier portal (migration 20261209200000_aldeem_supplier_portal): what a supplier reads on its own page
export const ALDEEM_SUPPLIER_LOGIN = "/aldeem/supplier/login";

export type SupplierPortalInvoice = { id: string; number: string; at: string; subtotal: number; discount: number; tax: number; total: number; paid: number };
export type SupplierPortalReturn = { id: string; number: string; at: string; tax: number; total: number; invoice: string | null };
export type SupplierPortalPayment = { id: string; number: string; at: string; kind: string; total: number };
export type SupplierPortalOrder = { id: string; number: string; date: string; dueDate: string | null; status: "approved" | "converted" | "posted"; lines: number; total: number };
export type SupplierPortalItem = { name: string; sku: string | null; unit: string; supplierSku: string; lastPrice: number | null };
export type SupplierPortalDiscount = {
  number: number; name: string; kind: "supplier" | "branch_supplier"; branch: string | null; scope: "all" | "flavor" | "weight" | "items"; scopeValue: string;
  items: number; mode: "percent" | "amount"; value: number; startsOn: string | null; endsOn: string | null; live: boolean;
};
export type SupplierPortal = {
  brand: { name: string; slug: string };
  supplier: { name: string; taxNumber: string; phone: string; email: string; commercialRegistration: string };
  balance: number;
  invoices: SupplierPortalInvoice[]; returns: SupplierPortalReturn[]; payments: SupplierPortalPayment[]; orders: SupplierPortalOrder[];
  items: SupplierPortalItem[]; discounts: SupplierPortalDiscount[];
};
export type SupplierPortalStatementLine = { id: string; at: string; kind: string | null; number: string | null; debit: number; credit: number; balance: number };
export type SupplierPortalDocument = {
  id: string; kind: "purchase" | "refund"; number: string; at: string; subtotal: number; discount: number; tax: number; total: number; paid: number;
  lines: { name: string; quantity: number; unit: string | null; price: number; net: number; tax: number }[];
};
export type SupplierPortalOrderDetail = {
  id: string; number: string; date: string; dueDate: string | null; status: SupplierPortalOrder["status"]; terms: string; total: number;
  lines: { name: string; unit: string; quantity: number; price: number; discount: number; discountType: "amount" | "percent"; taxRate: number; total: number }[];
};
/** The sign-in a supplier record carries, as its owner sees it */
export type SupplierPortalState = { enabled: boolean; email: string | null; updatedAt: string | null; supplierActive: boolean };

export const SUPPLIER_ORDER_STATUS: Record<SupplierPortalOrder["status"], { label: string; tone: "gold" | "green" | "muted" }> = {
  approved: { label: "معتمد بانتظار التوريد", tone: "gold" }, converted: { label: "تحول إلى فاتورة", tone: "green" }, posted: { label: "مرحّل", tone: "green" },
};
export const SUPPLIER_PAYMENT_KIND: Record<string, string> = { settlement: "سداد فاتورة", expense: "سند صرف", purchase: "فاتورة مشتريات", refund: "مرتجع مشتريات", journal: "قيد" };
