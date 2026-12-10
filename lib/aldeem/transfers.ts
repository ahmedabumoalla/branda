// Transfer orders and supply requests between Aldeem warehouses (migration 20261203100000_aldeem_warehouse_transfers)
export type TransferStatus = "requested" | "approved" | "dispatched" | "received" | "rejected" | "cancelled";
export type TransferKind = "transfer" | "request";
export type TransferAction = "create" | "approve" | "reject" | "dispatch" | "receive" | "cancel" | "pickup" | "deliver";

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
export type TransferOptions = { sites: TransferSite[]; can: { create: boolean; approve: boolean; update: boolean; owner: boolean; courier?: boolean } };
/** A unit of the item's template: factor to the base unit, the sale price of one such unit and its own barcode */
export type TransferUnit = { name: string; factor: number; price: number | null; barcode: string | null };
export type TransferCatalogItem = { id: string; name: string; sku: string | null; barcode: string | null; unit: string; quantity: number; imageUrl?: string | null; units?: TransferUnit[] };
export type TransferRow = { id: string; number: number; kind: TransferKind; status: TransferStatus; source: string; target: string; lines: number; value: number | null; createdAt: string; createdBy: string; sourceKind?: string; targetKind?: string; courier?: string | null; pickedUpAt?: string | null; deliveredAt?: string | null };
export type TransferScope = "all" | "workshop";
/** The workshop reads the same orders in its own words */
export const statusLabel = (status: TransferStatus, scope: TransferScope) => scope === "workshop" && status === "approved" ? "مقبول قيد التجهيز" : scope === "workshop" && status === "requested" ? "طلب جديد" : TRANSFER_STATUS[status].label;
export type TransferStep = { at: string; by: string } | null;
/** Quantities (requested, sent, received, available) are in the base unit; unitName, factor and unitQuantity are what the branch asked for */
export type TransferLine = { item: string; name: string; sku: string | null; unit: string; requested: number; sent: number | null; received: number | null; sentValue: number | null; difference: number | null; available: number | null;
  imageUrl?: string | null; unitName?: string; factor?: number; unitQuantity?: number; price?: number | null; barcode?: string | null };
export type TransferDetail = {
  id: string; number: number; kind: TransferKind; status: TransferStatus; note: string; reason: string | null; revision: number;
  /** False for a courier-only role: the database leaves prices, values and source stock out of the lines */
  prices?: boolean;
  source: { id: string; name: string; kind?: string }; target: { id: string; name: string };
  courier?: { id: string; name: string } | null;
  timeline: { created: TransferStep; approved: TransferStep; dispatched: TransferStep; pickedUp?: TransferStep; delivered?: TransferStep; received: TransferStep; closed: TransferStep };
  lines: TransferLine[];
  can: { approve: boolean; dispatch: boolean; receive: boolean; cancel: boolean; pickup?: boolean; deliver?: boolean };
};
export type ReorderAlert = { warehouse: string; warehouseName: string; item: string; name: string; sku: string | null; unit: string; quantity: number; minimum: number; since: string | null; supplier: string | null };
/** An order on the courier's board (page workshop-courier) */
export type CourierRow = { id: string; number: number; status: TransferStatus; source: string; target: string; targetBranch: string | null; targetAddress: string | null; lines: number;
  dispatchedAt: string | null; dispatchedBy: string | null; assigned: boolean; pickedUpAt: string | null; deliveredAt: string | null; receivedAt: string | null; mine: boolean; note: string };
export type CourierOption = { id: string; name: string; code: string | null };
