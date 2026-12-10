BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '30s';

-- Aldeem «حذف الموظف» without purge: when what is left includes approved records, say so and point to deactivation
DO $del$
DECLARE d text := pg_get_functiondef('public.aldeem_employee_delete(uuid,integer,boolean)'::regprocedure);
  o1 text := $o$  IF jsonb_array_length(left_links) > 0 THEN
    RAISE EXCEPTION$o$;
  n1 text := $n$  IF EXISTS (SELECT 1 FROM jsonb_array_elements(left_links) x WHERE (x->>'locked')::int > 0) THEN
    RAISE EXCEPTION 'لا يُحذف الموظف لأن له سجلات معتمدة في %، عطّله بدلًا من حذفه',
      (SELECT string_agg(x->>'label', ' و') FROM jsonb_array_elements(left_links) x WHERE (x->>'locked')::int > 0) USING ERRCODE = '23503';
  END IF;
  IF jsonb_array_length(left_links) > 0 THEN
    RAISE EXCEPTION$n$;
BEGIN
  IF position(o1 IN d) = 0 THEN RAISE EXCEPTION 'employee delete anchor missing'; END IF;
  EXECUTE replace(d, o1, n1);
END $del$;

COMMIT;
