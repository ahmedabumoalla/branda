/**
 * Prepaid packages and coupons: opened for Mr. Fish Restaurant first (2026-12-06), then for every brand on the
 * user's word of 2026-12-07 («عمم نظام الباقات على كل البراندات والكوبونات مسبقة الدفع»). Aldeem is left out: its
 * account changes stay local until the user publishes them.
 */
const ALDEEM_ID = "d027657c-c109-4b4f-9c89-53f8f652c28c";
const ALDEEM_SLUG = "khayal-aldeem";

export function couponsEnabled(cafeId: string | null | undefined): boolean {
  return Boolean(cafeId && cafeId !== ALDEEM_ID);
}

/** The sidebar knows the brand by its slug */
export function couponsEnabledForSlug(slug: string | null | undefined): boolean {
  return Boolean(slug && slug !== ALDEEM_SLUG);
}

/** The standalone menu read in Arabic and English with a language switch: Mr. Fish asked for it with its coupons
 * (2026-12-06). It stays a per-brand choice, because every visit then translates the menu */
const BILINGUAL_MENUS = new Set<string>([
  "72a9a3b0-0657-4226-8e50-72b9125014ad", // Mr. Fish Restaurant
]);
export function bilingualMenu(cafeId: string | null | undefined): boolean {
  return Boolean(cafeId && BILINGUAL_MENUS.has(cafeId));
}

/** The customer's coupon card lives on the card page, opened with the package's secret key */
export function couponCardPath(cardCode: string, token: string) {
  return `/loyalty-card/${encodeURIComponent(cardCode)}?coupon=${token}`;
}

export const PAYMENT_METHODS = { cash: "نقدًا", transfer: "تحويل بنكي", card: "بطاقة", link: "رابط دفع", other: "طريقة أخرى" } as const;
export type PaymentMethod = keyof typeof PAYMENT_METHODS;
