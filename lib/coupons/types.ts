import type { PaymentMethod } from "./config";

export type CouponItem = { productId: string; name: string; cost: number; image?: string | null };
export type CouponPackage = {
  id: string; name: string; price: number; coupons: number; validityDays: number; dailyLimit: number | null;
  terms: string; status: "draft" | "active" | "archived"; sold: number; updatedAt: string; maxItems: number;
  items: { productId: string; cost: number; name: string }[];
};
export type CouponProduct = { id: string; name: string; price: number; image: string | null };
export type CouponPending = { id: string; itemName: string; cost: number; at: string; items: CouponItem[] };
export type CouponSubscription = {
  id: string; packageName: string; customerName: string; customerPhone?: string; amountPaid?: number; paymentMethod?: PaymentMethod;
  total: number; used: number; available: number; expiresAt: string; createdAt: string; status: "active" | "cancelled";
  items: CouponItem[]; terms: string; dailyLimit: number | null; maxItems: number; token: string; issuedBy?: string | null; cardCode: string;
  live: boolean; pending: CouponPending | null;
};
export type CouponRequest = CouponPending & { customerName: string; customerPhone: string; packageName: string; available: number };
export type CouponAdmin = {
  packages: CouponPackage[]; products: CouponProduct[]; subscriptions: CouponSubscription[]; pending: CouponRequest[];
  sales: { count: number; revenue: number; outstanding: number; redeemed: number };
};
export type CouponLookup = { found: false } | { found: true; customerName: string; cardCode: string; subscriptions: CouponSubscription[] };
export type CouponCard = {
  cafeId: string; cardCode: string; displayNumber: number | null; customerName: string; stamps: number;
  current: CouponSubscription; others: CouponSubscription[];
};
export type CouponPackageInput = {
  id?: string; name: string; price: number; coupons: number; validityDays: number; dailyLimit: number | null; terms: string;
  status: "draft" | "active"; maxItems: number; items: { productId: string; cost: number }[];
};

/** One line of the brand's coupon redemption log, newest first */
export type CouponLogEntry = {
  id: string; at: string; decidedAt: string | null; itemName: string; cost: number; source: "counter" | "remote";
  status: "pending" | "confirmed" | "rejected" | "cancelled"; actorName: string | null; actorKind: string | null;
  customerName: string; customerPhone: string | null; packageName: string;
};
