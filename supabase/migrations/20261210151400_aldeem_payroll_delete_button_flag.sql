BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '30s';

-- «حذف» alone on «مسيرات الرواتب» deleted drafts in the database but the page never showed the button: the snapshot's
-- canWrite (and with it canDelete) only followed «إضافة» and «تعديل». It now also follows «حذف»; edit stays on canUpdate
DO $pr$
DECLARE d text := pg_get_functiondef('erp_branch_private.erp_payroll_read_before_scope(uuid)'::regprocedure);
  o1 text := $o$aldeem_people_private.section_allowed(p_cafe_id,ARRAY['employee-payroll'],ARRAY['create','update'])),'canApprove'$o$;
  n1 text := $n$aldeem_people_private.section_allowed(p_cafe_id,ARRAY['employee-payroll'],ARRAY['create','update','delete'])),'canApprove'$n$;
BEGIN
  IF position(o1 IN d) = 0 THEN RAISE EXCEPTION 'payroll read anchor missing'; END IF;
  EXECUTE replace(d, o1, n1);
END $pr$;

COMMIT;
