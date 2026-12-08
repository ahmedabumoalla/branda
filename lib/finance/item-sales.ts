export type ItemSalesPeriod = "shift" | "day" | "week" | "month" | "year";
export type ItemSalesRow = { key: string; name: string; sold: number; returned: number; quantity: number; net: number; total: number; invoices: number };
export type ItemSales = {
  period: ItemSalesPeriod; from: string; to: string; items: ItemSalesRow[];
  totals: { items: number; quantity: number; net: number; total: number; invoices: number };
};
