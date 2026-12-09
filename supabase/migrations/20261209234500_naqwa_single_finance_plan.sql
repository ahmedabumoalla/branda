-- User's word of 2026-12-09: ملحمة نقوة الحاشي runs on one plan, «باقة المالية» at 189, holding every service its trial gave
-- (menu, loyalty, pager, branches, settings) plus the finance system and its point of sale, as MND's own plan. The brand's
-- two trial rows become one: the finance trial moves onto the plan, the menu/loyalty trial ends now, same end date
BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '30s';
UPDATE public.platform_plans
SET name = 'باقة المالية',
    features = '["menu", "loyalty", "pager", "branches", "finance", "settings"]'::jsonb,
    description = 'النظام المالي ونقطة البيع والمبيعات والمشتريات والمخزون والحسابات مع المنيو والولاء والفروع',
    updated_at = now()
WHERE id = 'naqwa_finance_system';
UPDATE public.subscriptions
SET plan_id = 'naqwa_finance_system', plan_name_snapshot = 'باقة المالية', updated_at = now()
WHERE id = '2d273dcf-cf0b-4da2-b522-35fc5bfaf2b2' AND cafe_id = '94b9326e-9fd1-4b15-aa70-008ac4387f4b' AND plan_id = 'finance';
UPDATE public.subscriptions
SET status = 'cancelled', cancelled_at = now(), updated_at = now()
WHERE id = '639e3366-b273-49b4-a6f0-cf5357bb4b23' AND cafe_id = '94b9326e-9fd1-4b15-aa70-008ac4387f4b' AND plan_id = '-' AND status = 'trialing';
COMMIT;
