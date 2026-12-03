export const stockRights = {
  view: 'الاطلاع على المخزون والتنبيهات', receipt: 'تسجيل الوارد', issue: 'تسجيل الصادر',
  count: 'تسجيل العد الفعلي', approve: 'اعتماد الجرد وأوامر التحويل', items: 'تعريف الأصناف والموردين', report: 'التقارير المالية والحركات',
  transfer: 'الإرسال إلى مستودع آخر', request: 'طلب التوريد إلى هذا المستودع',
} as const;
export type Right = keyof typeof stockRights;
export type PackView = 'stock' | 'entry' | 'items' | 'count' | 'report' | 'settings' | 'staff' | 'alerts';
export type PackSite = { id: string; name: string; address: string; lat: number | null; lng: number | null; center: string | null; revision: number; kind?: string; branch?: string | null; branchName?: string | null; rights: (Right | 'owner')[] };
export type Choice = { id: string; name: string; code?: string; kind?: string };
export type EntryOperation = 'receipt'|'issue'|'opening';
export type EntryField = 'items'|'item'|'barcode'|'accounts'|'suppliers';
export type EntryOption = Choice & {barcode?:string; quantity?:number; price?:number; supplierId?:string; supplier?:string};
export type PackItem = { id: string; name: string; serial: number; revision: number; sku: string; barcode: string | null; minimum: number; notes: string; supplier: string | null; supplierId: string | null; phone: string; email: string; quantity: number; price: number; value: number; opening: number; incoming: number; outgoing: number; lastIn: string | null; lastOut: string | null };
export type PackMovement = { id: string; item: string; name: string; operation: string; date: string; status: string; quantity: number; expected: number | null; price: number; value: number; account: string; center: string; supplier: string | null; notes: string; voucher: number | null };
export type PackData = { sites: PackSite[]; site: PackSite; items: PackItem[]; history: PackMovement[]; accounts: Choice[]; suppliers: Choice[]; catalog: Choice[]; centers: Choice[]; branches?: Choice[]; staff: (Choice & {rights: Right[]})[]; pending: PackMovement[] };
export const packSections = ['inventory-warehouses','employee-warehouse-access','finance-warehouse-report'] as const;
export function isPackSection(value: string) { return packSections.some(id => id === value); }
export const operationNames: Record<string,string> = { opening: 'رصيد افتتاحي',receipt:'وارد',issue:'صادر',count:'جرد',transfer_out:'تحويل صادر',transfer_in:'تحويل وارد' };

