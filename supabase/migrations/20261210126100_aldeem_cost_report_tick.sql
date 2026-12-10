BEGIN;
SET LOCAL lock_timeout='2s';
SET LOCAL statement_timeout='30s';
-- The cost centre report sits on «التقارير» beside the trial balance: the «التقارير: عرض» tick opens it as it already opens
-- the general ledger (erp_accounting_report_before_scope); without the tick the accounting read check stays as before
CREATE OR REPLACE FUNCTION erp_branch_private.erp_accounting_cost_report_before_scope(p_cafe_id uuid, p_from date, p_to date, p_center uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$DECLARE answer jsonb;BEGIN
 IF NOT aldeem_people_private.section_allowed(p_cafe_id,ARRAY['finance-reports'],ARRAY['view']) THEN PERFORM erp_accounting_private.authorize(p_cafe_id); END IF;
 IF p_from IS NULL OR p_to IS NULL OR NOT isfinite(p_from) OR NOT isfinite(p_to) OR p_from>p_to OR p_to-p_from>3660 THEN RAISE EXCEPTION 'حدد فترة تقرير صحيحة لا تتجاوز عشر سنوات';END IF;
 IF p_center IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.erp_cost_centers WHERE cafe_id=p_cafe_id AND id=p_center) THEN RAISE EXCEPTION 'مركز التكلفة غير متاح';END IF;
 WITH RECURSIVE selected AS(SELECT id FROM public.erp_cost_centers WHERE cafe_id=p_cafe_id AND id=p_center UNION ALL SELECT c.id FROM public.erp_cost_centers c JOIN selected s ON c.parent_id=s.id WHERE c.cafe_id=p_cafe_id),
 source AS(SELECT a.cost_center_id,(doc.created_at AT TIME ZONE 'Asia/Riyadh')::date dated,(line->>'debit')::numeric*a.percentage/100 debit,(line->>'credit')::numeric*a.percentage/100 credit FROM public.erp_accounting_allocations a JOIN public.bf_gl_drafts d ON d.cafe_id=a.cafe_id AND d.id=a.draft_id JOIN public.bf_documents doc ON doc.cafe_id=d.cafe_id AND doc.id=d.document_id CROSS JOIN LATERAL jsonb_array_elements(d.lines) WITH ORDINALITY x(line,n) WHERE a.cafe_id=p_cafe_id AND n=a.line_index+1
 UNION ALL SELECT a.cost_center_id,(doc.created_at AT TIME ZONE 'Asia/Riyadh')::date,(line->>'credit')::numeric*a.percentage/100,(line->>'debit')::numeric*a.percentage/100 FROM public.erp_accounting_allocations a JOIN public.bf_gl_drafts d ON d.cafe_id=a.cafe_id AND d.id=a.draft_id JOIN public.bf_documents doc ON doc.cafe_id=d.cafe_id AND doc.id=d.reversal_document_id CROSS JOIN LATERAL jsonb_array_elements(d.lines) WITH ORDINALITY x(line,n) WHERE a.cafe_id=p_cafe_id AND n=a.line_index+1),
 totals AS(SELECT c.id,c.code,c.name,c.is_group,c.parent_id,coalesce(sum(s.debit-s.credit) FILTER(WHERE s.dated<p_from),0) opening,coalesce(sum(s.debit) FILTER(WHERE s.dated BETWEEN p_from AND p_to),0) debit,coalesce(sum(s.credit) FILTER(WHERE s.dated BETWEEN p_from AND p_to),0) credit,coalesce(sum(s.debit-s.credit) FILTER(WHERE s.dated<=p_to),0) closing FROM public.erp_cost_centers c LEFT JOIN source s ON s.cost_center_id=c.id WHERE c.cafe_id=p_cafe_id AND(p_center IS NULL OR c.id IN(SELECT id FROM selected)) GROUP BY c.id)
 SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY code),'[]') INTO answer FROM totals t;
 RETURN jsonb_build_object('from',p_from,'to',p_to,'centerId',p_center,'currency','SAR','rows',answer);
END $function$;
COMMIT;
