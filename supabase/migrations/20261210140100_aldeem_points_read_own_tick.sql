BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '30s';

-- Khayal Aldeem: «نقاط العملاء» reads the whole points ledger, every customer's balance and the branch totals through
-- erp_points_read, and only that page calls it. The gate accepted the view of «إدارة العملاء» or «أرصدة العملاء» as well,
-- so an employee given only the customer directory could read the points page by calling the function. It now answers to
-- the page's own view tick. Other brands are untouched (the gate does nothing outside Aldeem)
DO $m$
DECLARE d text := pg_get_functiondef('public.erp_points_read(uuid,text,text)'::regprocedure);
  a text := $a$ARRAY['customer-points','customer-management','customer-balances']$a$;
BEGIN
  IF (length(d) - length(replace(d, a, ''))) / length(a) <> 2 THEN RAISE EXCEPTION 'erp_points_read gate anchor not found twice'; END IF;
  EXECUTE replace(d, a, $b$ARRAY['customer-points']$b$);
END $m$;

COMMIT;
