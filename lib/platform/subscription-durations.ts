import type { PlatformPlan } from "@/lib/platform/admin-data";
export type SubscriptionDurationOption = { label: string; months: number; badge?: string };
/** The two durations shown on the public pages and offered to platform coupons (the database allows coupons 1, 3, 6, 12) */
export const DEFAULT_SUBSCRIPTION_DURATIONS: SubscriptionDurationOption[] = [
  { label: "شهر واحد", months: 1 }, { label: "ثلاثة أشهر", months: 3 },
];
/** Owner's word of 2026-12-08: an owner counts the months of each plan, from one month to twelve */
export const MIN_SUBSCRIPTION_MONTHS = 1;
export const MAX_SUBSCRIPTION_MONTHS = 12;
/** The plan's discount applies from this many months on (it applied to exactly three months before 2026-12-08) */
export const DISCOUNT_FROM_MONTHS = 3;
export function sanitizeDurationMonths(value: unknown) {
  const months = Number(value);
  if (!Number.isInteger(months) || months < MIN_SUBSCRIPTION_MONTHS || months > MAX_SUBSCRIPTION_MONTHS) throw new Error("الاشتراك متاح من شهر واحد إلى اثني عشر شهرًا");
  return months;
}
type PricingPlan = Pick<PlatformPlan, "priceMonthly" | "annualDiscountPercent"> & Partial<Pick<PlatformPlan, "id" | "durationOptions">>;
/** Branda Finance keeps one or three months: its database terms allow nothing else */
export function getPlanDurationOptions(plan?: Partial<Pick<PlatformPlan, "id" | "durationOptions">> | null): SubscriptionDurationOption[] {
  if (plan?.id === "finance") return DEFAULT_SUBSCRIPTION_DURATIONS;
  return Array.from({ length: MAX_SUBSCRIPTION_MONTHS }, (_, index) => ({ months: index + 1, label: formatSubscriptionDuration(index + 1) }));
}
export function validatePlanDurationMonths(plan: Partial<Pick<PlatformPlan, "id" | "durationOptions">>, value: unknown) {
  const months = sanitizeDurationMonths(value);
  if (!getPlanDurationOptions(plan).some(option => option.months === months)) throw new Error("برندة المالية متاحة لشهر أو ثلاثة أشهر");
  return months;
}
export function isPlanOfferActive(_plan: Pick<PlatformPlan, "offerEnabled" | "offerPrice" | "offerEndsAt">) { return false; }
export function getPlanMonthlyAmount(plan: Pick<PlatformPlan, "priceMonthly">) { return plan.priceMonthly; }
/** Shared visibility for the public catalog and the brand subscription chooser. */
export function isPurchasablePlan(plan: Pick<PlatformPlan, "id" | "priceMonthly">) {
  return plan.priceMonthly > 0 && plan.id !== "owner_trial_7d";
}
export function calculateSubscriptionPricing(plan: PricingPlan, months: number) {
  const baseCents = Math.round(plan.priceMonthly * 100) * validatePlanDurationMonths(plan, months);
  // Keep the legacy field name for stored payment snapshots and API compatibility
  const discountPercent = months >= DISCOUNT_FROM_MONTHS ? Math.min(100, Math.max(0, plan.annualDiscountPercent ?? 0)) : 0;
  const discountCents = Math.round(baseCents * Math.round(discountPercent * 100) / 10000);
  return { baseAmount: baseCents / 100, discountPercent, discountAmount: discountCents / 100, totalAmount: (baseCents - discountCents) / 100 };
}
export function calculateSubscriptionAmount(plan: PricingPlan, months: number) { return calculateSubscriptionPricing(plan, months).totalAmount; }
export function formatSubscriptionDuration(months: number) {
  // Preserve labels for historical requests
  const labels: Record<number, string> = { 1: "شهر واحد", 2: "شهرين", 3: "٣ أشهر", 4: "٤ أشهر", 5: "٥ أشهر", 6: "٦ أشهر", 7: "٧ أشهر", 8: "٨ أشهر", 9: "٩ أشهر", 10: "١٠ أشهر", 11: "١١ شهرًا", 12: "سنة", 24: "سنتين" };
  return labels[months] ?? `${months} شهر`;
}
