BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '30s';

-- Aldeem productive families: a cashier's counter receipt accepted any warehouse id sent from the browser. It is now recorded
-- only in the warehouse of a point of sale the employee runs or sells on, or in a warehouse where they hold «تسجيل الوارد»
CREATE FUNCTION pg_temp.patch(p_fn regprocedure, p_anchor text, p_replacement text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE d text := pg_get_functiondef(p_fn); n int := (length(d) - length(replace(d, p_anchor, ''))) / length(p_anchor);
BEGIN
  IF n <> 1 THEN RAISE EXCEPTION 'anchor in % found % times: %', p_fn, n, left(p_anchor, 90); END IF;
  EXECUTE replace(d, p_anchor, p_replacement);
END $$;

SELECT pg_temp.patch('public.aldeem_family_counter_receive(uuid, uuid, jsonb)'::regprocedure,
  $p$RAISE EXCEPTION 'مستودع نقطة البيع غير معروف'; END IF;$p$,
  $p$RAISE EXCEPTION 'مستودع نقطة البيع غير معروف'; END IF;
  IF brand_finance_private.role_for(c) <> 'owner' AND NOT ('receipt' = ANY (aldeem_pack_private.rights(c, w))) AND NOT EXISTS (
      SELECT 1 FROM aldeem_pos_private.points pt JOIN public.erp_hr_employees e ON e.cafe_id = pt.cafe_id AND e.user_id = auth.uid() AND e.active
      WHERE pt.cafe_id = c AND pt.warehouse_id = w AND pt.enabled
        AND (pt.employee_id = e.id OR EXISTS (SELECT 1 FROM aldeem_pos_private.point_sellers s WHERE s.cafe_id = c AND s.point_id = pt.id AND s.employee_id = e.id)))
    THEN RAISE EXCEPTION 'يسجل الاستلام في مستودع نقطة البيع التي تعمل عليها' USING ERRCODE = '42501'; END IF;$p$);

COMMIT;
