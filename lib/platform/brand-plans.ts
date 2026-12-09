/**
 * Plans made for particular brands (user's word of 2026-12-08). A brand listed here sees only its own plans, the first
 * one preselected for renewal, and every other brand never sees or buys them:
 * - MND (mind-hospital) renews on «باقة النظام المالي» at 199 riyals a month
 * - Five early brands keep «منيو و ولاء برندة» at 248 a month, or loyalty alone at 149, or the menu alone at 99
 * - ملحمة نقوة الحاشي renews on «باقة المالية» at 189 a month and nothing else (user's word of 2026-12-09)
 */
const EARLY_BRAND_PLANS = ["early_menu_loyalty_248", "early_loyalty_149", "early_menu_99"] as const;
const BRAND_PLANS: Readonly<Record<string, readonly string[]>> = {
  "ab9323ef-ff0e-42ad-8cf8-b8b8f92a48ef": ["mind_finance_system"], // MND
  "94b9326e-9fd1-4b15-aa70-008ac4387f4b": ["naqwa_finance_system"], // ملحمة نقوة الحاشي
  "3c697864-d371-4190-87ab-48f183cdf2d5": EARLY_BRAND_PLANS, // مقهى الكواكب (rast)
  "f91cbe65-1921-412b-98cc-451cccf2a86a": EARLY_BRAND_PLANS, // مقهى فايب يارد
  "21b99cd2-69b3-4099-a462-25e4fd91ce0c": EARLY_BRAND_PLANS, // DeliCake
  "fbd92cd0-c4b6-41b5-81dd-1d45a01d01e8": EARLY_BRAND_PLANS, // مقهى كاث
  "83b37bcd-353a-43e2-aa1a-735ba21d65ed": EARLY_BRAND_PLANS, // شاهي وهيل
};
/**
 * Plans no longer sold to anyone but kept active so the brands already on them keep their services (an inactive plan
 * switches its subscribers' services off). «برندة المالية» was taken off sale on 2026-12-08 while ملحمة نقوة الحاشي
 * still runs its point of sale and invoices on it (user's word of 2026-12-09: give it back to them)
 */
const RETIRED_PLAN_IDS = ["finance"] as const;
const PRIVATE_PLAN_IDS = new Set<string>([...Object.values(BRAND_PLANS).flat(), ...RETIRED_PLAN_IDS]);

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

/**
 * What a brand-only plan card lists, in the words of that brand's own sidebar, when its sidebar is not the standard
 * one. MND's card names the sections it works in (user's word of 2026-12-08: «طابق مزايا الباقة مع القائمة الجانبية»)
 */
const PLAN_HIGHLIGHTS: Readonly<Record<string, readonly string[]>> = {
  mind_finance_system: ["المبيعات", "نقاط البيع", "العملاء", "الولاء", "المخزون", "المشتريات", "المالية", "الحسابات العامة", "الموظفون", "الإعدادات"],
  naqwa_finance_system: ["المبيعات", "نقاط البيع", "العملاء", "الولاء", "المخزون", "المشتريات", "المالية", "الحسابات العامة", "الموظفون", "التقارير", "الفروع", "الإعدادات"],
};

export function planHighlights(planId: string): readonly string[] | null {
  return PLAN_HIGHLIGHTS[planId] ?? null;
}
