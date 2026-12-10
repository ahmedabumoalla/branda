// Requests to edit a confirmed Aldeem sales invoice or add the buyer's VAT number after it (aldeem_invoice_amendments)
export type AmendmentBuyer = { vat: string; name: string; address: string };
export type AmendmentLineChange = { lineId: string; name: string; unit: string; from: number; to: number; returnQuantity: number; amount: number };
export type AmendmentRequest = {
  id: string; documentId: string; kind: "buyer" | "lines"; reason: string; status: "pending" | "approved" | "rejected" | "cancelled";
  payload: { buyer?: AmendmentBuyer; previous?: { vat: string; name: string }; lines?: AmendmentLineChange[]; total?: number };
  requester: string; requestedAt: string; reviewer: string | null; reviewedAt: string | null; reviewReason: string | null;
  result: null | { credit?: string; replacement?: string; buyer?: AmendmentBuyer; issuedAt?: string; original?: string; total?: number; tax?: number; refundId?: string; refundNumber?: string; refundTotal?: number; refundPaid?: number };
  mine: boolean; canReview: boolean; number: string; createdAt: string; total: number; tax: number; customer: string; customerVat: string;
  seller: { name?: string; vatNumber?: string; address?: string } | null; pos: boolean;
};
export type AmendmentLine = { lineId: string; name: string; unit: string; quantity: number; returned: number; remaining: number; unitPrice: number; unitGross: number; net: number; tax: number; returnedNet: number; returnedTax: number };
/** The credit a return of back units writes, by the refund ledger rounding (aldeem_sales_private.amend_amount) */
export function amendmentAmount(line: AmendmentLine, back: number) {
  if (!(line.quantity > 0) || !(back > 0)) return 0;
  const done = Number(line.returned) + back, cents = (value: number) => Math.round(value * 100) / 100;
  return cents(cents(Number(line.net) * done / Number(line.quantity)) - Number(line.returnedNet) + cents(Number(line.tax) * done / Number(line.quantity)) - Number(line.returnedTax));
}
export type AmendmentMe = { canRequest: boolean; approver: boolean; owner: boolean; pending: number; mine: number };
export type AmendmentApprovers = {
  canManage: boolean;
  approvers: { userId: string; name: string; addedAt: string; active: boolean }[];
  candidates: { userId: string; name: string; code: string; self: boolean; opensInvoices: boolean }[];
};
export const amendmentStatusLabels: Record<AmendmentRequest["status"], string> = { pending: "بانتظار الاعتماد", approved: "معتمد", rejected: "مرفوض", cancelled: "ملغى" };
export const amendmentKindLabels: Record<AmendmentRequest["kind"], string> = { buyer: "إضافة رقم ضريبي للمشتري", lines: "تعديل كميات البنود" };
export const validVat = (value: string) => /^3[0-9]{13}3$/.test(value);
