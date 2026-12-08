-- Khayal Aldeem sales form: the order source, shipping charge, line notes, customer last prices and the issued invoice read
-- also accept an employee the owner ticked for the sales pages (2026-12-08, same demand as 20261208210000). Opening a saved
-- draft loads these, and they listed finance roles only, so a sales employee whose job role is warehouse saw errors. Owner-only
-- settings saves (order source list, shipping settings) are unchanged. Uses aldeem_sales_private.ticked from 20261208210000.
BEGIN;

CREATE FUNCTION pg_temp.patch(p_fn regprocedure, p_anchor text, p_replacement text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE d text := pg_get_functiondef(p_fn); n int := (length(d) - length(replace(d, p_anchor, ''))) / length(p_anchor);
BEGIN
  IF n <> 1 THEN RAISE EXCEPTION 'anchor in % found % times: %', p_fn, n, left(p_anchor, 90); END IF;
  EXECUTE replace(d, p_anchor, p_replacement);
END $$;

SELECT pg_temp.patch($p$public.brand_finance_company_invoice(uuid,uuid)$p$::regprocedure,
  $p$IF auth.uid() IS NULL OR coalesce(brand_finance_private.role_for(p_cafe_id),'') NOT IN ('owner','manager','accountant') THEN$p$,
  $p$IF auth.uid() IS NULL OR (coalesce(brand_finance_private.role_for(p_cafe_id),'') NOT IN ('owner','manager','accountant') AND NOT aldeem_sales_private.ticked(p_cafe_id,ARRAY['view','create','update'])) THEN$p$);
SELECT pg_temp.patch($p$public.brand_finance_order_sources(uuid,text,jsonb,integer)$p$::regprocedure,
  $p$IF auth.uid() IS NULL OR coalesce(role_name,'') NOT IN('owner','manager','accountant','auditor') THEN$p$,
  $p$IF auth.uid() IS NULL OR (coalesce(role_name,'') NOT IN('owner','manager','accountant','auditor') AND NOT (p_action='get' AND aldeem_sales_private.ticked(p_cafe_id,ARRAY['view','create','update']))) THEN$p$);
SELECT pg_temp.patch($p$public.brand_finance_invoice_order_source_context(uuid,uuid)$p$::regprocedure,
  $p$IF auth.uid() IS NULL OR coalesce(role_name,'') NOT IN('owner','manager','accountant','auditor') THEN$p$,
  $p$IF auth.uid() IS NULL OR (coalesce(role_name,'') NOT IN('owner','manager','accountant','auditor') AND NOT aldeem_sales_private.ticked(p_cafe_id,ARRAY['view','create','update'])) THEN$p$);
SELECT pg_temp.patch($p$public.brand_finance_invoice_order_source(uuid,uuid)$p$::regprocedure,
  $p$IF auth.uid() IS NULL OR coalesce(role_name,'') NOT IN('owner','manager','accountant','auditor') THEN$p$,
  $p$IF auth.uid() IS NULL OR (coalesce(role_name,'') NOT IN('owner','manager','accountant','auditor') AND NOT aldeem_sales_private.ticked(p_cafe_id,ARRAY['view','create','update'])) THEN$p$);
SELECT pg_temp.patch($p$public.brand_finance_set_invoice_order_source(uuid,uuid,integer,uuid,integer)$p$::regprocedure,
  $p$IF auth.uid() IS NULL OR coalesce(role_name,'') NOT IN('owner','manager','accountant') THEN$p$,
  $p$IF auth.uid() IS NULL OR (coalesce(role_name,'') NOT IN('owner','manager','accountant') AND NOT aldeem_sales_private.ticked(p_cafe_id,ARRAY['create','update'])) THEN$p$);
SELECT pg_temp.patch($p$public.brand_finance_customer_sale_prices(uuid,uuid,uuid[])$p$::regprocedure,
  $p$IF auth.uid() IS NULL OR coalesce(brand_finance_private.role_for(p_cafe_id),'') NOT IN ('owner','manager','accountant') THEN$p$,
  $p$IF auth.uid() IS NULL OR (coalesce(brand_finance_private.role_for(p_cafe_id),'') NOT IN ('owner','manager','accountant') AND NOT aldeem_sales_private.ticked(p_cafe_id,ARRAY['view','create','update'])) THEN$p$);
SELECT pg_temp.patch($p$public.brand_finance_issued_line_notes(uuid,uuid)$p$::regprocedure,
  $p$IF auth.uid() IS NULL OR coalesce(role_name,'') NOT IN('owner','manager','accountant','auditor') THEN$p$,
  $p$IF auth.uid() IS NULL OR (coalesce(role_name,'') NOT IN('owner','manager','accountant','auditor') AND NOT aldeem_sales_private.ticked(p_cafe_id,ARRAY['view','create','update'])) THEN$p$);
SELECT pg_temp.patch($p$public.brand_finance_set_invoice_shipping_charge(uuid,uuid,integer,integer,integer,integer,jsonb)$p$::regprocedure,
  $p$IF auth.uid() IS NULL OR coalesce(brand_finance_private.role_for(p_cafe_id),'') NOT IN('owner','manager','accountant') THEN$p$,
  $p$IF auth.uid() IS NULL OR (coalesce(brand_finance_private.role_for(p_cafe_id),'') NOT IN('owner','manager','accountant') AND NOT aldeem_sales_private.ticked(p_cafe_id,ARRAY['create','update'])) THEN$p$);
SELECT pg_temp.patch($p$public.brand_finance_copy_invoice_shipping_charge(uuid,uuid,uuid,integer)$p$::regprocedure,
  $p$IF auth.uid() IS NULL OR coalesce(brand_finance_private.role_for(p_cafe_id),'') NOT IN('owner','manager','accountant') THEN$p$,
  $p$IF auth.uid() IS NULL OR (coalesce(brand_finance_private.role_for(p_cafe_id),'') NOT IN('owner','manager','accountant') AND NOT aldeem_sales_private.ticked(p_cafe_id,ARRAY['create','update'])) THEN$p$);
SELECT pg_temp.patch($p$brand_finance_private.shipping_role(uuid,boolean)$p$::regprocedure,
  $p$IF auth.uid() IS NULL OR coalesce(role_name,'') NOT IN('owner','manager','accountant','auditor') OR (p_write AND role_name<>'owner') THEN$p$,
  $p$IF auth.uid() IS NULL OR (coalesce(role_name,'') NOT IN('owner','manager','accountant','auditor') AND NOT (NOT p_write AND aldeem_sales_private.ticked(p_cafe_id,ARRAY['view','create','update']))) OR (p_write AND role_name IS DISTINCT FROM 'owner') THEN$p$);

COMMIT;
