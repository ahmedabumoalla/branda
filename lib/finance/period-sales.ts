export type PeriodSalesMethod = "cash" | "card" | "bank" | "credit" | "other";
export type PeriodSalesProduct = {
  key: string; name: string; sold: number; returned: number; quantity: number; amount: number;
  methods: Partial<Record<PeriodSalesMethod, number>>; sources: Record<string, { quantity: number; amount: number }>;
};
export type PeriodSalesOrder = {
  id: string; kind: "sale" | "refund"; number: number | null; at: string; source: string; total: number;
  methods: Partial<Record<PeriodSalesMethod, number>>; employee: string; shift: number | null;
};
export type PeriodSales = {
  from: string; to: string;
  totals: { sales: number; returns: number; net: number; orders: number; refunds: number };
  methods: Partial<Record<PeriodSalesMethod, number>>;
  sources: { source: string; orders: number; refunds: number; amount: number }[];
  productCount: number; products: PeriodSalesProduct[];
  orderCount: number; offset: number; limit: number; orders: PeriodSalesOrder[];
};
