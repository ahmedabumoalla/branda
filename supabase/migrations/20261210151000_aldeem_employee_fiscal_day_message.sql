BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '30s';

-- «بداية خاصة لسنة رصيد الإجازات» on the employee file: a day the month does not have (30 February, 31 April)
-- answered with the raw database error «date field value out of range»; it now says what to fix in Arabic
DO $v$
DECLARE fn regprocedure := (SELECT p.oid::regprocedure FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'erp_hr_private' AND p.proname = 'validate');
  d text := pg_get_functiondef(fn);
  o1 text := $o$IF p->>'fiscalMonth' IS NOT NULL THEN PERFORM make_date(2000,(p->>'fiscalMonth')::integer,(p->>'fiscalDay')::integer);END IF;$o$;
  n1 text := $n$IF p->>'fiscalMonth' IS NOT NULL AND (p->>'fiscalDay')::integer>extract(day FROM make_date(2000,(p->>'fiscalMonth')::integer,1)+interval '1 month -1 day')::integer THEN RAISE EXCEPTION 'اليوم المختار غير موجود في هذا الشهر لبداية سنة رصيد الإجازات';END IF;$n$;
BEGIN
  IF position(o1 IN d) = 0 THEN RAISE EXCEPTION 'hr validate anchor missing'; END IF;
  EXECUTE replace(d, o1, n1);
END $v$;

COMMIT;
