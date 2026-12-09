export const stockRights = {
  view: 'الاطلاع على المخزون والتنبيهات', receipt: 'تسجيل الوارد', issue: 'تسجيل الصادر',
  count: 'تسجيل العد الفعلي', approve: 'اعتماد الجرد وأوامر التحويل', items: 'تعريف الأصناف والموردين', report: 'التقارير المالية والحركات',
  transfer: 'الإرسال إلى مستودع آخر', request: 'طلب التوريد إلى هذا المستودع',
} as const;
export type Right = keyof typeof stockRights;
export type PackView = 'stock' | 'entry' | 'items' | 'count' | 'report' | 'settings' | 'staff' | 'alerts' | 'bundles' | 'sales';
export type PackSite = { id: string; name: string; address: string; lat: number | null; lng: number | null; center: string | null; revision: number; kind?: string; branch?: string | null; branchName?: string | null; rights: (Right | 'owner')[] };
export type Choice = { id: string; name: string; code?: string; kind?: string };
export type EntryOperation = 'receipt'|'issue'|'opening';
export type EntryField = 'items'|'item'|'barcode'|'accounts'|'suppliers';
export type EntryOption = Choice & {barcode?:string; quantity?:number; price?:number; supplierId?:string; supplier?:string; unit?:string};
export type PackItem = { id: string; name: string; serial: number; revision: number; sku: string; barcode: string | null; minimum: number; notes: string; supplier: string | null; supplierId: string | null; phone: string; email: string; unit: string; quantity: number; reserved?: number; price: number; value: number; opening: number; incoming: number; outgoing: number; lastIn: string | null; lastOut: string | null };
export type PackMovement = { id: string; item: string; name: string; operation: string; date: string; status: string; quantity: number; expected: number | null; price: number; value: number; account: string | null; center: string | null; supplier: string | null; notes: string; voucher: number | null };
export type PackData = { sites: PackSite[]; site: PackSite; items: PackItem[]; history: PackMovement[]; accounts: Choice[]; suppliers: Choice[]; catalog: Choice[]; centers: Choice[]; branches?: Choice[]; staff: (Choice & {rights: Right[]})[]; pending: PackMovement[]; bundles?: PackBundles; sales?: PackSaleRequest[] };
/** A gift box with its components and the stock of each in the warehouse (perUnit: component quantity in one box) */
export type PackBundle = { id: string; name: string; sku: string; unit: string; quantity: number; components: { id: string; name: string; unit: string; perUnit: number; quantity: number; cost: number }[] };
export type PackBundles = { items: PackBundle[]; recent: { id: string; code: string; kind: 'assembly' | 'disassembly'; date: string; status: string; item: string | null; quantity: number; cost: number | null; createdBy: string | null }[] };
/** A credit sales invoice waiting for its stock in the warehouse */
export type PackSaleRequest = { id: string; revision: number; invoiceId?: string; invoice: number | null; date: string; customer: string | null; status: 'pending' | 'rejected'; reason: string | null; rejectedBy: string | null;
  lines: { id: string; name: string; unit: string; quantity: number; delivered: number; remaining: number; returnQuantity?: number | null; stock: number }[] };
/** A disposal order row as the disposal page shows it */
export type PackDisposal = { id: string; number: number; date: string; status: 'draft' | 'posted' | 'cancelled'; item: string; unit: string; quantity: number; value: number; reason: string; rejectReason: string | null; createdBy: string; mine: boolean; decidedBy: string | null };
export const packSections = ['inventory-warehouses','employee-warehouse-access','finance-warehouse-report'] as const;
export function isPackSection(value: string) { return packSections.some(id => id === value); }
export const operationNames: Record<string,string> = { opening: 'رصيد افتتاحي',receipt:'وارد',issue:'صادر',count:'جرد',transfer_out:'تحويل صادر',transfer_in:'تحويل وارد',assembly:'تجميع',disassembly:'تفكيك' };

