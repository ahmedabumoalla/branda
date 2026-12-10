BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '30s';

-- A purchase return by an employee holding «مرتجع» on مرتجعات المشتريات (purchases.return) stopped at the refund poster,
-- which admitted only the owner, manager and accountant finance roles ("Finance manager required"). The poster now also
-- admits a caller whose current employee call was granted purchases.return, and only for a refund of a purchase document.
-- The live definition is edited in place: the migration stops if the expected condition is not found
DO $edit$
DECLARE
  f regprocedure := 'brand_finance_private.post_refund_before_purchase_services(uuid,jsonb,uuid)'::regprocedure;
  d text := pg_get_functiondef(f);
  old text := $o$AND NOT coalesce(brand_finance_private.mind_pos_direct_refund(p_cafe,p_payload),false)) THEN RAISE EXCEPTION 'Finance manager required'$o$;
  new text := $n$AND NOT coalesce(brand_finance_private.mind_pos_direct_refund(p_cafe,p_payload),false) AND NOT (employee_access_private.scoped_key(p_cafe,'purchases.return') AND EXISTS(SELECT 1 FROM public.bf_documents WHERE cafe_id=p_cafe AND id=(p_payload->>'documentId')::uuid AND kind='purchase'))) THEN RAISE EXCEPTION 'Finance manager required'$n$;
BEGIN
  IF (length(d) - length(replace(d, old, ''))) / length(old) <> 1 THEN RAISE EXCEPTION 'refund poster changed: expected condition not found once'; END IF;
  EXECUTE replace(d, old, new);
END $edit$;

COMMIT;
