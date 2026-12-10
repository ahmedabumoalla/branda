BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '30s';

-- Aldeem: approving an employee advance pays the cash out of the chosen treasury, and cancelling an approved advance
-- puts it back, so both follow «تحصيل وسداد» on «مسيرات الرواتب» like every other payroll cash movement
-- HR keeps reviewing, editing and refusing advance requests with «اعتماد»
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
 result:=erp_branch_private.erp_payroll_write_before_scope($1,$2,$3,$4);RETURN result; END$function$;

COMMIT;
