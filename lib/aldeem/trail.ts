// Record trail (migration 20261203160000_aldeem_record_trail): any record opens its entries, movements and related documents
export type TrailKind = "finance_document" | "inventory_document" | "transfer" | "item";
export type TrailHeader = {
  kind: TrailKind; id: string; number?: number | null; code?: string | null; label: string; type?: string; status?: string; date?: string;
  warehouse?: string | null; target?: string | null; branch?: string | null; party?: string | null; actor?: string | null; center?: string | null;
  subtotal?: number; discount?: number; tax?: number; total?: number; paid?: number; vatRate?: number; note?: string | null; reason?: string | null;
  name?: string; sku?: string | null; barcode?: string | null; unit?: string; stock?: { warehouse: string; quantity: number; value: number }[];
  offset?: number;
};
export type TrailLine = { name: string; quantity: number; unit?: string; unitPrice?: number; net?: number | null; tax?: number; cost?: number; expected?: number | null; counted?: number | null; sent?: number | null; received?: number | null; difference?: number | null };
export type TrailEntry = { document: string; number: number; account: string | null; accountName: string | null; debit: number; credit: number; party: string | null; memo: string | null; center: string | null; centerName: string | null; at: string };
export type TrailMovement = { document: string; warehouse: string | null; item: string | null; sku: string | null; unit: string | null; quantity: number; unitCost: number | null; value: number; running: number; at: string };
export type TrailRelated = { kind: TrailKind; id: string; number?: number | null; code?: string | null; label: string; relation: string; date: string; total?: number };
export type TrailEvent = { at: string; action: string; note?: string | null; by: string | null };
export type TrailStep = { at: string; document: string; number: number; warehouse: string | null; quantity: number; unitCost: number | null; value: number; running: number; direction: string; source: string | null; destination: string | null; transfer: { id: string; number: number } | null };
export type RecordTrail = { header: TrailHeader; lines?: TrailLine[]; journal?: TrailEntry[]; movements?: TrailMovement[]; related?: TrailRelated[]; events?: TrailEvent[]; timeline?: TrailStep[] };
