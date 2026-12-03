-- Khayal Aldeem: every remaining section answers to the employee's ticks in «الصلاحيات», in the database.
-- Two helpers: section_allowed (owner, a maintenance session, or an active Aldeem employee with the page action ticked) and
-- section_gate (raises for Aldeem when not allowed, does nothing for other brands). Aldeem functions that were owner-only by
-- accident now accept the matching tick; shared functions gain the gate for Aldeem only and accept a ticked employee whose
-- finance role alone would have been refused. Other brands keep exactly their current behaviour.
BEGIN;

CREATE OR REPLACE FUNCTION aldeem_people_private.section_allowed(c uuid, p_sections text[], p_actions text[]) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO ''
AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT EXISTS (SELECT 1 FROM public.cafes WHERE id = c AND slug = 'khayal-aldeem' AND deleted_at IS NULL) THEN RETURN false; END IF;
  IF EXISTS (SELECT 1 FROM public.cafes WHERE id = c AND owner_user_id = auth.uid()) THEN RETURN true; END IF;
  IF EXISTS (SELECT 1 FROM public.profiles WHERE id = auth.uid() AND role = 'platform_admin' AND status = 'active')
    AND brand_finance_private.invoice_settings_maintenance(c) THEN RETURN true; END IF;
  RETURN EXISTS (SELECT 1 FROM public.erp_hr_employees e CROSS JOIN LATERAL aldeem_people_private.employee_actions(e.id) t
    WHERE e.cafe_id = c AND e.user_id = auth.uid() AND e.active AND t.section = ANY (p_sections) AND t.action = ANY (p_actions));
END $$;

CREATE OR REPLACE FUNCTION aldeem_people_private.section_gate(c uuid, p_sections text[], p_actions text[]) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO ''
AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.cafes WHERE id = c AND slug = 'khayal-aldeem') THEN RETURN; END IF;
  IF NOT aldeem_people_private.section_allowed(c, p_sections, p_actions) THEN
    RAISE EXCEPTION 'هذه الصفحة أو هذا الزر ليس ضمن صلاحياتك' USING ERRCODE = '42501';
  END IF;
END $$;
REVOKE ALL ON FUNCTION aldeem_people_private.section_allowed(uuid, text[], text[]), aldeem_people_private.section_gate(uuid, text[], text[]) FROM PUBLIC, anon, authenticated, service_role;

-- Patch one anchor (exactly once) in a function definition
CREATE FUNCTION pg_temp.patch(p_fn regprocedure, p_pattern text, p_replacement text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE d text := pg_get_functiondef(p_fn); n int := regexp_count(pg_get_functiondef(p_fn), p_pattern);
BEGIN
  IF n <> 1 THEN RAISE EXCEPTION 'anchor in % found % times: %', p_fn, n, left(p_pattern, 90); END IF;
  EXECUTE regexp_replace(d, p_pattern, p_replacement);
END $$;
-- Put a statement right after the first BEGIN of a plpgsql body
CREATE FUNCTION pg_temp.gate_first(p_fn regprocedure, p_stmt text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE d text := pg_get_functiondef(p_fn); body_at int := position('AS $function$' IN pg_get_functiondef(p_fn));
BEGIN
  IF body_at = 0 OR position('section_gate(' IN d) > 0 THEN RAISE EXCEPTION '% has no plain body or is already gated', p_fn; END IF;
  IF (SELECT l.lanname FROM pg_proc p JOIN pg_language l ON l.oid = p.prolang WHERE p.oid = p_fn) <> 'plpgsql' THEN RAISE EXCEPTION '% is not plpgsql', p_fn; END IF;
  EXECUTE left(d, body_at + 12) || regexp_replace(substr(d, body_at + 13), '\mBEGIN\M', 'BEGIN ' || p_stmt || ' ');
END $$;

CREATE OR REPLACE FUNCTION aldeem_franchise_private.authorize(c uuid) RETURNS void LANGUAGE plpgsql SET search_path TO '' AS $f$
BEGIN
  IF auth.uid() IS NULL OR NOT EXISTS (SELECT 1 FROM public.cafes WHERE id = c AND slug = 'khayal-aldeem')
    OR brand_finance_private.role_for(c) IS NULL OR NOT aldeem_people_private.section_allowed(c, ARRAY['franchise-partners','franchise-products','franchise-agreements','franchise-settlements'], ARRAY['view']) THEN
    RAISE EXCEPTION 'لا تملك صلاحية الفرنشايز' USING ERRCODE = '42501';
  END IF;
END $f$;

SELECT pg_temp.patch('public.aldeem_customer_lookup(uuid,text,uuid[])'::regprocedure, $p$brand_finance_private\.role_for\(p_cafe_id\)\s*IS\s*DISTINCT\s*FROM\s*'owner'$p$, $rp$(brand_finance_private.role_for(p_cafe_id) IS NULL OR NOT aldeem_people_private.section_allowed(p_cafe_id, ARRAY['sales-invoices','sales-quotes','sales-returns','customer-management','customer-balances','customer-points','branch-pos-management'], ARRAY['view']))$rp$);
SELECT pg_temp.patch('public.aldeem_invoice_catalog_lookup(uuid,text,uuid[])'::regprocedure, $p$brand_finance_private\.role_for\(p_cafe_id\)\s*IS\s*DISTINCT\s*FROM\s*'owner'$p$, $rp$(brand_finance_private.role_for(p_cafe_id) IS NULL OR NOT aldeem_people_private.section_allowed(p_cafe_id, ARRAY['sales-invoices','sales-quotes'], ARRAY['create','update']))$rp$);
SELECT pg_temp.patch('public.aldeem_invoice_payment_options(uuid)'::regprocedure, $p$brand_finance_private\.role_for\(p_cafe_id\)\s*IS\s*DISTINCT\s*FROM\s*'owner'$p$, $rp$(brand_finance_private.role_for(p_cafe_id) IS NULL OR NOT aldeem_people_private.section_allowed(p_cafe_id, ARRAY['sales-invoices','sales-quotes'], ARRAY['create','update']))$rp$);
SELECT pg_temp.patch('public.aldeem_sales_return_lookup(uuid,text,text,integer,uuid)'::regprocedure, $p$brand_finance_private\.role_for\(p_cafe_id\)\s*IS\s*DISTINCT\s*FROM\s*'owner'$p$, $rp$(brand_finance_private.role_for(p_cafe_id) IS NULL OR NOT aldeem_people_private.section_allowed(p_cafe_id, ARRAY['sales-returns'], CASE WHEN p_mode = 'requests' THEN ARRAY['view','return'] ELSE ARRAY['return'] END))$rp$);
SELECT pg_temp.patch('public.aldeem_sales_invoice_receipt(uuid,uuid)'::regprocedure, $p$brand_finance_private\.role_for\(p_cafe_id\)\s*IS\s*DISTINCT\s*FROM\s*'owner'$p$, $rp$(brand_finance_private.role_for(p_cafe_id) IS NULL OR NOT aldeem_people_private.section_allowed(p_cafe_id, ARRAY['sales-invoices','customer-balances'], ARRAY['view']))$rp$);
SELECT pg_temp.patch('public.aldeem_customer_credit_context(uuid,uuid)'::regprocedure, $p$brand_finance_private\.role_for\(p_cafe_id\)\s*IS\s*DISTINCT\s*FROM\s*'owner'$p$, $rp$(brand_finance_private.role_for(p_cafe_id) IS NULL OR NOT aldeem_people_private.section_allowed(p_cafe_id, ARRAY['sales-invoices','sales-quotes','customer-balances'], ARRAY['view','create','update']))$rp$);
SELECT pg_temp.patch('public.aldeem_franchise_write(uuid,jsonb)'::regprocedure, $p$PERFORM\s*aldeem_franchise_private\.authorize\(c\);$p$, $rp$PERFORM aldeem_franchise_private.authorize(c); IF NOT aldeem_people_private.section_allowed(c, ARRAY['franchise-partners','franchise-products','franchise-agreements'], ARRAY['create','update']) THEN RAISE EXCEPTION 'إضافة وتعديل الفرنشايز ليست ضمن صلاحياتك' USING ERRCODE='42501'; END IF;$rp$);
SELECT pg_temp.patch('public.aldeem_franchise_settle(uuid,jsonb)'::regprocedure, $p$PERFORM\s*aldeem_franchise_private\.authorize\(c\);$p$, $rp$PERFORM aldeem_franchise_private.authorize(c); IF NOT aldeem_people_private.section_allowed(c, ARRAY['franchise-settlements'], ARRAY['pay']) THEN RAISE EXCEPTION 'تسوية الفرنشايز ليست ضمن صلاحياتك' USING ERRCODE='42501'; END IF;$rp$);
SELECT pg_temp.patch('public.aldeem_pos_customer_account(uuid,uuid,uuid)'::regprocedure, $p$r:=aldeem_pos_private\.role_for\(c\);\s*IF\s*p_point\s*IS\s*NULL\s*THEN\s*IF\s*r\s*NOT\s*IN\('owner','manager'\)\s*THEN$p$, $rp$IF p_point IS NULL THEN r:=brand_finance_private.role_for(c); PERFORM aldeem_people_private.section_gate(c, ARRAY['customer-management','customer-balances','sales-invoices'], ARRAY['view']); IF r NOT IN('owner','manager') AND NOT aldeem_people_private.section_allowed(c, ARRAY['customer-management','customer-balances','sales-invoices'], ARRAY['view']) THEN$rp$);
SELECT pg_temp.patch('public.aldeem_pos_customer_account(uuid,uuid,uuid)'::regprocedure, $p$ELSE\s*b:=\(aldeem_pos_private\.point\(c,p_point\)\)\.branch_id;$p$, $rp$ELSE r:=aldeem_pos_private.role_for(c); b:=(aldeem_pos_private.point(c,p_point)).branch_id;$rp$);
SELECT pg_temp.gate_first('public.erp_points_read(uuid,text,text)'::regprocedure, $rp$PERFORM aldeem_people_private.section_gate(p_cafe, ARRAY['customer-points','customer-management','customer-balances'], ARRAY['view']);$rp$);
SELECT pg_temp.patch('public.erp_points_read(uuid,text,text)'::regprocedure, $p$IF\s*r\s*NOT\s*IN\('owner','manager','accountant','auditor'\)\s*THEN\s*RAISE\s*EXCEPTION\s*'لا\s*تملك\s*صلاحية\s*إدارة\s*نقاط\s*الولاء'$p$, $rp$IF r NOT IN('owner','manager','accountant','auditor') AND NOT aldeem_people_private.section_allowed(c, ARRAY['customer-points','customer-management','customer-balances'], ARRAY['view']) THEN RAISE EXCEPTION 'لا تملك صلاحية إدارة نقاط الولاء'$rp$);
SELECT pg_temp.gate_first('public.erp_points_execute(uuid,text,jsonb)'::regprocedure, $rp$PERFORM aldeem_people_private.section_gate(p_cafe, ARRAY['customer-points'], ARRAY[CASE WHEN p_action = 'settings' THEN 'update' ELSE 'create' END]);$rp$);
SELECT pg_temp.patch('public.erp_points_execute(uuid,text,jsonb)'::regprocedure, $p$IF\s*r\s*NOT\s*IN\('owner','manager'\)\s*THEN\s*RAISE\s*EXCEPTION\s*'إدارة\s*نقاط\s*الولاء$p$, $rp$IF r NOT IN('owner','manager') AND NOT aldeem_people_private.section_allowed(c, ARRAY['customer-points'], ARRAY[CASE WHEN p_action = 'settings' THEN 'update' ELSE 'create' END]) THEN RAISE EXCEPTION 'إدارة نقاط الولاء$rp$);
SELECT pg_temp.gate_first('public.erp_points_balance(uuid,text)'::regprocedure, $rp$PERFORM aldeem_people_private.section_gate(p_cafe, ARRAY['branch-pos-management','customer-points','customer-management','customer-balances','sales-invoices'], ARRAY['view']);$rp$);
SELECT pg_temp.gate_first('erp_manufacturing_private.authorize(uuid,boolean,boolean)'::regprocedure, $rp$PERFORM aldeem_people_private.section_gate(p_cafe, ARRAY['manufacturing-monitor','manufacturing-operations','manufacturing-quality','manufacturing-quality-reports','manufacturing-batches'], CASE WHEN p_settings THEN ARRAY['settings'] WHEN p_write THEN ARRAY['create','update'] ELSE ARRAY['view'] END);$rp$);
SELECT pg_temp.patch('erp_manufacturing_private.authorize(uuid,boolean,boolean)'::regprocedure, $p$IF\s*r\s*NOT\s*IN\('owner','manager','accountant','auditor'\)\s*OR\s*\(p_write\s*AND\s*r='auditor'\)\s*OR\s*\(p_settings\s*AND\s*r<>'owner'\)\s*THEN$p$, $rp$IF (r NOT IN('owner','manager','accountant','auditor') OR (p_write AND r='auditor') OR (p_settings AND r<>'owner')) AND NOT aldeem_people_private.section_allowed(p_cafe, ARRAY['manufacturing-monitor','manufacturing-operations','manufacturing-quality','manufacturing-quality-reports','manufacturing-batches'], CASE WHEN p_settings THEN ARRAY['settings'] WHEN p_write THEN ARRAY['create','update'] ELSE ARRAY['view'] END) THEN$rp$);
SELECT pg_temp.patch('public.aldeem_factory_quality_read(uuid)'::regprocedure, $p$IF\s*coalesce\(r,''\)\s*NOT\s*IN\('owner','manager','accountant','auditor'\)\s*THEN$p$, $rp$IF coalesce(r,'') NOT IN('owner','manager','accountant','auditor') AND NOT aldeem_people_private.section_allowed(c, ARRAY['manufacturing-monitor','manufacturing-operations','manufacturing-quality','manufacturing-quality-reports','manufacturing-batches'], ARRAY['view']) THEN$rp$);
SELECT pg_temp.patch('public.aldeem_factory_trace(uuid,uuid)'::regprocedure, $p$IF\s*coalesce\(r,''\)\s*NOT\s*IN\('owner','manager','accountant','auditor'\)\s*THEN$p$, $rp$IF coalesce(r,'') NOT IN('owner','manager','accountant','auditor') AND NOT aldeem_people_private.section_allowed(c, ARRAY['manufacturing-monitor','manufacturing-operations','manufacturing-quality','manufacturing-quality-reports','manufacturing-batches'], ARRAY['view']) THEN$rp$);
SELECT pg_temp.patch('public.aldeem_factory_quality_read(uuid)'::regprocedure, $p$'canWrite',r<>'auditor','canApprove',r\s*IN\('owner','manager'\)$p$, $rp$'canWrite',aldeem_people_private.section_allowed(c, ARRAY['manufacturing-monitor','manufacturing-operations','manufacturing-quality','manufacturing-quality-reports','manufacturing-batches'], ARRAY['create','update']),'canApprove',aldeem_people_private.section_allowed(c, ARRAY['manufacturing-monitor','manufacturing-operations','manufacturing-quality','manufacturing-quality-reports','manufacturing-batches'], ARRAY['approve'])$rp$);
SELECT pg_temp.patch('public.aldeem_factory_quality_execute(uuid,jsonb)'::regprocedure, $p$IF\s*coalesce\(r,''\)\s*NOT\s*IN\('owner','manager','accountant'\)\s*THEN$p$, $rp$IF coalesce(r,'') NOT IN('owner','manager','accountant') AND NOT aldeem_people_private.section_allowed(c, ARRAY['manufacturing-monitor','manufacturing-operations','manufacturing-quality','manufacturing-quality-reports','manufacturing-batches'], ARRAY['create','update']) THEN$rp$);
SELECT pg_temp.patch('public.aldeem_factory_quality_execute(uuid,jsonb)'::regprocedure, $p$IF\s*idx>=8\s*AND\s*r\s*NOT\s*IN\('owner','manager'\)\s*THEN$p$, $rp$IF idx>=8 AND NOT aldeem_people_private.section_allowed(c, ARRAY['manufacturing-monitor','manufacturing-operations','manufacturing-quality','manufacturing-quality-reports','manufacturing-batches'], ARRAY['approve']) THEN$rp$);
SELECT pg_temp.gate_first('public.erp_food_safety_read(uuid,date,date,text,uuid)'::regprocedure, $rp$PERFORM aldeem_people_private.section_gate(p_cafe, ARRAY['manufacturing-monitor','manufacturing-operations','manufacturing-quality','manufacturing-quality-reports','manufacturing-batches'], ARRAY['view']);$rp$);
SELECT pg_temp.gate_first('public.erp_food_safety_execute(uuid,text,jsonb)'::regprocedure, $rp$PERFORM aldeem_people_private.section_gate(p_cafe, ARRAY['manufacturing-monitor','manufacturing-operations','manufacturing-quality','manufacturing-quality-reports','manufacturing-batches'], ARRAY['create','update']);$rp$);
SELECT pg_temp.gate_first('public.brand_finance_quotes(uuid,uuid)'::regprocedure, $rp$PERFORM aldeem_people_private.section_gate(p_cafe_id, ARRAY['sales-quotes'], ARRAY['view']);$rp$);
SELECT pg_temp.patch('public.brand_finance_quotes(uuid,uuid)'::regprocedure, $p$coalesce\(brand_finance_private\.role_for\(p_cafe_id\),''\)\s*NOT\s*IN\s*\('owner','manager','accountant'\)$p$, $rp$(coalesce(brand_finance_private.role_for(p_cafe_id),'') NOT IN ('owner','manager','accountant') AND NOT aldeem_people_private.section_allowed(p_cafe_id, ARRAY['sales-quotes'], ARRAY['view']))$rp$);
SELECT pg_temp.gate_first('public.brand_finance_save_quote(uuid,uuid,integer,jsonb)'::regprocedure, $rp$PERFORM aldeem_people_private.section_gate(p_cafe_id, ARRAY['sales-quotes'], CASE WHEN p_id IS NULL THEN ARRAY['create'] ELSE ARRAY['update'] END);$rp$);
SELECT pg_temp.patch('public.brand_finance_save_quote(uuid,uuid,integer,jsonb)'::regprocedure, $p$coalesce\(brand_finance_private\.role_for\(p_cafe_id\),''\)\s*NOT\s*IN\s*\('owner','manager','accountant'\)$p$, $rp$(coalesce(brand_finance_private.role_for(p_cafe_id),'') NOT IN ('owner','manager','accountant') AND NOT aldeem_people_private.section_allowed(p_cafe_id, ARRAY['sales-quotes'], ARRAY['create','update']))$rp$);
SELECT pg_temp.gate_first('public.brand_finance_convert_quote(uuid,uuid,integer)'::regprocedure, $rp$PERFORM aldeem_people_private.section_gate(p_cafe_id, ARRAY['sales-quotes'], ARRAY['update']); PERFORM aldeem_people_private.section_gate(p_cafe_id, ARRAY['sales-invoices'], ARRAY['create']);$rp$);
SELECT pg_temp.patch('public.brand_finance_convert_quote(uuid,uuid,integer)'::regprocedure, $p$coalesce\(brand_finance_private\.role_for\(p_cafe_id\),''\)\s*NOT\s*IN\s*\('owner','manager','accountant'\)$p$, $rp$(coalesce(brand_finance_private.role_for(p_cafe_id),'') NOT IN ('owner','manager','accountant') AND NOT aldeem_people_private.section_allowed(p_cafe_id, ARRAY['sales-quotes'], ARRAY['update']))$rp$);
SELECT pg_temp.gate_first('public.brand_finance_history(uuid,text,integer)'::regprocedure, $rp$PERFORM aldeem_people_private.section_gate(p_cafe_id, CASE p_kind WHEN 'journal' THEN ARRAY['finance-journal','finance-reports','finance-chart-of-accounts'] WHEN 'movements' THEN ARRAY['inventory-products','inventory-warehouses','finance-warehouse-report'] ELSE ARRAY['sales-invoices','sales-returns','customer-balances','purchase-invoices','purchase-returns','suppliers-directory','finance-reports','finance-receipts','finance-disbursements'] END, ARRAY['view']);$rp$);
SELECT pg_temp.patch('public.brand_finance_history(uuid,text,integer)'::regprocedure, $p$IF\s*r='cashier'\s*OR$p$, $rp$IF (r='cashier' AND NOT aldeem_people_private.section_allowed(p_cafe_id, ARRAY['sales-invoices','sales-returns'], ARRAY['view'])) OR$rp$);

REVOKE ALL ON FUNCTION aldeem_franchise_private.authorize(uuid) FROM PUBLIC, anon, authenticated, service_role;
COMMIT;
