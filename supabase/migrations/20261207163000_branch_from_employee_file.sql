-- User report 2026-12-07 (خيال الديم): an employee opening purchases was refused with «اختر فرع العمل» although his file
-- names his branch. When he has not picked a branch, the branch on his active employee file is used, still checked by
-- branch_allowed. Owners, managers and users who picked a branch are unchanged
CREATE OR REPLACE FUNCTION erp_branch_private.current_branch_core(c uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$DECLARE b uuid;j jsonb;BEGIN j:=erp_branch_private.job_context(c);IF j IS NOT NULL THEN b:=(j->>'branchId')::uuid;IF b IS NOT NULL AND NOT erp_branch_private.branch_allowed(c,b) THEN RAISE EXCEPTION 'Scheduled branch unauthorized' USING ERRCODE='42501';END IF;RETURN b;END IF;
 SELECT branch_id INTO b FROM public.erp_branch_scopes WHERE cafe_id=c AND user_id=auth.uid(); -- No branch picked yet: the branch on the employee file is his working branch
 IF b IS NULL THEN SELECT e.branch_id INTO b FROM public.erp_hr_employees e WHERE e.cafe_id=c AND e.user_id=auth.uid() AND e.active AND e.branch_id IS NOT NULL ORDER BY e.updated_at DESC LIMIT 1; END IF;
 IF b IS NOT NULL AND NOT erp_branch_private.branch_allowed(c,b) THEN RAISE EXCEPTION 'الفرع المختار غير متاح لك اختر فرعًا آخر' USING ERRCODE='42501';END IF;
 IF b IS NULL AND brand_finance_private.role_for(c) NOT IN('owner','manager') AND EXISTS(SELECT 1 FROM public.branches WHERE cafe_id=c AND active AND deleted_at IS NULL) THEN RAISE EXCEPTION 'اختر فرع العمل قبل متابعة العملية' USING ERRCODE='42501';END IF;RETURN b;
END $function$;
