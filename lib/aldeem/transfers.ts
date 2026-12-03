// Transfer orders and supply requests between Aldeem warehouses (migration 20261203100000_aldeem_warehouse_transfers)
export type TransferStatus = "requested" | "approved" | "dispatched" | "received" | "rejected" | "cancelled";
export type TransferKind = "transfer" | "request";
export type TransferAction = "create" | "approve" | "reject" | "dispatch" | "receive" | "cancel";

export const TRANSFER_STATUS: Record<TransferStatus, { label: string; tone: "gold" | "blue" | "violet" | "green" | "red" | "muted" }> = {
  requested: { label: "بانتظار الاعتماد", tone: "gold" },
  approved: { label: "معتمد بانتظار الإرسال", tone: "blue" },
  dispatched: { label: "في الطريق", tone: "violet" },
  received: { label: "مستلم", tone: "green" },
  rejected: { label: "مرفوض", tone: "red" },
  cancelled: { label: "ملغي", tone: "muted" },
};
export const TRANSFER_KIND: Record<TransferKind, string> = { transfer: "أمر تحويل", request: "طلب توريد" };
export const WAREHOUSE_KIND: Record<string, string> = { main: "مستودع رئيسي", branch: "مستودع فرع", workshop: "مستودع المعمل", factory: "مستودع المصنع" };

export type TransferSite = { id: string; name: string; kind: string; branch: string | null; centered: boolean; rights: string[] };
export type TransferOptions = { sites: TransferSite[]; can: { create: boolean; approve: boolean; update: boolean; owner: boolean } };
export type TransferCatalogItem = { id: string; name: string; sku: string | null; barcode: string | null; unit: string; quantity: number };
export type TransferRow = { id: string; number: number; kind: TransferKind; status: TransferStatus; source: string; target: string; lines: number; value: number; createdAt: string; createdBy: string; sourceKind?: string; targetKind?: string };
export type TransferScope = "all" | "workshop";
/** The workshop reads the same orders in its own words */
export const statusLabel = (status: TransferStatus, scope: TransferScope) => scope === "workshop" && status === "approved" ? "مقبول قيد التجهيز" : scope === "workshop" && status === "requested" ? "طلب جديد" : TRANSFER_STATUS[status].label;
export type TransferStep = { at: string; by: string } | null;
export type TransferLine = { item: string; name: string; sku: string | null; unit: string; requested: number; sent: number | null; received: number | null; sentValue: number | null; difference: number | null; available: number };
export type TransferDetail = {
  id: string; number: number; kind: TransferKind; status: TransferStatus; note: string; reason: string | null; revision: number;
  source: { id: string; name: string }; target: { id: string; name: string };
  timeline: { created: TransferStep; approved: TransferStep; dispatched: TransferStep; received: TransferStep; closed: TransferStep };
  lines: TransferLine[];
  can: { approve: boolean; dispatch: boolean; receive: boolean; cancel: boolean };
};
export type ReorderAlert = { warehouse: string; warehouseName: string; item: string; name: string; sku: string | null; unit: string; quantity: number; minimum: number; since: string | null; supplier: string | null };
