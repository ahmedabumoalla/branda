-- A brand's first language (user's word of 2026-11-29: «Tobacco hut نبغى اللغة الاساسية لهم الانجليزية»).
-- Arabic for every brand unless the team sets English. The customer's loyalty page, new wallet cards and the
-- cashier open in it; a visitor's own choice still wins. Setting a brand's value is a separate, deliberate step.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

ALTER TABLE public.cafes ADD COLUMN default_language text NOT NULL DEFAULT 'ar' CHECK (default_language IN ('ar', 'en'));

NOTIFY pgrst, 'reload schema';
COMMIT;
