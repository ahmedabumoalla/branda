-- «برندة المالية» for ملحمة نقوة الحاشي, 189 riyals a month (user's word of 2026-12-09, as MND's own plan at 199). The
-- brand renews this one plan only: lib/platform/brand-plans.ts offers it to this brand alone and keeps every other plan
-- off its page. Its services are what the account runs on: the finance system, its point of sale and settings, and the
-- menu products the point of sale sells (menu_products is gated on the menu service). No loyalty
BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '30s';
INSERT INTO public.platform_plans (id, name, price_sar, features, sort_order, active, duration_unit, duration_count, offer_enabled,
  description, category_id, max_orders_monthly, max_products_monthly, max_branches, trial_days, free_after_trial, is_default,
  duration_options, annual_discount_percent, is_upgrade_bundle, erp_modules)
SELECT 'naqwa_finance_system', 'برندة المالية', 189, '["menu", "finance", "settings"]'::jsonb, 900, true, 'month', 1, false,
  'إدارة المبيعات ونقطة البيع والمشتريات والموردين والعملاء والمخزون والخزينة والورديات والحسابات', category_id,
  max_orders_monthly, max_products_monthly, max_branches, 0, false, false, ARRAY[1, 3], 0, false, erp_modules
FROM public.platform_plans WHERE id = 'finance'
ON CONFLICT (id) DO NOTHING;
COMMIT;
