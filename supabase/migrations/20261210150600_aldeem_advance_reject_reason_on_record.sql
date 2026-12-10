BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '30s';

-- Payroll events are immutable once written, so the reason of a refused advance request lives on the request itself
-- as decisionNote: editing and resending the request replaces the payload and clears it
-- Replaces 20261210150500, whose event update was refused for every Aldeem refusal or cancellation carrying a note
CREATE OR REPLACE FUNCTION public.erp_payroll_write(p_cafe_id uuid, p_action text, p_data jsonb, p_request_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$DECLARE result jsonb;need text;loan_status text;self_request boolean:=false;BEGIN PERFORM erp_branch_private.enter($1);PERFORM erp_branch_private.assert_context($1);PERFORM erp_branch_private.assert_input($1,$3);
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
 IF $1=aldeem_people_private.cafe() AND $2='reject' AND $3->>'kind'='loan' THEN
  SELECT EXISTS(SELECT 1 FROM public.erp_payroll_records WHERE cafe_id=$1 AND kind='loan' AND id=nullif($3->>'id','')::uuid AND payload->>'source'='self') INTO self_request;
  IF self_request AND btrim(coalesce($3->>'note',''))='' THEN RAISE EXCEPTION 'اكتب سبب الرفض ليظهر للموظف';END IF;
 END IF;
 result:=erp_branch_private.erp_payroll_write_before_scope($1,$2,$3,$4);
 IF self_request THEN
  UPDATE public.erp_payroll_records SET payload=payload||jsonb_build_object('decisionNote',left(btrim($3->>'note'),2000))
   WHERE cafe_id=$1 AND kind='loan' AND id=nullif($3->>'id','')::uuid AND status='rejected';
 END IF;
 RETURN result; END$function$;

DO $self$
DECLARE d text := pg_get_functiondef('public.aldeem_employee_self_file(date)'::regprocedure);
  o1 text := $o$(SELECT ev.detail->>'note' FROM public.erp_payroll_events ev WHERE ev.cafe_id = c AND ev.record_id = p.id AND ev.action = 'reject' ORDER BY ev.id DESC LIMIT 1)$o$;
  n1 text := $n$nullif(p.payload->>'decisionNote', '')$n$;
BEGIN
  IF position(o1 IN d) = 0 THEN RAISE EXCEPTION 'self file anchor missing'; END IF;
  EXECUTE replace(d, o1, n1);
END $self$;

COMMIT;
