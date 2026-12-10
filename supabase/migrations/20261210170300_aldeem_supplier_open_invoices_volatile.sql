BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '30s';

-- An employee's call refused with «cannot execute SELECT FOR SHARE in a read-only transaction»: the access check locks the
-- employee's grant row, so the read cannot be STABLE (the owner path never reaches that lock, which hid it on the first check)
ALTER FUNCTION public.aldeem_supplier_open_invoices(uuid) VOLATILE;

COMMIT;
