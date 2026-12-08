-- Khayal Aldeem sales invoices: an employee the owner ticked for the sales pages can use them whatever his finance role card is
-- (2026-12-08, user's demand that the sales page shows no error for the owner, an authorised employee or maintenance). Rehearsal
-- found a warehouse-role employee with the sales ticks refused the invoice context, the invoice settings read, the invoice
-- details, attachments and issuing, because these functions list finance roles only. The 2026-12-07 fix made the job role decide
-- the finance role; this one makes the ticks enough on the sales functions, for Aldeem only. Printing a till invoice no longer
-- needs the till role: a sales employee records its first print, every other tax-correction operation keeps the counter check.
-- Retrying an issue that the database refused re-saves the employee's own unissued draft with the add tick alone.
BEGIN;

CREATE OR REPLACE FUNCTION aldeem_sales_private.ticked(c uuid, p_actions text[]) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO ''
AS $$ SELECT EXISTS (SELECT 1 FROM public.cafes WHERE id = c AND slug = 'khayal-aldeem')
  AND aldeem_people_private.section_allowed(c, ARRAY['sales-invoices','sales-quotes','sales-returns'], p_actions) $$;
REVOKE ALL ON FUNCTION aldeem_sales_private.ticked(uuid, text[]) FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION pg_temp.patch(p_fn regprocedure, p_anchor text, p_replacement text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE d text := pg_get_functiondef(p_fn); n int := (length(d) - length(replace(d, p_anchor, ''))) / length(p_anchor);
BEGIN
  IF n <> 1 THEN RAISE EXCEPTION 'anchor in % found % times: %', p_fn, n, left(p_anchor, 90); END IF;
  EXECUTE replace(d, p_anchor, p_replacement);
END $$;

SELECT pg_temp.patch($p$erp_inventory_private.invoice_context_before_sales(uuid,uuid,uuid[])$p$::regprocedure,
  $p$IF auth.uid() IS NULL OR coalesce(brand_finance_private.role_for(p_cafe_id),'') NOT IN('owner','manager','accountant','auditor') THEN$p$,
  $p$IF auth.uid() IS NULL OR (coalesce(brand_finance_private.role_for(p_cafe_id),'') NOT IN('owner','manager','accountant','auditor') AND NOT aldeem_sales_private.ticked(p_cafe_id,ARRAY['view','create','update'])) THEN$p$);
SELECT pg_temp.patch($p$brand_finance_private.invoice_detail_before_amendment(uuid,uuid)$p$::regprocedure,
  $p$IF auth.uid() IS NULL OR coalesce(brand_finance_private.role_for(p_cafe_id),'') NOT IN ('owner','manager','accountant','auditor') THEN$p$,
  $p$IF auth.uid() IS NULL OR (coalesce(brand_finance_private.role_for(p_cafe_id),'') NOT IN ('owner','manager','accountant','auditor') AND NOT aldeem_sales_private.ticked(p_cafe_id,ARRAY['view','create','update'])) THEN$p$);
SELECT pg_temp.patch($p$public.brand_finance_company_file(uuid,text,uuid,text,bigint)$p$::regprocedure,
  $p$IF auth.uid() IS NULL OR coalesce(brand_finance_private.role_for(p_cafe_id),'') NOT IN ('owner','manager','accountant') THEN$p$,
  $p$IF auth.uid() IS NULL OR (coalesce(brand_finance_private.role_for(p_cafe_id),'') NOT IN ('owner','manager','accountant') AND NOT aldeem_sales_private.ticked(p_cafe_id,ARRAY['create','update'])) THEN$p$);
SELECT pg_temp.patch($p$public.brand_finance_invoice_settings(uuid,text,jsonb,integer)$p$::regprocedure,
  $p$IF auth.uid() IS NULL OR coalesce(role_name,'') NOT IN('owner','manager','accountant','auditor') THEN$p$,
  $p$IF auth.uid() IS NULL OR (coalesce(role_name,'') NOT IN('owner','manager','accountant','auditor') AND NOT (p_action='get' AND aldeem_sales_private.ticked(p_cafe_id,ARRAY['view','create','update']))) THEN$p$);
SELECT pg_temp.patch($p$public.brand_finance_invoice_line_notes(uuid,text,jsonb,integer)$p$::regprocedure,
  $p$IF auth.uid() IS NULL OR coalesce(role_name,'') NOT IN('owner','manager','accountant','auditor') THEN$p$,
  $p$IF auth.uid() IS NULL OR (coalesce(role_name,'') NOT IN('owner','manager','accountant','auditor') AND NOT (p_action IN('get','options') AND aldeem_sales_private.ticked(p_cafe_id,ARRAY['view','create','update']))) THEN$p$);
SELECT pg_temp.patch($p$public.brand_finance_set_invoice_line_notes(uuid,uuid,integer,integer,jsonb)$p$::regprocedure,
  $p$IF auth.uid() IS NULL OR coalesce(role_name,'') NOT IN('owner','manager','accountant') THEN$p$,
  $p$IF auth.uid() IS NULL OR (coalesce(role_name,'') NOT IN('owner','manager','accountant') AND NOT aldeem_sales_private.ticked(p_cafe_id,ARRAY['create','update'])) THEN$p$);
SELECT pg_temp.patch($p$public.brand_finance_copy_invoice_line_notes(uuid,uuid,uuid,integer)$p$::regprocedure,
  $p$IF auth.uid() IS NULL OR coalesce(brand_finance_private.role_for(p_cafe_id),'') NOT IN('owner','manager','accountant') THEN$p$,
  $p$IF auth.uid() IS NULL OR (coalesce(brand_finance_private.role_for(p_cafe_id),'') NOT IN('owner','manager','accountant') AND NOT aldeem_sales_private.ticked(p_cafe_id,ARRAY['create','update'])) THEN$p$);
SELECT pg_temp.patch($p$employee_access_private.original_brand_finance_invoice_extensions(uuid,uuid,text,jsonb)$p$::regprocedure,
  $p$IF auth.uid() IS NULL OR coalesce(brand_finance_private.role_for(p_cafe_id),'') NOT IN('owner','manager','accountant','auditor') THEN$p$,
  $p$IF auth.uid() IS NULL OR (coalesce(brand_finance_private.role_for(p_cafe_id),'') NOT IN('owner','manager','accountant','auditor') AND NOT aldeem_sales_private.ticked(p_cafe_id,ARRAY['view','create','update'])) THEN$p$);
SELECT pg_temp.patch($p$employee_access_private.original_brand_finance_invoice_extensions(uuid,uuid,text,jsonb)$p$::regprocedure,
  $p$IF brand_finance_private.role_for(p_cafe_id) NOT IN('owner','manager','accountant') THEN$p$,
  $p$IF brand_finance_private.role_for(p_cafe_id) NOT IN('owner','manager','accountant') AND NOT aldeem_sales_private.ticked(p_cafe_id,ARRAY['create','update']) THEN$p$);
SELECT pg_temp.patch($p$public.brand_finance_claim_company_email(uuid,uuid)$p$::regprocedure,
  $p$IF auth.uid() IS NULL OR coalesce(brand_finance_private.role_for(p_cafe_id),'') NOT IN('owner','manager','accountant') THEN$p$,
  $p$IF auth.uid() IS NULL OR (coalesce(brand_finance_private.role_for(p_cafe_id),'') NOT IN('owner','manager','accountant') AND NOT aldeem_sales_private.ticked(p_cafe_id,ARRAY['create','update'])) THEN$p$);
SELECT pg_temp.patch($p$brand_finance_private.issue_manual_invoice_shipping_actor(uuid,boolean,uuid,uuid,integer,numeric,uuid,text)$p$::regprocedure,
  $p$IF p_actor IS NULL OR coalesce(brand_finance_private.invoice_actor_role(p_cafe_id,p_actor),'') NOT IN ('owner','manager','accountant')$p$,
  $p$IF p_actor IS NULL OR (coalesce(brand_finance_private.invoice_actor_role(p_cafe_id,p_actor),'') NOT IN ('owner','manager','accountant') AND NOT (p_actor = auth.uid() AND aldeem_sales_private.ticked(p_cafe_id,ARRAY['create'])))$p$);
SELECT pg_temp.patch($p$brand_finance_private.issue_company_invoice_actor(uuid,boolean,uuid,uuid,integer,numeric,uuid,text)$p$::regprocedure,
  $p$IF p_actor IS NULL OR coalesce(brand_finance_private.invoice_actor_role(p_cafe_id,p_actor),'') NOT IN ('owner','manager','accountant')$p$,
  $p$IF p_actor IS NULL OR (coalesce(brand_finance_private.invoice_actor_role(p_cafe_id,p_actor),'') NOT IN ('owner','manager','accountant') AND NOT (p_actor = auth.uid() AND aldeem_sales_private.ticked(p_cafe_id,ARRAY['create'])))$p$);
SELECT pg_temp.patch($p$public.aldeem_cashier_tax(uuid,text,jsonb)$p$::regprocedure,
  $p$DECLARE role_name text:=aldeem_pos_private.role_for(p_cafe);$p$,
  $p$DECLARE role_name text;$p$);
SELECT pg_temp.patch($p$public.aldeem_cashier_tax(uuid,text,jsonb)$p$::regprocedure,
  $p$BEGIN
 IF p_op IS NULL OR jsonb_typeof(p_input) IS DISTINCT FROM 'object'$p$,
  $p$BEGIN
 BEGIN role_name:=aldeem_pos_private.role_for(p_cafe);
 EXCEPTION WHEN insufficient_privilege THEN
  IF p_op='stamp' AND aldeem_people_private.section_allowed(p_cafe,ARRAY['sales-invoices','sales-returns','customer-balances'],ARRAY['view','create','update']) THEN role_name:=NULL; ELSE RAISE; END IF;
 END;
 IF p_op IS NULL OR jsonb_typeof(p_input) IS DISTINCT FROM 'object'$p$);
SELECT pg_temp.patch($p$public.aldeem_cashier_tax(uuid,text,jsonb)$p$::regprocedure,
  $p$pt:=aldeem_pos_private.point(p_cafe,pid);$p$,
  $p$IF p_op<>'stamp' THEN pt:=aldeem_pos_private.point(p_cafe,pid); END IF;$p$);
SELECT pg_temp.patch($p$employee_access_private.rpc_keys(uuid,text,jsonb)$p$::regprocedure,
  $p$ELSIF f='brand_finance_save_invoice_draft' THEN RETURN ARRAY[CASE WHEN coalesce((j->>'p_revision')::integer,0)=0 THEN 'sales.create' ELSE 'sales.update' END];$p$,
  $p$ELSIF f='brand_finance_save_invoice_draft' THEN RETURN ARRAY[CASE WHEN coalesce((j->>'p_revision')::integer,0)=0 OR (EXISTS(SELECT 1 FROM public.cafes WHERE id=c AND slug='khayal-aldeem') AND EXISTS(SELECT 1 FROM public.bf_invoice_drafts d WHERE d.cafe_id=c AND d.id=nullif(j->>'p_id','')::uuid AND d.created_by=auth.uid()) AND NOT EXISTS(SELECT 1 FROM public.bf_company_invoices i WHERE i.cafe_id=c AND i.draft_id=nullif(j->>'p_id','')::uuid)) THEN 'sales.create' ELSE 'sales.update' END];$p$);

COMMIT;
