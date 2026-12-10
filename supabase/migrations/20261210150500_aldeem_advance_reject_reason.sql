BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '30s';

-- Aldeem: refusing an employee's own advance request needs a reason, and the employee reads it in «سلفي»
-- The note of a refusal or a cancellation is kept on its payroll event, where the history already lives
CREATE OR REPLACE FUNCTION public.erp_payroll_write(p_cafe_id uuid, p_action text, p_data jsonb, p_request_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$DECLARE result jsonb;need text;loan_status text;BEGIN PERFORM erp_branch_private.enter($1);PERFORM erp_branch_private.assert_context($1);PERFORM erp_branch_private.assert_input($1,$3);
 -- Aldeem employees: each payroll button needs its own tick on «مسيرات الرواتب»
 IF $1=aldeem_people_private.cafe() AND EXISTS(SELECT 1 FROM public.erp_hr_employees WHERE cafe_id=$1 AND user_id=auth.uid() AND active) AND brand_finance_private.role_for($1) IS DISTINCT FROM 'owner' THEN
  need:=CASE WHEN $2 IN('pay','reverse_payment','repay','reverse_repayment') THEN 'pay' WHEN $2 IN('approve','reject','cancel','renew') THEN 'approve' WHEN $2='delete' THEN 'delete' END;
  IF $2 IN('approve','cancel') AND $3->>'kind'='loan' THEN
   SELECT status INTO loan_status FROM public.erp_payroll_records WHERE cafe_id=$1 AND kind='loan' AND id=nullif($3->>'id','')::uuid;
   IF $2='approve' OR loan_status IN('active','approved') THEN need:='pay';END IF;
  END IF;
  IF need IS NOT NULL AND NOT aldeem_people_private.section_allowed($1,ARRAY['employee-payroll'],ARRAY[need]) THEN
   RAISE EXCEPTION 'لا تملك صلاحية «%» في مسيرات الرواتب',CASE need WHEN 'pay' THEN 'تحصيل وسداد' WHEN 'approve' THEN 'اعتماد' ELSE 'حذف' END USING ERRCODE='42501';
  END IF;
 END IF;
 IF $1=aldeem_people_private.cafe() AND $2='reject' AND $3->>'kind'='loan' AND btrim(coalesce($3->>'note',''))='' AND EXISTS(SELECT 1 FROM public.erp_payroll_records WHERE cafe_id=$1 AND kind='loan' AND id=nullif($3->>'id','')::uuid AND payload->>'source'='self') THEN
  RAISE EXCEPTION 'اكتب سبب الرفض ليظهر للموظف';
 END IF;
 result:=erp_branch_private.erp_payroll_write_before_scope($1,$2,$3,$4);
 IF $1=aldeem_people_private.cafe() AND $2 IN('reject','cancel') AND btrim(coalesce($3->>'note',''))<>'' THEN
  UPDATE public.erp_payroll_events SET detail=coalesce(detail,'{}'::jsonb)||jsonb_build_object('note',left(btrim($3->>'note'),2000))
   WHERE id=(SELECT max(id) FROM public.erp_payroll_events WHERE cafe_id=$1 AND record_id=nullif($3->>'id','')::uuid AND action=$2);
 END IF;
 RETURN result; END$function$;

DO $self$
DECLARE d text := pg_get_functiondef('public.aldeem_employee_self_file(date)'::regprocedure);
  o1 text := $o$'self', coalesce(p.payload->>'source', '') = 'self',$o$;
  n1 text := $n$'self', coalesce(p.payload->>'source', '') = 'self', 'decisionNote', CASE WHEN p.status = 'rejected' THEN (SELECT ev.detail->>'note' FROM public.erp_payroll_events ev WHERE ev.cafe_id = c AND ev.record_id = p.id AND ev.action = 'reject' ORDER BY ev.id DESC LIMIT 1) END,$n$;
BEGIN
  IF position(o1 IN d) = 0 THEN RAISE EXCEPTION 'self file anchor missing'; END IF;
  IF position('decisionNote' IN d) = 0 THEN EXECUTE replace(d, o1, n1); END IF;
END $self$;

COMMIT;
