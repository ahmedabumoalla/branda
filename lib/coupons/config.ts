/**
 * Prepaid meal packages and coupons (user's word of 2026-12-06): opened for Mr. Fish Restaurant first. Another
 * brand joins by adding its id here once the user asks for it.
 */
const COUPON_BRANDS = new Set<string>([
  "72a9a3b0-0657-4226-8e50-72b9125014ad", // Mr. Fish Restaurant
]);

const COUPON_SLUGS = new Set<string>([
  "brand-8e6d11f43c31", // Mr. Fish Restaurant
]);

export function couponsEnabled(cafeId: string | null | undefined): boolean {
  return Boolean(cafeId && COUPON_BRANDS.has(cafeId));
}

/** The sidebar knows the brand by its slug */
export function couponsEnabledForSlug(slug: string | null | undefined): boolean {
  return Boolean(slug && COUPON_SLUGS.has(slug));
}

/** The customer's coupon card lives on the card page, opened with the package's secret key */
export function couponCardPath(cardCode: string, token: string) {
  return `/loyalty-card/${encodeURIComponent(cardCode)}?coupon=${token}`;
}

export const PAYMENT_METHODS = { cash: "نقدًا", transfer: "تحويل بنكي", card: "بطاقة", link: "رابط دفع", other: "طريقة أخرى" } as const;
export type PaymentMethod = keyof typeof PAYMENT_METHODS;
