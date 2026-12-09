-- Khayal Aldeem permission audit, part 2 (2026-12-08). Findings from the rehearsed audit of finance, accounting, HR, payroll,
-- organization, branches, job roles and settings, each fixed for Aldeem only (section_allowed and section_gate return false
-- and do nothing for every other brand, so other brands keep their current behaviour):
-- F1 a hard-coded finance role no longer overrides the owner's ticks: each role check also passes with the page tick
-- F2 a finance or accounting write needs the tick of its own page, not any finance page (voucher kind, chart, cost centers)
-- F3 a job-roles delegate cannot raise an employee's finance role: the job role carries it only when the owner links it,
--    and a delegate may give a job role only «عرض ومتابعة» or his own finance role
-- F4 changing or clearing an employee's job role needs the buttons of the role being removed
-- F5 a platform admin outside a maintenance session is no longer treated as the owner
-- F6 the employee access save checks permissions before answering a stale revision, and raw English errors become Arabic
BEGIN;

CREATE FUNCTION pg_temp.patch(p_fn regprocedure, p_anchor text, p_replacement text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE d text := pg_get_functiondef(p_fn); n int := (length(d) - length(replace(d, p_anchor, ''))) / length(p_anchor);
BEGIN
  IF n <> 1 THEN RAISE EXCEPTION 'anchor in % found % times: %', p_fn, n, left(p_anchor, 90); END IF;
  EXECUTE replace(d, p_anchor, p_replacement);
END $$;

-- A platform admin counts as the owner only inside an active maintenance session for this brand
CREATE OR REPLACE FUNCTION aldeem_people_private.admin_maintains(c uuid) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path TO ''
AS $$ SELECT public.is_platform_admin() AND brand_finance_private.invoice_settings_maintenance(c) $$;
REVOKE ALL ON FUNCTION aldeem_people_private.admin_maintains(uuid) FROM PUBLIC, anon, authenticated, service_role;

-- The finance role a delegate may put on a job role: «عرض ومتابعة» or his own; a manager and the owner may give any
CREATE OR REPLACE FUNCTION aldeem_people_private.portal_role_within(c uuid, p_role text) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path TO ''
AS $$ SELECT EXISTS (SELECT 1 FROM public.cafes WHERE id = c AND owner_user_id = auth.uid()) OR aldeem_people_private.admin_maintains(c)
  OR p_role = 'auditor' OR EXISTS (SELECT 1 FROM public.bf_staff s WHERE s.cafe_id = c AND s.user_id = auth.uid() AND s.active AND (s.role = 'manager' OR s.role = p_role)) $$;
REVOKE ALL ON FUNCTION aldeem_people_private.portal_role_within(uuid, text) FROM PUBLIC, anon, authenticated, service_role;

-- The tick a treasury operation needs, as the treasury router checks the finance domain
CREATE OR REPLACE FUNCTION aldeem_people_private.treasury_act(p_operation text, p_payload jsonb) RETURNS text LANGUAGE sql IMMUTABLE SET search_path TO ''
AS $$ SELECT CASE WHEN p_operation = 'account_save' THEN CASE WHEN nullif(p_payload->>'id', '') IS NULL THEN 'create' ELSE 'update' END
  WHEN p_operation = 'account_delete' THEN 'delete' WHEN p_operation IN ('account_archive', 'account_primary') THEN 'update' ELSE 'approve' END $$;
REVOKE ALL ON FUNCTION aldeem_people_private.treasury_act(text, jsonb) FROM PUBLIC, anon, authenticated, service_role;

-- Accounting writes: the chart, cost centers, settings and journal each need their own page tick
CREATE OR REPLACE FUNCTION aldeem_people_private.accounting_gate(c uuid, p_action text, p_permission text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $$
BEGIN
  PERFORM aldeem_people_private.section_gate(c,
    ARRAY[CASE WHEN p_action = 'account_save' THEN 'finance-chart-of-accounts' WHEN p_action IN ('cost_center', 'cost_center_delete') THEN 'finance-cost-centers'
      WHEN p_action IN ('configuration', 'settings', 'period_close', 'period_reopen') THEN 'config-accounting' ELSE 'finance-journal' END],
    ARRAY[CASE WHEN p_permission = 'settings' THEN 'update' ELSE p_permission END]);
END $$;
REVOKE ALL ON FUNCTION aldeem_people_private.accounting_gate(uuid, text, text) FROM PUBLIC, anon, authenticated, service_role;

-- Finance writes: an expense voucher needs «سندات الصرف», a receipt «سندات القبض», settings «إعدادات المالية», the rest «الخزائن»
CREATE OR REPLACE FUNCTION aldeem_people_private.finance_gate(c uuid, p_action text, p_data jsonb, p_permission text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $$
DECLARE k text; sec text := 'finance-treasuries';
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.cafes WHERE id = c AND slug = 'khayal-aldeem') THEN RETURN; END IF;
  IF p_action = 'settings' THEN sec := 'config-finance';
  ELSIF p_action IN ('save_voucher', 'post', 'reverse', 'delete_voucher', 'schedule', 'generate_schedule') THEN
    k := CASE WHEN p_action = 'save_voucher' THEN p_data->>'kind'
      WHEN p_action = 'schedule' THEN (SELECT v.kind FROM public.erp_finance_vouchers v WHERE v.cafe_id = c AND v.id::text = p_data->>'sourceId')
      WHEN p_action = 'generate_schedule' THEN (SELECT v.kind FROM public.erp_finance_schedules s JOIN public.erp_finance_vouchers v ON v.cafe_id = s.cafe_id AND v.id = s.source_voucher
        WHERE s.cafe_id = c AND s.id::text = p_data->>'id')
      ELSE (SELECT v.kind FROM public.erp_finance_vouchers v WHERE v.cafe_id = c AND v.id::text = p_data->>'id') END;
    sec := CASE WHEN k = 'expense' THEN 'finance-disbursements' ELSE 'finance-receipts' END;
  ELSIF p_action IN ('category', 'delete_category') THEN
    k := coalesce(nullif(p_data->>'kind', ''), (SELECT x.kind FROM public.erp_finance_categories x WHERE x.cafe_id = c AND x.id::text = p_data->>'id'));
    sec := CASE WHEN k = 'expense' THEN 'finance-disbursements' WHEN k = 'receipt' THEN 'finance-receipts' ELSE 'finance-treasuries' END;
  END IF;
  PERFORM aldeem_people_private.section_gate(c, ARRAY[sec], ARRAY[CASE WHEN p_permission = 'settings' THEN 'update' ELSE p_permission END]);
END $$;
REVOKE ALL ON FUNCTION aldeem_people_private.finance_gate(uuid, text, jsonb, text) FROM PUBLIC, anon, authenticated, service_role;

-- Organization records: departments, designations and types each on their own page; levels stay with the owner; assigning an
-- employee is an edit of his file and cannot change his level
CREATE OR REPLACE FUNCTION aldeem_people_private.org_allowed(c uuid, p_action text, p_data jsonb) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $$
DECLARE id_text text := nullif(p_data->>'id', ''); saved text; k text;
  act text := CASE p_action WHEN 'delete' THEN 'delete' WHEN 'status' THEN 'update' WHEN 'save' THEN CASE WHEN nullif(p_data->>'id', '') IS NULL THEN 'create' ELSE 'update' END END;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.cafes WHERE id = c AND slug = 'khayal-aldeem') THEN RETURN false; END IF;
  IF p_action = 'assign' THEN
    RETURN aldeem_people_private.section_allowed(c, ARRAY['employee-management'], ARRAY['update'])
      AND nullif(p_data->>'levelId', '') IS NOT DISTINCT FROM (SELECT a.level_id::text FROM public.erp_org_assignments a WHERE a.cafe_id = c AND a.user_id::text = p_data->>'userId');
  END IF;
  IF id_text IS NOT NULL THEN SELECT u.kind INTO saved FROM public.erp_org_units u WHERE u.cafe_id = c AND u.id::text = id_text; END IF;
  k := coalesce(saved, nullif(p_data->>'kind', ''));
  -- a saved record keeps its page: a save cannot move it to a kind the delegate holds
  IF saved IS NOT NULL AND nullif(p_data->>'kind', '') IS DISTINCT FROM saved AND p_action = 'save' THEN RETURN false; END IF;
  RETURN act IS NOT NULL AND k IN ('department', 'designation', 'type') AND aldeem_people_private.section_allowed(c,
    ARRAY[CASE k WHEN 'department' THEN 'employee-departments' WHEN 'designation' THEN 'employee-designations' ELSE 'employee-types' END], ARRAY[act]);
END $$;
REVOKE ALL ON FUNCTION aldeem_people_private.org_allowed(uuid, text, jsonb) FROM PUBLIC, anon, authenticated, service_role;

-- F1 HR: «إدارة الموظفين» view reads the files, its create, update or delete writes them (the hr domain checks the exact action)
SELECT pg_temp.patch($p$erp_hr_private.authorize(uuid,boolean)$p$::regprocedure,
  $p$IF auth.uid() IS NULL OR coalesce(r,'') NOT IN('owner','manager','auditor') OR (p_write AND r<>'owner') THEN$p$,
  $p$IF auth.uid() IS NULL OR (coalesce(r,'') NOT IN('owner','manager','auditor') AND NOT aldeem_people_private.section_allowed(p_cafe,ARRAY['employee-management'],ARRAY['view'])) OR (p_write AND r<>'owner' AND NOT aldeem_people_private.section_allowed(p_cafe,ARRAY['employee-management'],ARRAY['create','update','delete'])) THEN$p$);
SELECT pg_temp.patch($p$erp_access_private.snapshot_erp_hr_read(uuid,jsonb)$p$::regprocedure,
  $p$'canWrite',r='owner');$p$,
  $p$'canWrite',r='owner' OR aldeem_people_private.section_allowed(p_cafe_id,ARRAY['employee-management'],ARRAY['update']));$p$);
SELECT pg_temp.patch($p$public.aldeem_employee_register(jsonb)$p$::regprocedure,
  $p$'canWrite', owner) INTO answer;$p$,
  $p$'canWrite', owner OR aldeem_people_private.section_allowed(c, ARRAY['employee-management'], ARRAY['create','update','delete'])) INTO answer;$p$);

-- F1 organization
SELECT pg_temp.patch($p$public.erp_organization_write(uuid,text,jsonb,uuid)$p$::regprocedure,
  $p$IF auth.uid() IS NULL OR brand_finance_private.role_for(p_cafe_id) IS DISTINCT FROM 'owner' THEN RAISE EXCEPTION 'إدارة الهيكل التنظيمي متاحة للمالك' USING ERRCODE='42501';END IF;$p$,
  $p$IF auth.uid() IS NULL OR (brand_finance_private.role_for(p_cafe_id) IS DISTINCT FROM 'owner' AND NOT aldeem_people_private.org_allowed(p_cafe_id,p_action,p_data)) THEN RAISE EXCEPTION 'إدارة الهيكل التنظيمي متاحة للمالك ولمن يملك صلاحية هذه الصفحة' USING ERRCODE='42501';END IF;$p$);
SELECT pg_temp.patch($p$erp_hr_private.erp_organization_read_before_hr(uuid)$p$::regprocedure,
  $p$IF auth.uid() IS NULL OR coalesce(r,'') NOT IN('owner','manager','accountant','auditor') THEN$p$,
  $p$IF auth.uid() IS NULL OR (coalesce(r,'') NOT IN('owner','manager','accountant','auditor') AND NOT aldeem_people_private.section_allowed(p_cafe_id,ARRAY['employee-organization','employee-departments','employee-designations','employee-types'],ARRAY['view'])) THEN$p$);
SELECT pg_temp.patch($p$erp_hr_private.erp_organization_read_before_hr(uuid)$p$::regprocedure,
  $p$'canWrite',r='owner');$p$,
  $p$'canWrite',r='owner' OR aldeem_people_private.section_allowed(p_cafe_id,ARRAY['employee-departments','employee-designations','employee-types'],ARRAY['create','update','delete']));$p$);

-- F1 attendance: «جداول الدوام» view reads as management, its create, update or approve writes (the attendance domain checks the exact action)
SELECT pg_temp.patch($p$erp_attendance_private.authorize(uuid,boolean)$p$::regprocedure,
  $p$IF NOT coalesce(r IN('owner','manager','accountant','auditor'),false) THEN$p$,
  $p$IF NOT coalesce(r IN('owner','manager','accountant','auditor'),false) AND NOT aldeem_people_private.section_allowed(p_cafe,ARRAY['employee-schedules'],CASE WHEN p_write THEN ARRAY['create','update','approve'] ELSE ARRAY['view'] END) THEN$p$);
SELECT pg_temp.patch($p$erp_attendance_private.authorize(uuid,boolean)$p$::regprocedure,
  $p$IF p_write AND r NOT IN('owner','manager') THEN$p$,
  $p$IF p_write AND r NOT IN('owner','manager') AND NOT aldeem_people_private.section_allowed(p_cafe,ARRAY['employee-schedules'],ARRAY['create','update','approve']) THEN$p$);
SELECT pg_temp.patch($p$erp_attendance_private.capabilities(uuid,text,boolean)$p$::regprocedure,
  $p$allowed:=CASE WHEN action='settings' THEN p_role='owner' ELSE manage OR p_own END;$p$,
  $p$allowed:=CASE WHEN action='settings' THEN p_role='owner' ELSE manage OR p_own OR aldeem_people_private.section_allowed(p_cafe,ARRAY['employee-schedules'],ARRAY[action]) END;$p$);
SELECT pg_temp.patch($p$erp_attendance_private.capabilities(uuid,text,boolean)$p$::regprocedure,
  $p$jsonb_build_object('canWrite',manage AND ($p$,
  $p$jsonb_build_object('canWrite',(manage OR aldeem_people_private.section_allowed(p_cafe,ARRAY['employee-schedules'],ARRAY['create','update','approve'])) AND ($p$);

-- F1 payroll: «المرتبات» view, create or update, approve; settings unchanged
SELECT pg_temp.patch($p$erp_payroll_private.authorize(uuid,boolean,boolean)$p$::regprocedure,
  $p$IF auth.uid() IS NULL OR coalesce(r,'') NOT IN('owner','manager','accountant','auditor') OR(p_write AND r='auditor') OR(p_approve AND r NOT IN('owner','manager')) THEN$p$,
  $p$IF auth.uid() IS NULL OR (coalesce(r,'') NOT IN('owner','manager','accountant','auditor') AND NOT aldeem_people_private.section_allowed(p_cafe,ARRAY['employee-payroll'],ARRAY['view'])) OR(p_write AND coalesce(r,'') NOT IN('owner','manager','accountant') AND NOT aldeem_people_private.section_allowed(p_cafe,ARRAY['employee-payroll'],ARRAY['create','update'])) OR(p_approve AND coalesce(r,'') NOT IN('owner','manager') AND NOT aldeem_people_private.section_allowed(p_cafe,ARRAY['employee-payroll'],ARRAY['approve'])) THEN$p$);
SELECT pg_temp.patch($p$erp_branch_private.erp_payroll_read_before_scope(uuid)$p$::regprocedure,
  $p$'canWrite',role_name<>'auditor','canApprove',role_name IN('owner','manager'),$p$,
  $p$'canWrite',(role_name IN('owner','manager','accountant') OR aldeem_people_private.section_allowed(p_cafe_id,ARRAY['employee-payroll'],ARRAY['create','update'])),'canApprove',(role_name IN('owner','manager') OR aldeem_people_private.section_allowed(p_cafe_id,ARRAY['employee-payroll'],ARRAY['approve'])),$p$);

-- F1 branches: «إدارة الفروع» create, update or delete; the Aldeem branch pages manage with its update tick
SELECT pg_temp.patch($p$erp_branch_private.authorize(uuid,text)$p$::regprocedure,
  $p$IF r IS NULL OR (a<>'read' AND r NOT IN('owner','manager')) THEN$p$,
  $p$IF r IS NULL OR (a<>'read' AND r NOT IN('owner','manager') AND NOT aldeem_people_private.section_allowed(c,ARRAY['branch-management'],ARRAY[CASE WHEN a IN('create','update','delete') THEN a ELSE '-' END])) THEN$p$);
SELECT pg_temp.patch($p$public.aldeem_branch_directory()$p$::regprocedure,
  $p$manage := role IN ('owner', 'manager');$p$,
  $p$manage := role IN ('owner', 'manager') OR aldeem_people_private.section_allowed(c, ARRAY['branch-management'], ARRAY['update']);$p$);
SELECT pg_temp.patch($p$public.aldeem_branch_detail(uuid)$p$::regprocedure,
  $p$manage := role IN ('owner', 'manager');$p$,
  $p$manage := role IN ('owner', 'manager') OR aldeem_people_private.section_allowed(c, ARRAY['branch-management'], ARRAY['update']);$p$);

-- F1 accounting report: «التقارير المالية» view is enough
SELECT pg_temp.patch($p$erp_branch_private.erp_accounting_report_before_scope(uuid,date,date,uuid,integer)$p$::regprocedure,
  $p$PERFORM erp_accounting_private.authorize(p_cafe_id);RETURN$p$,
  $p$IF NOT aldeem_people_private.section_allowed(p_cafe_id,ARRAY['finance-reports'],ARRAY['view']) THEN PERFORM erp_accounting_private.authorize(p_cafe_id); END IF;RETURN$p$);
SELECT pg_temp.patch($p$erp_accounting_private.gl_report(uuid,date,date,uuid,integer)$p$::regprocedure,
  $p$PERFORM erp_accounting_private.authorize(p_cafe_id);$p$,
  $p$IF NOT aldeem_people_private.section_allowed(p_cafe_id,ARRAY['finance-reports'],ARRAY['view']) THEN PERFORM erp_accounting_private.authorize(p_cafe_id); END IF;$p$);
SELECT pg_temp.patch($p$erp_accounting_private.gl_report(uuid,date,date,uuid,integer)$p$::regprocedure,
  $p$IF brand_finance_private.role_for(p_cafe_id) NOT IN('owner','manager','accountant','auditor') THEN$p$,
  $p$IF brand_finance_private.role_for(p_cafe_id) NOT IN('owner','manager','accountant','auditor') AND NOT aldeem_people_private.section_allowed(p_cafe_id,ARRAY['finance-reports'],ARRAY['view']) THEN$p$);

-- F1 treasury snapshot (both the finance path and the treasury router): «الخزائن» view is enough
SELECT pg_temp.patch($p$erp_finance_private.before_treasury_snapshot(uuid)$p$::regprocedure,
  $p$IF r NOT IN('owner','manager','accountant','auditor') THEN RAISE EXCEPTION 'Finance manager required' USING ERRCODE='42501'; END IF;$p$,
  $p$IF r NOT IN('owner','manager','accountant','auditor') AND NOT aldeem_people_private.section_allowed(p_cafe_id,ARRAY['finance-treasuries'],ARRAY['view']) THEN RAISE EXCEPTION 'لا تملك صلاحية الخزينة' USING ERRCODE='42501'; END IF;$p$);
SELECT pg_temp.patch($p$erp_treasury_private.before_treasury_snapshot(uuid)$p$::regprocedure,
  $p$IF r NOT IN('owner','manager','accountant','auditor') THEN RAISE EXCEPTION 'Finance manager required' USING ERRCODE='42501'; END IF;$p$,
  $p$IF r NOT IN('owner','manager','accountant','auditor') AND NOT aldeem_people_private.section_allowed(p_cafe_id,ARRAY['finance-treasuries'],ARRAY['view']) THEN RAISE EXCEPTION 'لا تملك صلاحية الخزينة' USING ERRCODE='42501'; END IF;$p$);

-- The finance-role job check before them gives way to the matching «الخزائن» tick (the treasury router has no action keys)
SELECT pg_temp.patch($p$erp_finance_private.before_treasury_snapshot(uuid)$p$::regprocedure,
  $p$PERFORM brand_finance_private.assert_job_access(p_cafe_id,'brand_finance_treasury_snapshot',NULL);$p$,
  $p$IF NOT aldeem_people_private.section_allowed(p_cafe_id,ARRAY['finance-treasuries'],ARRAY['view']) THEN PERFORM brand_finance_private.assert_job_access(p_cafe_id,'brand_finance_treasury_snapshot',NULL); END IF;$p$);
SELECT pg_temp.patch($p$erp_treasury_private.before_treasury_snapshot(uuid)$p$::regprocedure,
  $p$PERFORM brand_finance_private.assert_job_access(p_cafe_id,'brand_finance_treasury_snapshot',NULL);$p$,
  $p$IF NOT aldeem_people_private.section_allowed(p_cafe_id,ARRAY['finance-treasuries'],ARRAY['view']) THEN PERFORM brand_finance_private.assert_job_access(p_cafe_id,'brand_finance_treasury_snapshot',NULL); END IF;$p$);
SELECT pg_temp.patch($p$erp_finance_private.before_treasury_execute(uuid,text,jsonb,uuid)$p$::regprocedure,
  $p$PERFORM brand_finance_private.assert_job_access(p_cafe_id,'brand_finance_treasury_execute',p_operation);$p$,
  $p$IF NOT aldeem_people_private.section_allowed(p_cafe_id,ARRAY['finance-treasuries'],ARRAY[aldeem_people_private.treasury_act(p_operation,p_payload)]) THEN PERFORM brand_finance_private.assert_job_access(p_cafe_id,'brand_finance_treasury_execute',p_operation); END IF;$p$);
SELECT pg_temp.patch($p$erp_treasury_private.before_treasury_execute(uuid,text,jsonb,uuid)$p$::regprocedure,
  $p$PERFORM brand_finance_private.assert_job_access(p_cafe_id,'brand_finance_treasury_execute',p_operation);$p$,
  $p$IF NOT aldeem_people_private.section_allowed(p_cafe_id,ARRAY['finance-treasuries'],ARRAY[aldeem_people_private.treasury_act(p_operation,p_payload)]) THEN PERFORM brand_finance_private.assert_job_access(p_cafe_id,'brand_finance_treasury_execute',p_operation); END IF;$p$);

-- F1 and F2 treasury operations: each needs its «الخزائن» tick (create, update, delete, approve), which also lets a tick holder past the finance role
SELECT pg_temp.patch($p$erp_finance_private.before_treasury_execute(uuid,text,jsonb,uuid)$p$::regprocedure,
  $p$IF (r NOT IN('owner','manager','accountant') AND NOT employee_access_private.scoped_grant(p_cafe_id)) THEN RAISE EXCEPTION 'Finance manager required' USING ERRCODE='42501'; END IF;$p$,
  $p$PERFORM aldeem_people_private.section_gate(p_cafe_id,ARRAY['finance-treasuries'],ARRAY[aldeem_people_private.treasury_act(p_operation,p_payload)]);
 IF (r NOT IN('owner','manager','accountant') AND NOT employee_access_private.scoped_grant(p_cafe_id) AND NOT aldeem_people_private.section_allowed(p_cafe_id,ARRAY['finance-treasuries'],ARRAY[aldeem_people_private.treasury_act(p_operation,p_payload)])) THEN RAISE EXCEPTION 'لا تملك صلاحية الخزينة' USING ERRCODE='42501'; END IF;$p$);
SELECT pg_temp.patch($p$erp_treasury_private.before_treasury_execute(uuid,text,jsonb,uuid)$p$::regprocedure,
  $p$IF r NOT IN('owner','manager','accountant') THEN RAISE EXCEPTION 'Finance manager required' USING ERRCODE='42501'; END IF;$p$,
  $p$PERFORM aldeem_people_private.section_gate(p_cafe_id,ARRAY['finance-treasuries'],ARRAY[aldeem_people_private.treasury_act(p_operation,p_payload)]);
 IF r NOT IN('owner','manager','accountant') AND NOT aldeem_people_private.section_allowed(p_cafe_id,ARRAY['finance-treasuries'],ARRAY[aldeem_people_private.treasury_act(p_operation,p_payload)]) THEN RAISE EXCEPTION 'لا تملك صلاحية الخزينة' USING ERRCODE='42501'; END IF;$p$);
-- F6 the treasury account errors in Arabic
SELECT pg_temp.patch($p$erp_finance_private.before_treasury_execute(uuid,text,jsonb,uuid)$p$::regprocedure,
  $p$a.kind NOT IN('cash','bank','pos') THEN RAISE EXCEPTION 'Invalid treasury account'; END IF;$p$,
  $p$a.kind NOT IN('cash','bank','pos') THEN RAISE EXCEPTION 'الحساب المالي غير متاح' USING ERRCODE='22023'; END IF;$p$);
SELECT pg_temp.patch($p$erp_finance_private.before_treasury_execute(uuid,text,jsonb,uuid)$p$::regprocedure,
  $p$NOT BETWEEN 1 AND 100 THEN RAISE EXCEPTION 'Invalid treasury account'; END IF;$p$,
  $p$NOT BETWEEN 1 AND 100 THEN RAISE EXCEPTION 'اختر نوع الحساب واكتب اسمه' USING ERRCODE='22023'; END IF;$p$);
SELECT pg_temp.patch($p$erp_treasury_private.before_treasury_execute(uuid,text,jsonb,uuid)$p$::regprocedure,
  $p$a.kind NOT IN('cash','bank','pos') THEN RAISE EXCEPTION 'Invalid treasury account'; END IF;$p$,
  $p$a.kind NOT IN('cash','bank','pos') THEN RAISE EXCEPTION 'الحساب المالي غير متاح' USING ERRCODE='22023'; END IF;$p$);
SELECT pg_temp.patch($p$erp_treasury_private.before_treasury_execute(uuid,text,jsonb,uuid)$p$::regprocedure,
  $p$NOT BETWEEN 1 AND 100 THEN RAISE EXCEPTION 'Invalid treasury account'; END IF;$p$,
  $p$NOT BETWEEN 1 AND 100 THEN RAISE EXCEPTION 'اختر نوع الحساب واكتب اسمه' USING ERRCODE='22023'; END IF;$p$);

-- F2 accounting writes by page; the chart tick also opens account saving to a non-accountant
SELECT pg_temp.patch($p$erp_branch_private.erp_accounting_write_before_scope(uuid,text,jsonb,uuid)$p$::regprocedure,
  $p$role_name:=erp_accounting_private.authorize(p_cafe_id,permission);$p$,
  $p$role_name:=erp_accounting_private.authorize(p_cafe_id,permission);PERFORM aldeem_people_private.accounting_gate(p_cafe_id,p_action,permission);$p$);
SELECT pg_temp.patch($p$erp_branch_private.erp_accounting_write_before_scope(uuid,text,jsonb,uuid)$p$::regprocedure,
  $p$IF p_action='account_save' AND (role_name NOT IN('owner','accountant') AND NOT employee_access_private.scoped_grant(p_cafe_id)) THEN$p$,
  $p$IF p_action='account_save' AND (role_name NOT IN('owner','accountant') AND NOT employee_access_private.scoped_grant(p_cafe_id) AND NOT aldeem_people_private.section_allowed(p_cafe_id,ARRAY['finance-chart-of-accounts'],ARRAY['create','update'])) THEN$p$);
-- F6 a cost center without a code or name was refused with a raw not-null error
SELECT pg_temp.patch($p$erp_accounting_private.save_cost_center(uuid,jsonb)$p$::regprocedure,
  $p$parent uuid:=(p->>'parentId')::uuid;BEGIN$p$,
  $p$parent uuid:=(p->>'parentId')::uuid;BEGIN
 IF length(btrim(coalesce(p->>'code','')))=0 OR length(btrim(coalesce(p->>'name','')))=0 THEN RAISE EXCEPTION 'اكتب رمز مركز التكلفة واسمه' USING ERRCODE='22023';END IF;$p$);

-- F2 finance writes by voucher kind
SELECT pg_temp.patch($p$erp_branch_private.erp_finance_write_before_scope(uuid,text,jsonb,uuid)$p$::regprocedure,
  $p$PERFORM erp_finance_private.authorize(p_cafe_id,permission);$p$,
  $p$PERFORM erp_finance_private.authorize(p_cafe_id,permission);PERFORM aldeem_people_private.finance_gate(p_cafe_id,p_action,p_data,permission);$p$);

-- F6 the action-key refusal in Arabic (the app already passes Arabic messages through and maps 42501)
SELECT pg_temp.patch($p$employee_access_private.invoke(text,jsonb)$p$::regprocedure,
  $p$RAISE EXCEPTION 'Employee permission denied' USING ERRCODE='42501';$p$,
  $p$RAISE EXCEPTION 'لا تملك صلاحية هذا الإجراء' USING ERRCODE='42501';$p$);
SELECT pg_temp.patch($p$employee_access_private.assert_and_consume(uuid,text,text,jsonb,uuid)$p$::regprocedure,
  $p$RAISE EXCEPTION 'Employee permission denied' USING ERRCODE='42501';$p$,
  $p$RAISE EXCEPTION 'لا تملك صلاحية هذا الإجراء' USING ERRCODE='42501';$p$);

-- F5 a platform admin is the owner only inside a maintenance session
SELECT pg_temp.patch($p$aldeem_people_private.assert_owner()$p$::regprocedure,
  $p$NOT (public.is_platform_admin() OR (brand_finance_private.role_for(c) = 'owner'$p$,
  $p$NOT ((public.is_platform_admin() AND brand_finance_private.invoice_settings_maintenance(c)) OR (brand_finance_private.role_for(c) = 'owner'$p$);
SELECT pg_temp.patch($p$aldeem_people_private.within_own(uuid,jsonb)$p$::regprocedure,
  $p$SELECT (public.is_platform_admin() OR EXISTS$p$,
  $p$SELECT ((public.is_platform_admin() AND brand_finance_private.invoice_settings_maintenance(c)) OR EXISTS$p$);
SELECT pg_temp.patch($p$aldeem_people_private.guard_employee()$p$::regprocedure,
  $p$DECLARE owner boolean := auth.uid() IS NULL OR public.is_platform_admin() OR EXISTS$p$,
  $p$DECLARE owner boolean := auth.uid() IS NULL OR (public.is_platform_admin() AND brand_finance_private.invoice_settings_maintenance(NEW.cafe_id)) OR EXISTS$p$);
-- An ERP user without a role assignment reads the system only with an active finance staff row (Aldeem; other brands unchanged)
SELECT pg_temp.patch($p$erp_access_private.allowed_before_system_settings(uuid,text,text)$p$::regprocedure,
  $p$IF counted=0 THEN RETURN true;$p$,
  $p$IF counted=0 THEN RETURN p_cafe IS DISTINCT FROM aldeem_people_private.cafe() OR EXISTS(SELECT 1 FROM public.bf_staff s WHERE s.cafe_id=p_cafe AND s.user_id=auth.uid() AND s.active);$p$);

-- F3 F4 F5 F6 employee access save
SELECT pg_temp.patch($p$public.aldeem_employee_access_save(uuid,uuid,jsonb,integer)$p$::regprocedure,
  $p$owner boolean := (public.is_platform_admin() OR EXISTS$p$,
  $p$owner boolean := ((public.is_platform_admin() AND brand_finance_private.invoice_settings_maintenance(c)) OR EXISTS$p$);
SELECT pg_temp.patch($p$public.aldeem_employee_access_save(uuid,uuid,jsonb,integer)$p$::regprocedure,
  $p$  IF e.revision IS DISTINCT FROM p_revision THEN
    IF aldeem_people_private.clean_actions(coalesce(e.payload->'pageActions', '{}'::jsonb)) = acts AND (e.payload->>'jobRoleId') IS NOT DISTINCT FROM p_role::text THEN RETURN e.revision; END IF;
    RAISE EXCEPTION 'تغير ملف الموظف أعد فتحه' USING ERRCODE = '40001';
  END IF;
$p$,
  '');
SELECT pg_temp.patch($p$public.aldeem_employee_access_save(uuid,uuid,jsonb,integer)$p$::regprocedure,
  $p$IF NOT aldeem_people_private.within_own(c, coalesce(e.payload->'pageActions', '{}'::jsonb)) THEN RAISE EXCEPTION 'لهذا الموظف أزرار لا تملكها فلا يعدلها إلا من يملكها' USING ERRCODE = '42501'; END IF;$p$,
  $p$IF NOT aldeem_people_private.within_own(c, coalesce(e.payload->'pageActions', '{}'::jsonb)) THEN RAISE EXCEPTION 'لهذا الموظف أزرار لا تملكها فلا يعدلها إلا من يملكها' USING ERRCODE = '42501'; END IF;
    -- nor change or clear a job role whose buttons the delegate does not hold
    IF (e.payload->>'jobRoleId') IS NOT NULL AND (e.payload->>'jobRoleId') IS DISTINCT FROM p_role::text
       AND NOT aldeem_people_private.within_own(c, coalesce((SELECT r.page_actions FROM aldeem_people_private.job_roles r WHERE r.cafe_id = c AND r.id::text = e.payload->>'jobRoleId'), '{}'::jsonb)) THEN
      RAISE EXCEPTION 'دور هذا الموظف فيه أزرار لا تملكها فلا يغيره إلا من يملكها' USING ERRCODE = '42501';
    END IF;$p$);
SELECT pg_temp.patch($p$public.aldeem_employee_access_save(uuid,uuid,jsonb,integer)$p$::regprocedure,
  $p$  PERFORM set_config('aldeem.people_grant', p_employee::text, true);$p$,
  $p$  -- a stale save of the same content answers its revision, only after the permission checks above
  IF e.revision IS DISTINCT FROM p_revision THEN
    IF aldeem_people_private.clean_actions(coalesce(e.payload->'pageActions', '{}'::jsonb)) = acts AND (e.payload->>'jobRoleId') IS NOT DISTINCT FROM p_role::text THEN RETURN e.revision; END IF;
    RAISE EXCEPTION 'تغير ملف الموظف أعد فتحه' USING ERRCODE = '40001';
  END IF;
  PERFORM set_config('aldeem.people_grant', p_employee::text, true);$p$);
SELECT pg_temp.patch($p$public.aldeem_employee_access_save(uuid,uuid,jsonb,integer)$p$::regprocedure,
  $p$IF p_role IS NOT NULL AND e.user_id IS NOT NULL THEN$p$,
  $p$IF p_role IS NOT NULL AND e.user_id IS NOT NULL AND owner THEN$p$);

-- F3 a delegate gives a job role only «عرض ومتابعة» or his own finance role
SELECT pg_temp.patch($p$public.aldeem_job_role_save(jsonb)$p$::regprocedure,
  $p$IF NOT aldeem_people_private.within_own(c, acts) THEN RAISE EXCEPTION 'لا يمكنك منح أزرار لا تملكها' USING ERRCODE = '42501'; END IF;$p$,
  $p$IF NOT aldeem_people_private.within_own(c, acts) THEN RAISE EXCEPTION 'لا يمكنك منح أزرار لا تملكها' USING ERRCODE = '42501'; END IF;
  IF nullif(p->>'portalRole', '') IS NOT NULL AND p->>'portalRole' NOT IN ('auditor', 'warehouse', 'accountant', 'cashier', 'manager') THEN RAISE EXCEPTION 'اختر دوره في المالية' USING ERRCODE = '22023'; END IF;
  IF (rid IS NULL OR nullif(p->>'portalRole', '') IS DISTINCT FROM (SELECT j.portal_role FROM aldeem_people_private.job_roles j WHERE j.cafe_id = c AND j.id = rid))
     AND NOT aldeem_people_private.portal_role_within(c, coalesce(nullif(p->>'portalRole', ''), 'auditor')) THEN
    RAISE EXCEPTION 'لا يمكنك اختيار دور في المالية أعلى من دورك' USING ERRCODE = '42501';
  END IF;$p$);
-- The roles page learns the viewer's own finance role, for the choices it offers him
SELECT pg_temp.patch($p$public.aldeem_job_roles_read()$p$::regprocedure,
  $p$'owner', EXISTS (SELECT 1 FROM public.cafes WHERE id = c AND owner_user_id = auth.uid())));$p$,
  $p$'owner', EXISTS (SELECT 1 FROM public.cafes WHERE id = c AND owner_user_id = auth.uid()) OR aldeem_people_private.admin_maintains(c),
      'myRole', (SELECT s.role FROM public.bf_staff s WHERE s.cafe_id = c AND s.user_id = auth.uid() AND s.active)));$p$);

COMMIT;
