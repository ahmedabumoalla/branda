-- Khayal Aldeem: the item card's units read runs the employee tick check, which locks the employee row FOR SHARE.
-- PostgREST runs a STABLE function inside a READ ONLY transaction, so every employee got «cannot execute SELECT FOR
-- SHARE in a read-only transaction»; the owner skipped the check. VOLATILE gives it a normal transaction
BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '30s';
ALTER FUNCTION public.aldeem_item_units_read(uuid, uuid) VOLATILE;
COMMIT;
