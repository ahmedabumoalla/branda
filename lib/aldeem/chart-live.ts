// The live Aldeem chart of accounts (public.aldeem_chart_read, migration 20261203130000_aldeem_full_chart)
export type LiveAccount = { id: string; code: string; name: string; kind: string; group: boolean; parent: string | null; active: boolean; balance: number; lines: number };
export type LedgerLine = { id: string; at: string; document: string | null; number: number | null; kind: string | null; note: string; debit: number; credit: number; party: string | null; balance: number };
export type AccountLedger = { account: { id: string; code: string; name: string; kind: string }; total: number; lines: LedgerLine[] };

export const ACCOUNT_KIND_LABELS: Record<string, string> = {
  cash: "صندوق", bank: "بنك", pos: "شبكة", employee: "ذمم وعهد موظفين", receivable: "ذمم مدينة وأصول متداولة", payable: "ذمم دائنة والتزامات",
  inventory: "مخزون", revenue: "إيراد", expense: "مصروف وتكلفة", equity: "حقوق ملكية", vat_input: "ضريبة مدخلات", vat_output: "ضريبة مخرجات",
  fixed_asset: "أصل ثابت", accumulated_depreciation: "مجمع إهلاك",
};
export const DOCUMENT_KIND_LABELS: Record<string, string> = {
  sale: "فاتورة مبيعات", purchase: "فاتورة مشتريات", refund: "مرتجع", stock_adjust: "حركة مخزون", stock_transfer: "تحويل مخزون", receipt: "سند قبض",
  expense: "سند صرف", transfer: "تحويل نقدي", opening: "رصيد افتتاحي", settlement: "تسوية", journal: "قيد يومية", shift_variance: "فرق وردية",
};
