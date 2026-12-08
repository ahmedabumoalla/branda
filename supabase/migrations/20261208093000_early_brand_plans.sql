-- Plans for five early brands (user's word of 2026-12-08): مقهى الكواكب، مقهى فايب يارد، DeliCake، مقهى كاث، شاهي وهيل.
-- «منيو و ولاء برندة» 248 a month (149 + 99) is theirs to renew on; loyalty alone 149, the menu alone 99. The services
-- copy the public plans they stand for. Only these brands are offered them (lib/platform/brand-plans.ts); sort order
-- puts the combined plan first, so it is the one preselected at renewal
INSERT INTO public.platform_plans (id, name, price_sar, features, sort_order, active, duration_unit, duration_count, offer_enabled,
  description, category_id, max_orders_monthly, max_products_monthly, max_branches, trial_days, free_after_trial, is_default,
  duration_options, annual_discount_percent, is_upgrade_bundle, erp_modules)
SELECT v.id, v.name, v.price, p.features, v.sort, true, 'month', 1, false,
  p.description, p.category_id, p.max_orders_monthly, p.max_products_monthly, p.max_branches, 0, false, false,
  ARRAY[1, 3], 0, false, p.erp_modules
FROM (VALUES
  ('early_menu_loyalty_248', 'منيو و ولاء برندة', 248::numeric, 910, 'plan-b523d348'),
  ('early_loyalty_149', 'ولاء برندة', 149::numeric, 911, 'pro'),
  ('early_menu_99', 'منيو برندة', 99::numeric, 912, 'starter')
) AS v(id, name, price, sort, source)
JOIN public.platform_plans p ON p.id = v.source
ON CONFLICT (id) DO NOTHING;
