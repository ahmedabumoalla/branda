-- User's word of 2026-12-09: give ملحمة نقوة الحاشي back its point of sale and invoices. «برندة المالية» was set inactive
-- on 2026-12-08, and an inactive plan switches its subscribers' services off. The plan stays off sale in code
-- (lib/platform/brand-plans.ts RETIRED_PLAN_IDS); it is the only brand on it
BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '30s';
UPDATE public.platform_plans SET active = true, updated_at = now() WHERE id = 'finance' AND active = false;
COMMIT;
