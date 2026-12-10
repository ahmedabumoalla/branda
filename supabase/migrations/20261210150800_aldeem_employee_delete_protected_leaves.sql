BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '30s';

-- Aldeem «حذف الموظف»: a leave or permission request that already carries an approval or refusal decision is protected
-- history (decisions are immutable), so it counts as locked instead of removable, and deleting with all data is refused
-- up front in Arabic instead of failing on the database link
DO $links$
DECLARE d text := pg_get_functiondef('aldeem_people_private.employee_links(uuid,uuid)'::regprocedure);
  o1 text := $o$(2, 'leaves', 'الإجازات والاستئذانات', 'delete', 'تسويات دخلت في مسير رواتب تُعالج من الرواتب',
      (SELECT count(*) FROM public.erp_att_leaves WHERE cafe_id = c AND employee_id = p_employee)
        + (SELECT count(*) FROM public.erp_att_settlements WHERE cafe_id = c AND employee_id = p_employee AND payroll_run_id IS NULL AND status <> 'consumed'),
      (SELECT count(*) FROM public.erp_att_settlements WHERE cafe_id = c AND employee_id = p_employee AND (payroll_run_id IS NOT NULL OR status = 'consumed'))),$o$;
  n1 text := $n$(2, 'leaves', 'الإجازات والاستئذانات', 'delete', 'الطلبات التي صدر فيها قرار سجل محمي والتسويات التي دخلت في مسير رواتب تُعالج من الرواتب',
      (SELECT count(*) FROM public.erp_att_leaves l WHERE l.cafe_id = c AND l.employee_id = p_employee AND NOT EXISTS (SELECT 1 FROM public.erp_att_leave_decisions x WHERE x.cafe_id = c AND x.leave_id = l.id))
        + (SELECT count(*) FROM public.erp_att_settlements WHERE cafe_id = c AND employee_id = p_employee AND payroll_run_id IS NULL AND status <> 'consumed'),
      (SELECT count(*) FROM public.erp_att_settlements WHERE cafe_id = c AND employee_id = p_employee AND (payroll_run_id IS NOT NULL OR status = 'consumed'))
        + (SELECT count(*) FROM public.erp_att_leaves l WHERE l.cafe_id = c AND l.employee_id = p_employee AND EXISTS (SELECT 1 FROM public.erp_att_leave_decisions x WHERE x.cafe_id = c AND x.leave_id = l.id))),$n$;
BEGIN
  IF position(o1 IN d) = 0 THEN RAISE EXCEPTION 'employee links anchor missing'; END IF;
  EXECUTE replace(d, o1, n1);
END $links$;

DO $unlink$
DECLARE d text := pg_get_functiondef('aldeem_people_private.employee_unlink(uuid,uuid,text)'::regprocedure);
  o1 text := $o$DELETE FROM public.erp_att_leaves WHERE cafe_id = c AND employee_id = p_employee;$o$;
  n1 text := $n$DELETE FROM public.erp_att_leaves l WHERE l.cafe_id = c AND l.employee_id = p_employee AND NOT EXISTS (SELECT 1 FROM public.erp_att_leave_decisions x WHERE x.cafe_id = c AND x.leave_id = l.id);$n$;
BEGIN
  IF position(o1 IN d) = 0 THEN RAISE EXCEPTION 'employee unlink anchor missing'; END IF;
  EXECUTE replace(d, o1, n1);
END $unlink$;

DO $del$
DECLARE d text := pg_get_functiondef('public.aldeem_employee_delete(uuid,integer,boolean)'::regprocedure);
  o1 text := $o$  IF p_purge THEN
    FOREACH k IN$o$;
  n1 text := $n$  IF p_purge THEN
    SELECT string_agg(x->>'label', ' و') INTO k FROM jsonb_array_elements(aldeem_people_private.employee_links(c, p_employee)) x WHERE (x->>'locked')::int > 0;
    IF k IS NOT NULL THEN
      RAISE EXCEPTION 'لا يُحذف الموظف لأن له سجلات معتمدة في %، عطّله بدلًا من حذفه', k USING ERRCODE = '23503';
    END IF;
    FOREACH k IN$n$;
BEGIN
  IF position(o1 IN d) = 0 THEN RAISE EXCEPTION 'employee delete anchor missing'; END IF;
  EXECUTE replace(d, o1, n1);
END $del$;

COMMIT;
