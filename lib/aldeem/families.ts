// Aldeem productive families (migration 20261203220000_aldeem_productive_families): receipts and returns move stock through the
// Aldeem warehouse posting path, the family is owed on supplier payables 2000, settlements are approved then paid by another person
export type FamilyMode = "cash" | "after_sale";
export const FAMILY_MODES: Record<FamilyMode, string> = { after_sale: "الدفع بعد البيع", cash: "الدفع عند الاستلام" };
export const SETTLEMENT_STATUS: Record<"approved" | "paid" | "cancelled", { label: string; tone: "gold" | "green" | "muted" }> = {
  approved: { label: "معتمدة بانتظار السداد", tone: "gold" }, paid: { label: "مسددة", tone: "green" }, cancelled: { label: "ملغاة", tone: "muted" },
};

export type FamilyProfile = { ownerName?: string; phone?: string; nationalId?: string; licenseNumber?: string; licenseExpiry?: string; city?: string; iban?: string; bankName?: string; defaultMode?: FamilyMode; note?: string };
export type FamilyRow = { id: string; number: number; name: string; phone: string; active: boolean; city: string | null; mode: FamilyMode; items: number; received: number; owed: number; approvedUnpaid: number; lastReceipt: string | null };
export type FamilyProduct = { id: string; name: string; sku: string | null; barcode: string | null; unit: string; active: boolean; flavor: string | null; cost: number | null; price: number | null; received: number; returned: number; sold: number; stock: { warehouse: string; quantity: number }[] };
export type FamilyLine = { item: string; name: string; unit: string; quantity: number; cost?: number; value: number; doc: string | null };
export type FamilyReceipt = { id: string; number: number; at: string; mode: FamilyMode; total: number; note: string; warehouse: string; branch: string | null; by: string; lines: FamilyLine[] | null };
export type FamilyReturn = { id: string; number: number; at: string; total: number; reason: string; warehouse: string; by: string; lines: FamilyLine[] | null };
export type FamilySettlement = { id: string; number: number; amount: number; status: "approved" | "paid" | "cancelled"; note: string; revision: number; approvedAt: string; approvedBy: string; paidAt: string | null; paidBy: string | null; account: string | null; financeId: string | null; receipt: number | null };
export type FamilyStatementLine = { at: string; document: string; documents?: string[]; number: number; kind: string; note: string; debit: number; credit: number; balance: number };
export type FamilySalesRow = { branch: string; item: string; quantity: number; value: number };
export type FamilyDetail = {
  id: string; number: number; revision: number; active: boolean; name: string; phone: string; profile: FamilyProfile; owed: number | null; approvedUnpaid: number | null;
  items: FamilyProduct[]; receipts: FamilyReceipt[]; returns: FamilyReturn[]; settlements: FamilySettlement[]; statement: FamilyStatementLine[];
  sales: FamilySalesRow[]; from: string; to: string;
};
export type FamilyPortal = FamilyDetail & { brand: { name: string; slug: string } };
export type FamilyOptions = {
  warehouses: { id: string; name: string; branch: string | null; receipt: boolean; issue: boolean }[];
  families: { id: string; name: string; mode: FamilyMode; items: { id: string; name: string; sku: string | null; barcode: string | null; unit: string; cost: number | null }[] }[];
  accounts: { id: string; name: string; code: string; kind: string; balance?: number | null }[];
  can: { receive: boolean; return: boolean; approve: boolean; pay: boolean; create: boolean; update: boolean; delete: boolean; approveCounter: boolean; owner: boolean };
};
export type FamilyReceiptRow = { id: string; number: number; at: string; family: string; familyId: string; warehouse: string; branch: string | null; mode: FamilyMode; total: number; by: string; lines: number };
export type FamilyReturnRow = { id: string; number: number; at: string; family: string; familyId: string; warehouse: string; reason: string; total: number; by: string; lines: number };
export type FamilySettlementRow = { id: string; number: number; family: string; familyId: string; amount: number; status: "approved" | "paid" | "cancelled"; note: string; revision: number; approvedAt: string; approvedBy: string; paidAt: string | null; paidBy: string | null; mine: boolean; financeId: string | null; account: string | null };
export type FamilySalesReport = { from: string; to: string; rows: { family: string; familyId: string; rows: FamilySalesRow[] }[] };
/** A productive family's goods recorded at the counter without prices, waiting for approval (2026-12-05) */
export type CounterOptions = { families: { id: string; name: string; items: { id: string; name: string; sku: string | null; barcode: string | null; unit: string }[] }[] };
export type CounterReceipt = {
  id: string; number: number; at: string; status: "pending" | "approved" | "rejected"; familyId: string; family: string; mode: FamilyMode;
  warehouseId: string; warehouse: string; note: string; reason: string | null; receiptId: string | null; by: string; mine: boolean;
  lines: { item: string; name: string; unit: string; quantity: number; cost: number | null }[];
};
export type FamilyAction = "family" | "delete_family" | "item" | "item_update" | "unlink" | "receive" | "return" | "settle" | "pay" | "cancel_settlement" | "reverse_payment";

export const familyMoney = (value: number | null | undefined) => (value ?? 0).toLocaleString("ar-SA", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const familyQty = (value: number | null | undefined) => (value ?? 0).toLocaleString("ar-SA", { maximumFractionDigits: 3 });
export const familyDate = (value: string | null | undefined) => value ? new Intl.DateTimeFormat("ar-SA-u-ca-gregory", { timeZone: "Asia/Riyadh", day: "numeric", month: "short", year: "numeric" }).format(new Date(value)) : "—";
