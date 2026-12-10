BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '30s';

-- brand_finance_private.role_for takes a share lock on the membership row, which a STABLE (read-only) function cannot do
ALTER FUNCTION public.brand_finance_approval_names(uuid, uuid[]) VOLATILE;

COMMIT;
