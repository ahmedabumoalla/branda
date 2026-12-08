/**
 * Plans made for one brand. MND (mind-hospital) renews on «باقة النظام المالي» at 199 riyals a month and sees no
 * other plan (user's word of 2026-12-08). Every other brand never sees or buys a plan listed here
 */
const BRAND_PLANS: Readonly<Record<string, readonly string[]>> = {
  "ab9323ef-ff0e-42ad-8cf8-b8b8f92a48ef": ["mind_finance_system"], // MND
};
const PRIVATE_PLAN_IDS = new Set(Object.values(BRAND_PLANS).flat());

export function isBrandPrivatePlan(planId: string) {
  return PRIVATE_PLAN_IDS.has(planId);
}

export function planOfferedTo(cafeId: string, planId: string) {
  const own = BRAND_PLANS[cafeId];
  return own ? own.includes(planId) : !PRIVATE_PLAN_IDS.has(planId);
}

export function plansOfferedTo<T extends { id: string }>(cafeId: string, plans: readonly T[]): T[] {
  return plans.filter(plan => planOfferedTo(cafeId, plan.id));
}
