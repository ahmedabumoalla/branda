-- «باقة النظام المالي» for MND (mind-hospital), 199 riyals a month (user's word of 2026-12-08). Same services as the
-- plan MND runs on today («باقة الادارة التقنية»), so a renewal changes nothing in the account. Only MND is offered it:
-- lib/platform/brand-plans.ts keeps it off every other brand's page and off the public home page
INSERT INTO public.platform_plans (id, name, price_sar, features, sort_order, active, duration_unit, duration_count, offer_enabled,
  description, category_id, max_orders_monthly, max_products_monthly, max_branches, trial_days, free_after_trial, is_default,
  duration_options, annual_discount_percent, is_upgrade_bundle, erp_modules)
SELECT 'mind_finance_system', 'باقة النظام المالي', 199, features, 900, true, 'month', 1, false,
  'النظام المالي ونقاط البيع والولاء وإدارة الحساب', category_id, max_orders_monthly, max_products_monthly, max_branches, 0, false, false,
  ARRAY[1, 3], 0, false, erp_modules
FROM public.platform_plans WHERE id = 'plan-0f39875b'
ON CONFLICT (id) DO NOTHING;
