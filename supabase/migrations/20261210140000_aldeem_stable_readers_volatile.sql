BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '30s';

-- Khayal Aldeem employees: these readers run the employee tick check (employee_access_private.allows), which locks the
-- employee row FOR SHARE. PostgREST runs a STABLE function inside a READ ONLY transaction, so every employee got
-- «cannot execute SELECT FOR SHARE in a read-only transaction» on the sales register, the customer directory, the invoice
-- stock hint, the period and item sales reports, food safety and points; the owner skipped the check and never saw it.
-- VOLATILE gives them a normal transaction, as 20261210116300 did for the item units read. Bodies and grants are unchanged
ALTER FUNCTION public.aldeem_sales_register(text, text, text, date, date, integer) VOLATILE;
ALTER FUNCTION public.aldeem_customer_directory(text, boolean, integer, integer) VOLATILE;
ALTER FUNCTION public.aldeem_invoice_item_stock(uuid[], uuid) VOLATILE;
ALTER FUNCTION public.brand_finance_item_sales(uuid, text, uuid) VOLATILE;
ALTER FUNCTION public.brand_finance_period_sales(uuid, date, date, integer) VOLATILE;
ALTER FUNCTION public.erp_food_safety_read(uuid, date, date, text, uuid) VOLATILE;
ALTER FUNCTION public.erp_points_read(uuid, text, text) VOLATILE;

COMMIT;
