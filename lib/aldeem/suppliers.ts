// Aldeem suppliers and discounts (migration 20261203210000_aldeem_suppliers_discounts)
export type SupplierRow = { id: string; name: string; phone: string | null; taxNumber: string | null; active: boolean; archived?: boolean; balance: number; lastPurchase: string | null };
/** archive and remove: update and delete that the employee may do without his manager's approval (migration 20261210112800) */
export type SupplierCan = { create: boolean; update: boolean; delete: boolean; pay: boolean; discounts: boolean; archive?: boolean; remove?: boolean };
export type SupplierList = { rows: SupplierRow[]; total: number; archivedTotal?: number; can: SupplierCan };
export type SupplierProfile = {
  supplier: Record<string, unknown> & { id: string; name: string; phone: string; email: string; taxNumber: string; active: boolean; revision: number };
  balance: number;
  /** Archived suppliers are hidden from every picker; deletable when no document, entry, discount or family file holds it */
  archived?: boolean; family?: boolean; deletable?: boolean;
  purchases: { count: number; total: number; last: string | null };
  returns: { count: number; total: number };
};
export type SupplierStatementLine = { id: string; at: string; document: string | null; number: number | null; displayNumber?: string | null; kind: string | null; account: string; memo: string; debit: number; credit: number; balance: number };
/** An unpaid purchase invoice of the supplier, oldest first, that a payment can settle */
export type SupplierOpenInvoice = { id: string; number: number; displayNumber?: string | null; at: string; total: number; outstanding: number };
export type SupplierDocument = { id: string; kind: string; number: number; displayNumber?: string | null; at: string; total: number; paid: number; tax: number };
export type SupplierItem = { item: string; name: string; sku: string | null; unit: string; supplierSku: string; lastPrice: number | null; isDefault: boolean; note: string; flavor: string | null; weight: string | null };
export type SupplierItems = { items: SupplierItem[]; warehouses: { item: string; name: string; warehouse: string }[] };

export type DiscountKind = "supplier" | "branch" | "branch_staff" | "branch_supplier";
export type DiscountScope = "all" | "flavor" | "weight" | "items";
export const DISCOUNT_KIND: Record<DiscountKind, { label: string; hint: string }> = {
  supplier: { label: "خصم مورد", hint: "على فواتير المشتريات من المورد" },
  branch_supplier: { label: "خصم موردي الفرع", hint: "على مشتريات الفرع من موردين" },
  branch: { label: "خصم الفرع", hint: "على مبيعات الكاشير في الفرع" },
  branch_staff: { label: "خصم موظفي الفرع", hint: "على مشتريات موظفي الفرع من الكاشير" },
};
export const DISCOUNT_SCOPE: Record<DiscountScope, string> = { all: "كل الأصناف", flavor: "نكهة محددة", weight: "وزن محدد", items: "أصناف مختارة" };
export type DiscountRow = {
  id: string; number: number; name: string; kind: DiscountKind; supplierId: string | null; supplier: string | null; branchId: string | null; branch: string | null;
  scope: DiscountScope; scopeValue: string; itemIds: string[]; itemNames: string[]; mode: "percent" | "amount"; value: number;
  startsOn: string | null; endsOn: string | null; active: boolean; note: string; revision: number; createdBy: string; mine: boolean;
  approved: boolean; approvedBy: string | null; approvedAt: string | null; live: boolean; used: { count: number; amount: number };
};
export type DiscountCan = { create: boolean; update: boolean; delete: boolean; approve: boolean; owner: boolean };
export type DiscountList = { rows: DiscountRow[]; can: DiscountCan };
export type DiscountOptions = { suppliers: { id: string; name: string }[]; branches: { id: string; name: string }[]; flavors: string[]; weights: string[] };
export type DiscountItemOption = { id: string; name: string; sku: string | null; barcode: string | null };
export type PurchaseDiscountQuote = { item: string; discountId: string; name: string; mode: "percent" | "amount"; value: number; kind: DiscountKind };
export type PosDiscountQuote = { discount: number; discountId?: string; name?: string; kind?: DiscountKind; label?: string; signature: string };
