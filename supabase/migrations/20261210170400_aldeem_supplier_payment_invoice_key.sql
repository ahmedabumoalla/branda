BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '30s';

-- «سداد دفعة» against a chosen purchase invoice settles it through brand_finance_execute('settlement'); without a kind the
-- employee gate reads that settlement as a customer collection (sales.pay) and refused an employee who holds only the
-- supplier payment tick (suppliers-directory pay -> suppliers.pay). The purchase payment now names it a supplier payment,
-- so the nested gate asks for the same suppliers.pay the payment itself was admitted with; the settlement body ignores the field
DO $migration$
DECLARE def text := pg_get_functiondef('erp_purchase_private.payment(uuid,jsonb)'::regprocedure);
  old text := $a$jsonb_build_object('documentId',invoice,'accountId',aid,'amount',amount,'note',p->>'note')$a$;
  new text := $b$jsonb_build_object('documentId',invoice,'accountId',aid,'amount',amount,'note',p->>'note','kind','payment')$b$;
  n int;
BEGIN
  n := (length(def) - length(replace(def, old, ''))) / length(old);
  IF n <> 1 THEN RAISE EXCEPTION 'erp_purchase_private.payment: expected one settlement call, found %', n; END IF;
  EXECUTE replace(def, old, new);
END $migration$;

COMMIT;
