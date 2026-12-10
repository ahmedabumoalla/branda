-- Aldeem: saving and issuing a sales invoice follow the «فواتير المبيعات» ticks themselves. The shared permission key
-- sales.create is also granted by the quotes page, so an employee whose invoice create tick was removed could still
-- draft and issue invoices while holding the quote tick. Converting a quote already checks the invoice create tick
-- (brand_finance_convert_quote), so it keeps working for employees who may create invoices. Other brands are untouched
BEGIN;
SET LOCAL lock_timeout='2s';
SET LOCAL statement_timeout='30s';

CREATE OR REPLACE FUNCTION public.brand_finance_save_invoice_draft(p_cafe_id uuid, p_id uuid, p_revision integer, p_payload jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
 -- A new draft or the employee's own open draft needs the create tick, anyone else's draft needs the update tick
 PERFORM aldeem_people_private.section_gate(p_cafe_id, ARRAY['sales-invoices'], ARRAY[CASE WHEN coalesce(p_revision, 0) = 0
   OR (EXISTS (SELECT 1 FROM public.bf_invoice_drafts d WHERE d.cafe_id = p_cafe_id AND d.id = p_id AND d.created_by = auth.uid())
     AND NOT EXISTS (SELECT 1 FROM public.bf_company_invoices i WHERE i.cafe_id = p_cafe_id AND i.draft_id = p_id)) THEN 'create' ELSE 'update' END]);
 RETURN employee_access_private.invoke('brand_finance_save_invoice_draft',jsonb_build_object('p_cafe_id',p_cafe_id,'p_id',p_id,'p_revision',p_revision,'p_payload',p_payload));
END
$function$;

CREATE OR REPLACE FUNCTION public.brand_finance_issue_company_invoice(p_cafe_id uuid, p_draft_id uuid, p_revision integer, p_expected_total numeric)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
 PERFORM aldeem_people_private.section_gate(p_cafe_id, ARRAY['sales-invoices'], ARRAY['create']);
 RETURN employee_access_private.invoke('brand_finance_issue_company_invoice',jsonb_build_object('p_cafe_id',p_cafe_id,'p_draft_id',p_draft_id,'p_revision',p_revision,'p_expected_total',p_expected_total));
END
$function$;

COMMIT;
