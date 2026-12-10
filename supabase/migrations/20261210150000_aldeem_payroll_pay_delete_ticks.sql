BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '30s';

-- Aldeem payroll and attendance buttons that only the owner could use, now behind their own ticks in «الصلاحيات»:
-- - «مسيرات الرواتب»: «حذف» removes a draft or rejected record, «تحصيل وسداد» pays salaries, reverses a payment, collects
--   and reverses advance repayments and reads the bank transfer file. «اعتماد» keeps approve, reject, cancel and renew, and
--   no longer pays: approving and paying are separate duties. «تعديل» also opens the record attachments
-- - «الحضور والإجازات»: «حذف» deletes what the attendance pages offer to delete, «تعديل» also opens attachments
-- The page matrix is extended from its live definition so rows added by other migrations stay

DO $matrix$
DECLARE
  d text := pg_get_functiondef('aldeem_people_private.page_matrix()'::regprocedure);
  extra text := '';
  r record;
  tail int;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    ('employee-payroll', 'delete', 'erp', 'payroll', 'delete'),
    ('employee-payroll', 'pay', 'erp', 'payroll', 'approve'),
    ('employee-payroll', 'update', 'erp', 'payroll', 'files'),
    ('employee-schedules', 'delete', 'erp', 'attendance', 'delete'),
    ('employee-schedules', 'update', 'erp', 'attendance', 'files')) v(section, action, kind, a, b)
  LOOP
    CONTINUE WHEN EXISTS (SELECT 1 FROM aldeem_people_private.page_matrix() m WHERE m.section = r.section AND m.action = r.action AND m.kind = r.kind AND m.a IS NOT DISTINCT FROM r.a AND m.b IS NOT DISTINCT FROM r.b);
    extra := extra || format(E',\n(%L,%L,%L,%L,%L)', r.section, r.action, r.kind, r.a, r.b);
  END LOOP;
  IF extra <> '' THEN
    tail := length(d) - position(reverse('$function$') IN reverse(d)) - length('$function$') + 1;
    IF tail <= 0 OR right(rtrim(left(d, tail), E' \n'), 1) <> ')' THEN RAISE EXCEPTION 'page_matrix layout changed'; END IF;
    EXECUTE rtrim(left(d, tail), E' \n') || extra || E'\n' || substr(d, tail + 1);
  END IF;
END $matrix$;
REVOKE ALL ON FUNCTION aldeem_people_private.page_matrix() FROM PUBLIC, anon, authenticated, service_role;

-- Any payroll write tick passes the first gate; the database grant of each operation and the Aldeem tick of each button
-- decide below (a «تحصيل وسداد» holder reaches payment without «اعتماد», and the reverse)
CREATE OR REPLACE FUNCTION erp_payroll_private.authorize(p_cafe uuid, p_write boolean DEFAULT false, p_approve boolean DEFAULT false)
 RETURNS text
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
DECLARE r text;BEGIN r:=brand_finance_private.role_for(p_cafe);IF auth.uid() IS NULL OR (coalesce(r,'') NOT IN('owner','manager','accountant','auditor') AND NOT aldeem_people_private.section_allowed(p_cafe,ARRAY['employee-payroll'],ARRAY['view'])) OR(p_write AND coalesce(r,'') NOT IN('owner','manager','accountant') AND NOT aldeem_people_private.section_allowed(p_cafe,ARRAY['employee-payroll'],ARRAY['create','update','delete','approve','pay'])) OR(p_approve AND coalesce(r,'') NOT IN('owner','manager') AND NOT aldeem_people_private.section_allowed(p_cafe,ARRAY['employee-payroll'],ARRAY['approve','pay'])) THEN RAISE EXCEPTION 'لا تملك صلاحية المرتبات المطلوبة' USING ERRCODE='42501';END IF;RETURN r;END $function$;

CREATE OR REPLACE FUNCTION public.erp_payroll_write(p_cafe_id uuid, p_action text, p_data jsonb, p_request_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$DECLARE result jsonb;need text;BEGIN PERFORM erp_branch_private.enter($1);PERFORM erp_branch_private.assert_context($1);PERFORM erp_branch_private.assert_input($1,$3);
 -- Aldeem employees: each payroll button needs its own tick on «مسيرات الرواتب»
 IF $1=aldeem_people_private.cafe() AND EXISTS(SELECT 1 FROM public.erp_hr_employees WHERE cafe_id=$1 AND user_id=auth.uid() AND active) AND brand_finance_private.role_for($1) IS DISTINCT FROM 'owner' THEN
  need:=CASE WHEN $2 IN('pay','reverse_payment','repay','reverse_repayment') THEN 'pay' WHEN $2 IN('approve','reject','cancel','renew') THEN 'approve' WHEN $2='delete' THEN 'delete' END;
  IF need IS NOT NULL AND NOT aldeem_people_private.section_allowed($1,ARRAY['employee-payroll'],ARRAY[need]) THEN
   RAISE EXCEPTION 'لا تملك صلاحية «%» في مسيرات الرواتب',CASE need WHEN 'pay' THEN 'تحصيل وسداد' WHEN 'approve' THEN 'اعتماد' ELSE 'حذف' END USING ERRCODE='42501';
  END IF;
 END IF;
 result:=erp_branch_private.erp_payroll_write_before_scope($1,$2,$3,$4);RETURN result; END$function$;

-- The payroll page learns whether the employee may pay, apart from approving
DO $read$
DECLARE d text := pg_get_functiondef('erp_branch_private.erp_payroll_read_before_scope(uuid)'::regprocedure);
  old text := $o$answer:=answer||jsonb_build_object('canSettings',aldeem_people_private.section_allowed(p_cafe_id,ARRAY['config-payroll'],ARRAY['update']));END IF;RETURN answer;$o$;
  new text := $n$answer:=answer||jsonb_build_object('canSettings',aldeem_people_private.section_allowed(p_cafe_id,ARRAY['config-payroll'],ARRAY['update']),'canPay',coalesce((answer->>'canPay')::boolean,true) AND aldeem_people_private.section_allowed(p_cafe_id,ARRAY['employee-payroll'],ARRAY['pay']));END IF;IF NOT answer ? 'canPay' THEN answer:=answer||jsonb_build_object('canPay',coalesce((answer->>'canApprove')::boolean,false));END IF;RETURN answer;$n$;
BEGIN
  IF position(old IN d) = 0 THEN RAISE EXCEPTION 'payroll read anchor missing'; END IF;
  EXECUTE replace(d, old, new);
END $read$;

-- The bank transfer file carries every IBAN and is a payment instruction: it needs «تحصيل وسداد»
DO $bank$
DECLARE d text := pg_get_functiondef('public.aldeem_payroll_bank_file(uuid,uuid,boolean)'::regprocedure);
  old text := $o$PERFORM aldeem_people_private.section_gate(p_cafe, ARRAY['employee-payroll'], ARRAY['view']);$o$;
  new text := $n$PERFORM aldeem_people_private.section_gate(p_cafe, ARRAY['employee-payroll'], ARRAY['view']);
  IF NOT aldeem_people_private.section_allowed(p_cafe, ARRAY['employee-payroll'], ARRAY['pay']) THEN
    RAISE EXCEPTION 'ملف البنك للرواتب يحتاج صلاحية «تحصيل وسداد» في مسيرات الرواتب' USING ERRCODE = '42501';
  END IF;$n$;
BEGIN
  IF position(old IN d) = 0 THEN RAISE EXCEPTION 'bank file anchor missing'; END IF;
  EXECUTE replace(d, old, new);
END $bank$;

-- Attendance attachments follow «إضافة» or «تعديل» on «الحضور والإجازات» (there is no attachments tick)
DO $att$
DECLARE d text := pg_get_functiondef('erp_attendance_private.capabilities(uuid,text,boolean)'::regprocedure);
  old text := $o$aldeem_people_private.section_allowed(p_cafe,ARRAY['employee-schedules'],ARRAY[action]) END;$o$;
  new text := $n$aldeem_people_private.section_allowed(p_cafe,ARRAY['employee-schedules'],CASE WHEN action='files' THEN ARRAY['create','update'] ELSE ARRAY[action] END) END;$n$;
BEGIN
  IF position(old IN d) = 0 THEN RAISE EXCEPTION 'attendance capabilities anchor missing'; END IF;
  EXECUTE replace(d, old, new);
END $att$;

-- Employees who hold these pages get the new database grants of their ticks now
DO $resync$
DECLARE e uuid;
BEGIN
  FOR e IN SELECT DISTINCT t.id FROM public.erp_hr_employees t, aldeem_people_private.employee_actions(t.id) a
    WHERE t.cafe_id = aldeem_people_private.cafe() AND a.section IN ('employee-payroll', 'employee-schedules') LOOP
    PERFORM aldeem_people_private.sync_role(e); PERFORM aldeem_people_private.sync_staff(e);
  END LOOP;
END $resync$;

COMMIT;
