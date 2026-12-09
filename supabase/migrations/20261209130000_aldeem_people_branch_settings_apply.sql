-- Khayal Aldeem settings audit (2026-12-09), employees, attendance, payroll and branches settings pages.
-- Part 1 below: the employee advances account. Part 2 (after it): task templates, commissions and payroll templates pages.
-- Aldeem keeps its employee advances in accounts of the «employee» kind (ذمم العاملين and one advance account per employee),
-- so its payroll settings could not name any of them as «حساب سلف الموظفين»: the page listed receivable and other asset accounts
-- only and the database refused anything else. For Aldeem only, the advances account may also be an employee account, at
-- every place that checks it (saving the settings, approving a loan, collecting a loan installment by voucher, deducting it on
-- a payslip). Every other brand keeps the receivable and other asset kinds.
BEGIN;

CREATE FUNCTION pg_temp.patch(p_fn regprocedure, p_anchor text, p_replacement text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE d text := pg_get_functiondef(p_fn); n int := (length(d) - length(replace(d, p_anchor, ''))) / length(p_anchor);
BEGIN
  IF n <> 1 THEN RAISE EXCEPTION 'anchor in % found % times: %', p_fn, n, left(p_anchor, 90); END IF;
  EXECUTE replace(d, p_anchor, p_replacement);
END $$;

-- Saving the payroll settings
SELECT pg_temp.patch($p$erp_branch_private.erp_payroll_write_before_scope(uuid,text,jsonb,uuid)$p$::regprocedure,
  $p$(p_data->>'receivableAccountId')::uuid,ARRAY['other_asset','receivable'])$p$,
  $p$(p_data->>'receivableAccountId')::uuid,ARRAY['other_asset','receivable']||CASE WHEN p_cafe_id=aldeem_people_private.cafe() THEN ARRAY['employee'] ELSE '{}'::text[] END)$p$);
-- Collecting a loan installment by voucher
SELECT pg_temp.patch($p$erp_branch_private.erp_payroll_write_before_scope(uuid,text,jsonb,uuid)$p$::regprocedure,
  $p$(settings->>'receivableAccountId')::uuid,ARRAY['other_asset','receivable'])$p$,
  $p$(settings->>'receivableAccountId')::uuid,ARRAY['other_asset','receivable']||CASE WHEN p_cafe_id=aldeem_people_private.cafe() THEN ARRAY['employee'] ELSE '{}'::text[] END)$p$);
-- Approving a loan or a payslip
SELECT pg_temp.patch($p$erp_payroll_private.approve(uuid,uuid)$p$::regprocedure,
  $p$(settings->>'receivableAccountId')::uuid,ARRAY['other_asset','receivable'])$p$,
  $p$(settings->>'receivableAccountId')::uuid,ARRAY['other_asset','receivable']||CASE WHEN p_cafe=aldeem_people_private.cafe() THEN ARRAY['employee'] ELSE '{}'::text[] END)$p$);
-- Deducting a loan installment on a payslip
SELECT pg_temp.patch($p$erp_payroll_private.approve(uuid,uuid)$p$::regprocedure,
  $p$PERFORM erp_asset_private.account(p_cafe,account,ARRAY['other_asset','receivable'])$p$,
  $p$PERFORM erp_asset_private.account(p_cafe,account,ARRAY['other_asset','receivable']||CASE WHEN p_cafe=aldeem_people_private.cafe() THEN ARRAY['employee'] ELSE '{}'::text[] END)$p$);
-- ===========================================================================================================================
-- Phase 2 (2026-12-09): the sections the settings audit had hidden for Aldeem are added in Aldeem's own pages
--   «قوالب مهام الموظفين» (config-employee-tasks): task templates and task types for onboarding and offboarding
--   «العمولات» (config-commissions): commission rules, commission periods and their approval, fed by Aldeem's own sales and
--     kept on the employee record, so a seller without a sign-in receives his commission on his payslip
--   «قوالب الرواتب» (config-payroll-templates): print and email templates of payslips, contracts and advances, and the payroll
--     email rules (contract notices); Aldeem's sending rules go by email only
-- Each page is its own tick in the employee permission window. The owner and a platform administrator in maintenance keep
-- everything, an administrator outside maintenance is refused like on every settings page, and every other brand is unchanged
-- (apart from the payout guard in 7, a fix for every brand)
-- Every anchor below is one line, and each patch leaves a complete function on its own
-- ===========================================================================================================================

-- 1. The page matrix rows of the three pages. Their saves are checked below by Aldeem's own tick, so they carry no key
SELECT pg_temp.patch('aldeem_people_private.page_matrix()'::regprocedure,
  $p$('config-branches','update','page',NULL,NULL),$p$,
  $p$('config-branches','update','page',NULL,NULL),
('config-employee-tasks','view','page',NULL,NULL),
('config-employee-tasks','create','page',NULL,NULL),
('config-employee-tasks','update','page',NULL,NULL),
('config-employee-tasks','delete','page',NULL,NULL),
('config-commissions','view','page',NULL,NULL),
('config-commissions','create','page',NULL,NULL),
('config-commissions','update','page',NULL,NULL),
('config-commissions','delete','page',NULL,NULL),
('config-commissions','approve','page',NULL,NULL),
('config-payroll-templates','view','page',NULL,NULL),
('config-payroll-templates','create','page',NULL,NULL),
('config-payroll-templates','update','page',NULL,NULL),
('config-payroll-templates','delete','page',NULL,NULL),$p$);

-- 1b. Aldeem's commissions belong to the employee record. A seller is chosen at the counter from the employees of the account by
--     employee id and may have no sign-in, so an Aldeem commission row and a sale assignment name the employee record in
--     hr_employee_id and leave employee_id (a sign-in) empty. Every other brand keeps employee_id and never fills the new column
ALTER TABLE public.erp_commission_rows ADD COLUMN hr_employee_id uuid, ALTER COLUMN employee_id DROP NOT NULL,
  ADD CONSTRAINT erp_commission_rows_hr_employee_fkey FOREIGN KEY (cafe_id, hr_employee_id) REFERENCES public.erp_hr_employees(cafe_id, id),
  ADD CONSTRAINT erp_commission_rows_one_employee CHECK (num_nonnulls(employee_id, hr_employee_id) = 1);
CREATE UNIQUE INDEX erp_commission_rows_hr_employee_rule_key ON public.erp_commission_rows(cafe_id, period_id, hr_employee_id, rule_id) WHERE hr_employee_id IS NOT NULL;
ALTER TABLE public.erp_commission_sales ADD COLUMN hr_employee_id uuid, ALTER COLUMN employee_id DROP NOT NULL,
  ADD CONSTRAINT erp_commission_sales_hr_employee_fkey FOREIGN KEY (cafe_id, hr_employee_id) REFERENCES public.erp_hr_employees(cafe_id, id),
  ADD CONSTRAINT erp_commission_sales_one_employee CHECK (num_nonnulls(employee_id, hr_employee_id) = 1);

-- 2. Helpers. Each answers false for every other brand and for the owner side, which keep their own checks
-- A task template or task type command by an Aldeem employee: refuses without the page's tick and answers true, so the
-- caller skips the owner check it replaces
CREATE FUNCTION aldeem_people_private.task_settings_tick(c uuid, p_action text, p_data jsonb) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO ''
AS $$
BEGIN
  IF NOT (p_action IN('save_template','save_type') OR (p_action='delete' AND p_data->>'kind' IN('template','type'))) THEN RETURN false; END IF;
  RETURN aldeem_people_private.settings_tick(c,'config-employee-tasks',CASE WHEN p_action='delete' THEN 'delete' WHEN nullif(p_data->>'id','') IS NULL THEN 'create' ELSE 'update' END);
END $$;
-- An Aldeem employee who holds the task templates page without a tasks role: reads the templates and types only
CREATE FUNCTION aldeem_people_private.task_settings_reader(c uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO ''
AS $$ SELECT aldeem_people_private.settings_staff(c,ARRAY['config-employee-tasks'],'view')
  AND NOT (coalesce(brand_finance_private.role_for(c) IN('owner','manager','accountant','auditor'),false) AND erp_access_private.allowed(c,'tasks','read')) $$;
-- A commissions command by an Aldeem employee: view reads the page, create, update and delete edit the rules and periods,
-- approve approves, rejects, reopens and pays out a period (a payout also needs the treasury rights its voucher checks)
CREATE FUNCTION aldeem_people_private.commission_tick(c uuid, p_action text, p_data jsonb) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO ''
AS $$
BEGIN
  RETURN aldeem_people_private.settings_tick(c,'config-commissions',CASE WHEN p_action IN('approve','reject','reopen','payout') THEN 'approve'
    WHEN p_action IN('delete_rule','delete_period') THEN 'delete' WHEN p_action IN('save_rule','create_period') AND nullif(p_data->>'id','') IS NULL THEN 'create' ELSE 'update' END);
END $$;
-- A payroll template command by an Aldeem employee. Reading the «قوالب الرواتب» page needs its view tick and shows the payroll
-- templates, payroll email rules and payroll messages only; listing the templates of one payroll kind (the print chooser of a
-- payslip, contract or advance) needs the view tick of that page or of the payroll page; saving or deleting a payroll print or
-- email template, a payroll email rule, or retrying or cancelling a payroll message needs the page's create, update or delete
-- tick. Anything else keeps the existing role checks
CREATE FUNCTION aldeem_people_private.payroll_template_access(c uuid, p_action text, p_input jsonb) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO ''
AS $$
DECLARE kinds text[] := ARRAY['payroll','payroll_contract','payroll_loan']; i text := nullif(p_input->>'id',''); k text; found_row boolean;
BEGIN
  IF c IS DISTINCT FROM aldeem_people_private.cafe() OR brand_finance_private.role_for(c) IS NOT DISTINCT FROM 'owner' THEN RETURN false; END IF;
  IF p_action = 'read' THEN RETURN aldeem_people_private.section_allowed(c, ARRAY['config-payroll-templates'], ARRAY['view']); END IF;
  IF p_action = 'templates' THEN
    RETURN coalesce(p_input->>'kind','') = ANY (kinds) AND aldeem_people_private.section_allowed(c, ARRAY['config-payroll-templates','employee-payroll'], ARRAY['view']);
  END IF;
  IF p_action = 'save' THEN
    IF coalesce(p_input->>'kind','') <> ALL (kinds) OR coalesce(p_input->>'channel','') NOT IN('print','email') THEN RETURN false; END IF;
    SELECT kind INTO k FROM public.erp_document_templates WHERE cafe_id=c AND id::text=i;
    IF k IS NOT NULL AND k <> ALL (kinds) THEN RETURN false; END IF;
    PERFORM aldeem_people_private.section_gate(c, ARRAY['config-payroll-templates'], ARRAY[CASE WHEN k IS NULL THEN 'create' ELSE 'update' END]);
    RETURN true;
  ELSIF p_action = 'delete' THEN
    SELECT kind INTO k FROM public.erp_document_templates WHERE cafe_id=c AND id::text=i;
    IF k IS NULL OR k <> ALL (kinds) THEN RETURN false; END IF;
    PERFORM aldeem_people_private.section_gate(c, ARRAY['config-payroll-templates'], ARRAY['delete']);
    RETURN true;
  ELSIF p_action = 'rule' THEN
    IF coalesce(p_input->>'entity','') NOT IN('payroll','payroll_contract') OR coalesce(p_input->>'channel','') <> 'email' OR coalesce(p_input->>'recipient','') <> 'employee'
       OR NOT EXISTS (SELECT 1 FROM public.erp_document_templates WHERE cafe_id=c AND id::text=p_input->>'template_id' AND channel='email' AND kind = ANY (kinds)) THEN RETURN false; END IF;
    SELECT true, payload->>'entity' INTO found_row, k FROM public.erp_template_rules WHERE cafe_id=c AND id::text=i;
    IF coalesce(found_row,false) AND coalesce(k,'') NOT IN('payroll','payroll_contract') THEN RETURN false; END IF;
    PERFORM aldeem_people_private.section_gate(c, ARRAY['config-payroll-templates'], ARRAY[CASE WHEN coalesce(found_row,false) THEN 'update' ELSE 'create' END]);
    RETURN true;
  ELSIF p_action = 'rule_delete' THEN
    SELECT payload->>'entity' INTO k FROM public.erp_template_rules WHERE cafe_id=c AND id::text=i;
    IF coalesce(k,'') NOT IN('payroll','payroll_contract') THEN RETURN false; END IF;
    PERFORM aldeem_people_private.section_gate(c, ARRAY['config-payroll-templates'], ARRAY['delete']);
    RETURN true;
  ELSIF p_action IN('retry','cancel') THEN
    SELECT entity INTO k FROM public.erp_template_deliveries WHERE cafe_id=c AND id::text=i;
    IF coalesce(k,'') <> ALL (kinds) THEN RETURN false; END IF;
    PERFORM aldeem_people_private.section_gate(c, ARRAY['config-payroll-templates'], ARRAY['update']);
    RETURN true;
  END IF;
  RETURN false;
END $$;
-- What the «قوالب الرواتب» page reads for an Aldeem employee: the payroll templates, the payroll email rules and the last 300
-- payroll messages, in the shape of the templates snapshot
CREATE FUNCTION aldeem_people_private.payroll_templates_read(c uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO ''
AS $$ SELECT jsonb_build_object(
  'templates', coalesce((SELECT jsonb_agg(to_jsonb(x)-'cafe_id' ORDER BY updated_at DESC) FROM erp_branch_private.erp_document_templates x WHERE cafe_id=c AND kind IN('payroll','payroll_contract','payroll_loan')),'[]'::jsonb),
  'rules', coalesce((SELECT jsonb_agg(payload||jsonb_build_object('revision',revision)) FROM erp_branch_private.erp_template_rules WHERE cafe_id=c AND payload->>'entity' IN('payroll','payroll_contract')),'[]'::jsonb),
  'deliveries', coalesce((SELECT jsonb_agg(to_jsonb(x)-'cafe_id'-'lease_id'-'lease_until'-'values'-'cc'-'bcc' ORDER BY created_at DESC) FROM (SELECT * FROM erp_branch_private.erp_template_deliveries WHERE cafe_id=c AND entity IN('payroll','payroll_contract','payroll_loan') ORDER BY created_at DESC LIMIT 300) x),'[]'::jsonb)) $$;
-- Aldeem's automatic sending rules go by email only, whoever saves them and from whichever page: a text message or WhatsApp
-- rule would send from a number this account does not use for its notices
CREATE FUNCTION aldeem_people_private.template_rule_email_only() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $$
BEGIN
  IF NEW.cafe_id = aldeem_people_private.cafe() AND coalesce(NEW.payload->>'channel','') <> 'email' THEN
    RAISE EXCEPTION 'قواعد الإرسال في هذا الحساب بالبريد الإلكتروني فقط' USING ERRCODE='22023';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER aldeem_template_rule_email_only BEFORE INSERT OR UPDATE ON public.erp_template_rules FOR EACH ROW EXECUTE FUNCTION aldeem_people_private.template_rule_email_only();
-- The employee a sale counts for in commissions. For Aldeem it is the employee record: the seller chosen at the counter (an
-- employee of the same account, chosen by employee id, with or without a sign-in), otherwise the employee record of whoever
-- issued the sale; a sale issued by someone without an employee record and without a seller answers NULL and stays unassigned
-- until it is assigned on the commissions page. Every other brand keeps the issuer's sign-in
CREATE FUNCTION erp_commission_private.default_employee(p_cafe uuid, p_document uuid, p_created_by uuid) RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO ''
AS $$
DECLARE seller text;
BEGIN
  IF p_cafe IS DISTINCT FROM aldeem_people_private.cafe() THEN RETURN p_created_by; END IF;
  SELECT nullif(q.payload->>'sellerId','') INTO seller FROM aldeem_pos_private.requests q
   WHERE q.cafe_id=p_cafe AND q.document_id=p_document AND q.action='sale' ORDER BY q.created_at LIMIT 1;
  IF seller IS NOT NULL THEN RETURN (SELECT e.id FROM public.erp_hr_employees e WHERE e.cafe_id=p_cafe AND e.id::text=seller); END IF;
  RETURN (SELECT e.id FROM public.erp_hr_employees e WHERE e.cafe_id=p_cafe AND e.user_id=p_created_by);
END $$;
-- Who may receive a commission: for Aldeem an active employee record, for every other brand the owner or an active staff member
CREATE FUNCTION erp_commission_private.staff_member(p_cafe uuid, p_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO ''
AS $$ SELECT CASE WHEN p_cafe = aldeem_people_private.cafe()
  THEN EXISTS (SELECT 1 FROM public.erp_hr_employees WHERE cafe_id=p_cafe AND id=p_id AND active)
  ELSE erp_org_private.staff(p_cafe,p_id) END $$;
-- Aldeem's commission period: the calculation of erp_commission_private.fill_period, keyed on the employee record. The name,
-- department and designation come from the employee record and the role from the employee's sign-in when there is one
CREATE FUNCTION erp_commission_private.fill_period_hr(p_cafe uuid, p_id uuid) RETURNS void
LANGUAGE plpgsql SET search_path TO ''
AS $$
DECLARE period public.erp_commission_periods;rule public.erp_commission_rules;all_lines jsonb;matched jsonb;calc jsonb;employee uuid;employee_name text;employee_role text;dep uuid;designation uuid;
BEGIN
 SELECT * INTO STRICT period FROM public.erp_commission_periods WHERE cafe_id=p_cafe AND id=p_id FOR UPDATE;
 IF period.status<>'open' THEN RAISE EXCEPTION 'الفترة المغلقة لا تقبل إعادة الاحتساب' USING ERRCODE='22023';END IF;
 all_lines:=erp_commission_private.sales(p_cafe,period.date_from,period.date_to);
 IF jsonb_array_length(all_lines)>10000 THEN RAISE EXCEPTION 'الفترة تحتوي معاملات كثيرة اختر فترة أقصر' USING ERRCODE='22023';END IF;
 DELETE FROM public.erp_commission_rows WHERE cafe_id=p_cafe AND period_id=p_id;
 FOR rule IN SELECT * FROM public.erp_commission_rules WHERE cafe_id=p_cafe AND active AND (jsonb_array_length(period.criteria->'ruleIds')=0 OR period.criteria->'ruleIds' ? id::text) LOOP
  FOR employee IN SELECT DISTINCT (l->>'employeeId')::uuid FROM jsonb_array_elements(all_lines) l WHERE nullif(l->>'employeeId','') IS NOT NULL LOOP
   employee_name:=NULL;employee_role:=NULL;dep:=NULL;designation:=NULL;
   SELECT concat_ws(' ',e.first_name,nullif(e.last_name,'')),s.role,coalesce(e.department_id,o.department_id),coalesce(e.designation_id,o.designation_id)
     INTO employee_name,employee_role,dep,designation
     FROM public.erp_hr_employees e
     LEFT JOIN public.bf_staff s ON s.cafe_id=e.cafe_id AND s.user_id=e.user_id AND s.active
     LEFT JOIN public.erp_org_assignments o ON o.cafe_id=e.cafe_id AND o.user_id=e.user_id
    WHERE e.cafe_id=p_cafe AND e.id=employee AND e.active;
   IF employee_name IS NULL OR (jsonb_array_length(period.criteria->'staffIds')>0 AND NOT(period.criteria->'staffIds' ? employee::text)) THEN CONTINUE;END IF;
   IF (period.criteria->>'departmentId' IS NOT NULL AND period.criteria->>'departmentId' IS DISTINCT FROM dep::text) OR (period.criteria->>'designationId' IS NOT NULL AND period.criteria->>'designationId' IS DISTINCT FROM designation::text) THEN CONTINUE;END IF;
   SELECT coalesce(jsonb_agg(l),'[]') INTO matched FROM jsonb_array_elements(all_lines) l WHERE l->>'employeeId'=employee::text AND (period.criteria->>'branchId' IS NULL OR l->>'branchId'=period.criteria->>'branchId') AND (rule.payload->'staffIds' ? employee::text OR rule.payload->'roles' ? employee_role OR rule.payload->'departmentIds' ? dep::text OR rule.payload->'branchIds' ? (l->>'branchId'));
   calc:=erp_commission_private.calculate(rule.payload,matched);
   IF jsonb_array_length(calc->'lines')=0 THEN CONTINUE;END IF;
   IF EXISTS(SELECT 1 FROM public.erp_commission_rows x JOIN public.erp_commission_periods p ON p.cafe_id=x.cafe_id AND p.id=x.period_id WHERE x.cafe_id=p_cafe AND x.rule_id=rule.id AND x.hr_employee_id=employee AND p.id<>p_id AND p.status<>'rejected' AND p.date_from<=period.date_to AND p.date_to>=period.date_from) THEN RAISE EXCEPTION 'توجد فترة عمولة متداخلة للموظف والقاعدة نفسها' USING ERRCODE='22023';END IF;
   INSERT INTO public.erp_commission_rows(cafe_id,period_id,employee_id,hr_employee_id,employee_name,rule_id,rule_name,rule_snapshot,target,achievement,total,lines) VALUES(p_cafe,p_id,NULL,employee,employee_name,rule.id,rule.name,rule.payload,(rule.payload->>'targetAmount')::numeric,(calc->>'achievement')::numeric,(calc->>'total')::numeric,calc->'lines');
  END LOOP;
 END LOOP;
 IF NOT EXISTS(SELECT 1 FROM public.erp_commission_rows WHERE cafe_id=p_cafe AND period_id=p_id) THEN RAISE EXCEPTION 'لا توجد مبيعات مدفوعة مؤهلة للموظفين والقواعد المختارة' USING ERRCODE='22023';END IF;
 UPDATE public.erp_commission_periods SET total=(SELECT sum(total) FROM public.erp_commission_rows WHERE cafe_id=p_cafe AND period_id=p_id) WHERE cafe_id=p_cafe AND id=p_id;
END $$;
REVOKE ALL ON FUNCTION aldeem_people_private.task_settings_tick(uuid,text,jsonb), aldeem_people_private.task_settings_reader(uuid),
  aldeem_people_private.commission_tick(uuid,text,jsonb), aldeem_people_private.payroll_template_access(uuid,text,jsonb),
  aldeem_people_private.payroll_templates_read(uuid), aldeem_people_private.template_rule_email_only(),
  erp_commission_private.default_employee(uuid,uuid,uuid), erp_commission_private.staff_member(uuid,uuid),
  erp_commission_private.fill_period_hr(uuid,uuid) FROM PUBLIC, anon, authenticated, service_role;

-- 3. Task templates and task types: the page's ticks replace the owner check for an Aldeem employee, and an employee who holds
--    the page without a tasks role reads the templates and types, never the tasks, flows, events or notes
SELECT pg_temp.patch('erp_branch_private.erp_tasks_execute_before_scope(uuid,text,jsonb,uuid)'::regprocedure,
  $p$PERFORM erp_access_private.assert_allowed(p_cafe_id,'tasks',erp_access_private.action(p_action,p_data));$p$,
  $p$IF NOT aldeem_people_private.task_settings_tick(p_cafe_id,p_action,p_data) THEN PERFORM erp_access_private.assert_allowed(p_cafe_id,'tasks',erp_access_private.action(p_action,p_data));END IF;$p$);
SELECT pg_temp.patch('erp_branch_private.erp_tasks_execute_before_scope(uuid,text,jsonb,uuid)'::regprocedure,
  $p$r:=erp_task_private.access(p_cafe_id,true,p_action IN('save_type','save_template','settings'));$p$,
  $p$r:=CASE WHEN aldeem_people_private.task_settings_tick(p_cafe_id,p_action,p_data) THEN 'owner' ELSE erp_task_private.access(p_cafe_id,true,p_action IN('save_type','save_template','settings')) END;$p$);
-- A task template is checked against the tasks read right when it is saved; the page's view tick stands for it
SELECT pg_temp.patch('erp_task_private.target_visible_deep(uuid,text,uuid,text[])'::regprocedure,
  $p$IF NOT erp_access_private.allowed(c,'tasks','read')THEN RETURN false;END IF;$p$,
  $p$IF NOT erp_access_private.allowed(c,'tasks','read') AND NOT (k='task_template' AND aldeem_people_private.settings_staff(c,ARRAY['config-employee-tasks'],'view'))THEN RETURN false;END IF;$p$);
SELECT pg_temp.patch('erp_access_private.snapshot_erp_tasks_read(uuid,jsonb)'::regprocedure,
  $p$BEGIN PERFORM erp_access_private.assert_allowed(p_cafe_id,'tasks','read');$p$,
  $p$BEGIN IF NOT aldeem_people_private.task_settings_reader(p_cafe_id) THEN PERFORM erp_access_private.assert_allowed(p_cafe_id,'tasks','read');END IF;$p$);
SELECT pg_temp.patch('erp_access_private.snapshot_erp_tasks_read(uuid,jsonb)'::regprocedure,
  $p$r:=erp_task_private.access(p_cafe_id);$p$,
  $p$r:=CASE WHEN aldeem_people_private.task_settings_reader(p_cafe_id) THEN 'settings' ELSE erp_task_private.access(p_cafe_id) END;$p$);
SELECT pg_temp.patch('erp_access_private.snapshot_erp_tasks_read(uuid,jsonb)'::regprocedure,
  $p$RETURN result||jsonb_build_object($p$,
  $p$IF r='settings' THEN result:=jsonb_build_object('tasks','[]'::jsonb,'total',0,'page',v_page);END IF;RETURN result||jsonb_build_object($p$);
SELECT pg_temp.patch('erp_access_private.snapshot_erp_tasks_read(uuid,jsonb)'::regprocedure,
  $p$FROM erp_branch_private.erp_task_flows f WHERE cafe_id=p_cafe_id AND NOT EXISTS$p$,
  $p$FROM erp_branch_private.erp_task_flows f WHERE cafe_id=p_cafe_id AND r<>'settings' AND NOT EXISTS$p$);
SELECT pg_temp.patch('erp_access_private.snapshot_erp_tasks_read(uuid,jsonb)'::regprocedure,
  $p$FROM erp_branch_private.erp_task_events WHERE cafe_id=p_cafe_id AND(task_id IS NULL$p$,
  $p$FROM erp_branch_private.erp_task_events WHERE cafe_id=p_cafe_id AND r<>'settings' AND(task_id IS NULL$p$);
SELECT pg_temp.patch('erp_access_private.snapshot_erp_tasks_read(uuid,jsonb)'::regprocedure,
  $p$FROM erp_branch_private.erp_task_notes n WHERE cafe_id=p_cafe_id AND task_id=v_id$p$,
  $p$FROM erp_branch_private.erp_task_notes n WHERE cafe_id=p_cafe_id AND r<>'settings' AND task_id=v_id$p$);
SELECT pg_temp.patch('erp_access_private.snapshot_erp_tasks_read(uuid,jsonb)'::regprocedure,
  $p$'canWrite',r IN('owner','manager'),'canConfigure',r='owner');$p$,
  $p$'canWrite',r IN('owner','manager'),'canConfigure',r='owner' OR aldeem_people_private.settings_staff(p_cafe_id,ARRAY['config-employee-tasks'],'create') OR aldeem_people_private.settings_staff(p_cafe_id,ARRAY['config-employee-tasks'],'update'));$p$);

-- 4. Commissions fed by Aldeem's sales: the seller recorded at the counter (an employee record, 1b), and Aldeem's inventory catalogue (bf_items with
--    their inventory category) as the products and categories a rule targets, which its sale lines carry
SELECT pg_temp.patch('erp_commission_private.sales(uuid,date,date)'::regprocedure,
  $p$'employeeId',coalesce(a.employee_id,d.created_by)$p$,
  $p$'employeeId',coalesce(a.hr_employee_id,a.employee_id,erp_commission_private.default_employee(d.cafe_id,d.id,d.created_by))$p$);
SELECT pg_temp.patch('erp_commission_private.sales(uuid,date,date)'::regprocedure,
  $p$LEFT JOIN public.menu_categories c ON c.cafe_id=p.cafe_id AND c.id=p.category_id$p$,
  $p$LEFT JOIN public.menu_categories c ON c.cafe_id=p.cafe_id AND c.id=p.category_id
 LEFT JOIN public.erp_inventory_items ii ON d.cafe_id=aldeem_people_private.cafe() AND ii.cafe_id=d.cafe_id AND ii.item_id::text=l->>'product_id'
 LEFT JOIN public.erp_inventory_catalogs ic ON ic.cafe_id=ii.cafe_id AND ic.id=ii.category_id AND ic.kind='category'$p$);
SELECT pg_temp.patch('erp_commission_private.sales(uuid,date,date)'::regprocedure,
  $p$'category',coalesce(c.name,'')$p$,
  $p$'category',coalesce(c.name,ic.name,'')$p$);
SELECT pg_temp.patch('public.erp_commissions_sales(uuid,date,date,text,integer)'::regprocedure,
  $p$coalesce(a.employee_id,d.created_by) employee_id$p$,
  $p$coalesce(a.hr_employee_id,a.employee_id,erp_commission_private.default_employee(d.cafe_id,d.id,d.created_by)) employee_id$p$);
SELECT pg_temp.patch('erp_commission_private.validate_rule(uuid,jsonb)'::regprocedure,
  $p$id::text=target AND deleted_at IS NULL)$p$,
  $p$id::text=target AND deleted_at IS NULL) AND NOT EXISTS(SELECT 1 FROM public.bf_items b JOIN public.erp_inventory_items m ON m.cafe_id=b.cafe_id AND m.item_id=b.id WHERE p_cafe=aldeem_people_private.cafe() AND b.cafe_id=p_cafe AND b.id::text=target AND m.kind='product')$p$);
SELECT pg_temp.patch('erp_commission_private.validate_rule(uuid,jsonb)'::regprocedure,
  $p$cafe_id=p_cafe AND name=target)$p$,
  $p$cafe_id=p_cafe AND name=target) AND NOT EXISTS(SELECT 1 FROM public.erp_inventory_catalogs WHERE p_cafe=aldeem_people_private.cafe() AND cafe_id=p_cafe AND kind='category' AND name=target)$p$);
SELECT pg_temp.patch('erp_access_private.snapshot_erp_commissions_read(uuid,uuid,integer,text,text)'::regprocedure,
  $p$WHERE p.cafe_id=p_cafe_id AND p.deleted_at IS NULL),'[]'),$p$,
  $p$WHERE p.cafe_id=p_cafe_id AND p.deleted_at IS NULL),'[]')||CASE WHEN p_cafe_id=aldeem_people_private.cafe() THEN coalesce((SELECT jsonb_agg(jsonb_build_object('id',b.id,'name',b.name,'category',coalesce(ic.name,'')) ORDER BY b.name) FROM public.bf_items b JOIN public.erp_inventory_items m ON m.cafe_id=b.cafe_id AND m.item_id=b.id LEFT JOIN public.erp_inventory_catalogs ic ON ic.cafe_id=m.cafe_id AND ic.id=m.category_id AND ic.kind='category' WHERE b.cafe_id=p_cafe_id AND m.kind='product'),'[]'::jsonb) ELSE '[]'::jsonb END,$p$);

-- 4b. Aldeem's commissions keyed on the employee record (1b): the period calculation, the employees a rule or a period may name,
--     a sale assignment, the reopen overlap check, the page's employee list and rows, and the payslip that takes the approved
--     commissions. Every other brand runs the same statements on employee_id as before
SELECT pg_temp.patch('erp_commission_private.fill_period(uuid,uuid)'::regprocedure,
  $p$ SELECT * INTO STRICT period FROM public.erp_commission_periods WHERE cafe_id=p_cafe AND id=p_id FOR UPDATE;$p$,
  $p$ IF p_cafe=aldeem_people_private.cafe() THEN PERFORM erp_commission_private.fill_period_hr(p_cafe,p_id);RETURN;END IF;SELECT * INTO STRICT period FROM public.erp_commission_periods WHERE cafe_id=p_cafe AND id=p_id FOR UPDATE;$p$);
SELECT pg_temp.patch('erp_commission_private.validate_rule(uuid,jsonb)'::regprocedure,
  $p$(key='staffIds' AND NOT erp_org_private.staff(p_cafe,value::uuid))$p$,
  $p$(key='staffIds' AND NOT erp_commission_private.staff_member(p_cafe,value::uuid))$p$);
SELECT pg_temp.patch('public.erp_commissions_write(uuid,text,jsonb,uuid)'::regprocedure,
  $p$IF NOT erp_org_private.staff(p_cafe_id,v_target::uuid) THEN$p$,
  $p$IF NOT erp_commission_private.staff_member(p_cafe_id,v_target::uuid) THEN$p$);
SELECT pg_temp.patch('public.erp_commissions_write(uuid,text,jsonb,uuid)'::regprocedure,
  $p$IF NOT erp_org_private.staff(p_cafe_id,v_employee) OR$p$,
  $p$IF NOT erp_commission_private.staff_member(p_cafe_id,v_employee) OR$p$);
SELECT pg_temp.patch('public.erp_commissions_write(uuid,text,jsonb,uuid)'::regprocedure,
  $p$INSERT INTO public.erp_commission_sales(cafe_id,document_id,employee_id,branch_id) VALUES(p_cafe_id,v_id,v_employee,v_branch) ON CONFLICT(cafe_id,document_id) DO UPDATE SET employee_id=excluded.employee_id,branch_id=excluded.branch_id,revision=erp_commission_sales.revision+1;$p$,
  $p$INSERT INTO public.erp_commission_sales(cafe_id,document_id,employee_id,hr_employee_id,branch_id) VALUES(p_cafe_id,v_id,CASE WHEN p_cafe_id=aldeem_people_private.cafe() THEN NULL ELSE v_employee END,CASE WHEN p_cafe_id=aldeem_people_private.cafe() THEN v_employee END,v_branch) ON CONFLICT(cafe_id,document_id) DO UPDATE SET employee_id=excluded.employee_id,hr_employee_id=excluded.hr_employee_id,branch_id=excluded.branch_id,revision=erp_commission_sales.revision+1;$p$);
SELECT pg_temp.patch('public.erp_commissions_write(uuid,text,jsonb,uuid)'::regprocedure,
  $p$other.rule_id=x.rule_id AND other.employee_id=x.employee_id$p$,
  $p$other.rule_id=x.rule_id AND other.employee_id IS NOT DISTINCT FROM x.employee_id AND other.hr_employee_id IS NOT DISTINCT FROM x.hr_employee_id$p$);
SELECT pg_temp.patch('erp_access_private.snapshot_erp_commissions_read(uuid,uuid,integer,text,text)'::regprocedure,
  $p$'employeeId',x.employee_id,$p$,
  $p$'employeeId',coalesce(x.employee_id,(SELECT h.hr_employee_id FROM public.erp_commission_rows h WHERE h.id=x.id)),$p$);
SELECT pg_temp.patch('erp_access_private.snapshot_erp_commissions_read(uuid,uuid,integer,text,text)'::regprocedure,
  $p$'staff',coalesce((SELECT jsonb_agg(x ORDER BY name) FROM (SELECT user_id id,name,role FROM erp_branch_private.bf_staff WHERE cafe_id=p_cafe_id AND active UNION SELECT owner_user_id,name,'owner' FROM public.cafes WHERE id=p_cafe_id) x),'[]'),$p$,
  $p$'staff',CASE WHEN p_cafe_id=aldeem_people_private.cafe() THEN coalesce((SELECT jsonb_agg(x ORDER BY name) FROM (SELECT e.id,concat_ws(' ',e.first_name,nullif(e.last_name,'')) AS name,coalesce(s.role,'') AS role FROM public.erp_hr_employees e LEFT JOIN public.bf_staff s ON s.cafe_id=e.cafe_id AND s.user_id=e.user_id AND s.active WHERE e.cafe_id=p_cafe_id AND e.active) x),'[]') ELSE coalesce((SELECT jsonb_agg(x ORDER BY name) FROM (SELECT user_id id,name,role FROM erp_branch_private.bf_staff WHERE cafe_id=p_cafe_id AND active UNION SELECT owner_user_id,name,'owner' FROM public.cafes WHERE id=p_cafe_id) x),'[]') END,$p$);
SELECT pg_temp.patch('erp_payroll_private.approve(uuid,uuid)'::regprocedure,
  $p$JOIN public.erp_hr_employees e ON e.user_id=cr.employee_id AND e.cafe_id=cr.cafe_id$p$,
  $p$JOIN public.erp_hr_employees e ON (e.user_id=cr.employee_id OR e.id=cr.hr_employee_id) AND e.cafe_id=cr.cafe_id$p$);

-- 5. Commissions page ticks in place of the commissions roles for an Aldeem employee
SELECT pg_temp.patch('erp_access_private.snapshot_erp_commissions_read(uuid,uuid,integer,text,text)'::regprocedure,
  $p$BEGIN PERFORM erp_access_private.assert_allowed(p_cafe_id,'commissions','read');$p$,
  $p$BEGIN IF aldeem_people_private.settings_refused(p_cafe_id,'config-commissions') THEN RAISE EXCEPTION 'هذه الصفحة أو هذا الزر ليس ضمن صلاحياتك' USING ERRCODE='42501';END IF;IF NOT aldeem_people_private.settings_staff(p_cafe_id,ARRAY['config-commissions'],'view') THEN PERFORM erp_access_private.assert_allowed(p_cafe_id,'commissions','read');END IF;$p$);
SELECT pg_temp.patch('erp_access_private.snapshot_erp_commissions_read(uuid,uuid,integer,text,text)'::regprocedure,
  $p$r:=erp_commission_private.authorize(p_cafe_id);$p$,
  $p$r:=CASE WHEN aldeem_people_private.settings_staff(p_cafe_id,ARRAY['config-commissions'],'view') THEN 'staff' ELSE erp_commission_private.authorize(p_cafe_id) END;$p$);
SELECT pg_temp.patch('erp_access_private.snapshot_erp_commissions_read(uuid,uuid,integer,text,text)'::regprocedure,
  $p$'canWrite',r<>'auditor','canApprove',r IN('owner','accountant'),'canConfigure',r IN('owner','manager'));$p$,
  $p$'canWrite',CASE WHEN r='staff' THEN aldeem_people_private.section_allowed(p_cafe_id,ARRAY['config-commissions'],ARRAY['create','update','delete']) ELSE r<>'auditor' END,
 'canApprove',CASE WHEN r='staff' THEN aldeem_people_private.section_allowed(p_cafe_id,ARRAY['config-commissions'],ARRAY['approve']) ELSE r IN('owner','accountant') END,
 'canConfigure',CASE WHEN r='staff' THEN aldeem_people_private.section_allowed(p_cafe_id,ARRAY['config-commissions'],ARRAY['create','update','delete']) ELSE r IN('owner','manager') END);$p$);
SELECT pg_temp.patch('public.erp_commissions_sales(uuid,date,date,text,integer)'::regprocedure,
  $p$BEGIN PERFORM erp_access_private.assert_allowed(p_cafe_id,'commissions','read');$p$,
  $p$BEGIN IF aldeem_people_private.settings_refused(p_cafe_id,'config-commissions') THEN RAISE EXCEPTION 'هذه الصفحة أو هذا الزر ليس ضمن صلاحياتك' USING ERRCODE='42501';END IF;IF NOT aldeem_people_private.settings_staff(p_cafe_id,ARRAY['config-commissions'],'view') THEN PERFORM erp_access_private.assert_allowed(p_cafe_id,'commissions','read');END IF;$p$);
SELECT pg_temp.patch('public.erp_commissions_sales(uuid,date,date,text,integer)'::regprocedure,
  $p$PERFORM erp_commission_private.authorize(p_cafe_id);$p$,
  $p$IF NOT aldeem_people_private.settings_staff(p_cafe_id,ARRAY['config-commissions'],'view') THEN PERFORM erp_commission_private.authorize(p_cafe_id);END IF;$p$);
SELECT pg_temp.patch('public.erp_commissions_write(uuid,text,jsonb,uuid)'::regprocedure,
  $p$PERFORM erp_access_private.assert_allowed(p_cafe_id,'commissions',erp_access_private.action(p_action,p_data));$p$,
  $p$IF NOT aldeem_people_private.commission_tick(p_cafe_id,p_action,p_data) THEN PERFORM erp_access_private.assert_allowed(p_cafe_id,'commissions',erp_access_private.action(p_action,p_data));END IF;$p$);
SELECT pg_temp.patch('public.erp_commissions_write(uuid,text,jsonb,uuid)'::regprocedure,
  $p$r:=erp_commission_private.authorize(p_cafe_id,true,p_action IN('approve','reject','reopen','payout'));$p$,
  $p$r:=CASE WHEN aldeem_people_private.commission_tick(p_cafe_id,p_action,p_data) THEN CASE WHEN p_action IN('approve','reject','reopen','payout') THEN 'accountant' ELSE 'manager' END ELSE erp_commission_private.authorize(p_cafe_id,true,p_action IN('approve','reject','reopen','payout')) END;$p$);

-- 6. Payroll templates: the page's ticks in place of the templates roles for a payroll print or email template, a payroll email
--    rule and a payroll message
SELECT pg_temp.patch('erp_access_private.snapshot_erp_templates(uuid,text,jsonb,uuid)'::regprocedure,
  $p$BEGIN PERFORM erp_access_private.assert_allowed(p_cafe_id,'templates',erp_access_private.action(p_action,p_input));$p$,
  $p$BEGIN IF NOT aldeem_people_private.payroll_template_access(p_cafe_id,p_action,p_input) THEN PERFORM erp_access_private.assert_allowed(p_cafe_id,'templates',erp_access_private.action(p_action,p_input));END IF;$p$);
SELECT pg_temp.patch('erp_access_private.snapshot_erp_templates(uuid,text,jsonb,uuid)'::regprocedure,
  $p$role_name:=brand_finance_private.role_for(p_cafe_id);IF auth.uid() IS NULL$p$,
  $p$role_name:=CASE WHEN aldeem_people_private.payroll_template_access(p_cafe_id,p_action,p_input) THEN CASE WHEN p_action IN('read','templates') THEN 'auditor' ELSE 'accountant' END ELSE brand_finance_private.role_for(p_cafe_id) END;IF auth.uid() IS NULL$p$);

-- The «قوالب الرواتب» page of an Aldeem employee reads the payroll templates, payroll rules and payroll messages only
SELECT pg_temp.patch('erp_access_private.snapshot_erp_templates(uuid,text,jsonb,uuid)'::regprocedure,
  $p$IF p_action='read' THEN RETURN jsonb_build_object($p$,
  $p$IF p_action='read' AND aldeem_people_private.payroll_template_access(p_cafe_id,'read',p_input) THEN RETURN aldeem_people_private.payroll_templates_read(p_cafe_id);END IF;IF p_action='read' THEN RETURN jsonb_build_object($p$);

-- 7. A commission period whose rows a payslip already claimed is not paid out again (every brand: the payout checked only the
--    period status, which stays «approved» after payroll takes its commissions, so the same commission could be paid twice)
SELECT pg_temp.patch('public.erp_commissions_write(uuid,text,jsonb,uuid)'::regprocedure,
  $p$IF period.status<>'approved' OR period.total<=0 THEN RAISE EXCEPTION 'اعتمد فترة بعمولة موجبة قبل الصرف' USING ERRCODE='22023';END IF;$p$,
  $p$IF period.status<>'approved' OR period.total<=0 THEN RAISE EXCEPTION 'اعتمد فترة بعمولة موجبة قبل الصرف' USING ERRCODE='22023';END IF;
   IF EXISTS(SELECT 1 FROM public.erp_payroll_commission_claims k JOIN public.erp_commission_rows x ON x.cafe_id=k.cafe_id AND x.id=k.commission_row_id WHERE x.cafe_id=p_cafe_id AND x.period_id=v_id) THEN RAISE EXCEPTION 'عمولات هذه الفترة أدرجت في قسائم الرواتب ولا تصرف مرة أخرى' USING ERRCODE='22023';END IF;$p$);

-- 8. The page flags an Aldeem employee sees on these pages follow his ticks there: the snapshot mask sets them from the
--    employee's ERP role, which these pages do not use
SELECT pg_temp.patch('public.erp_commissions_read(uuid,uuid,integer,text,text)'::regprocedure,
  $p$RETURN erp_access_private.mask_snapshot(p_cafe_id,'commissions',result);$p$,
  $p$result:=erp_access_private.mask_snapshot(p_cafe_id,'commissions',result);IF aldeem_people_private.settings_staff(p_cafe_id,ARRAY['config-commissions'],'view') THEN result:=result||jsonb_build_object('canWrite',aldeem_people_private.section_allowed(p_cafe_id,ARRAY['config-commissions'],ARRAY['create','update','delete']),'canCreate',aldeem_people_private.section_allowed(p_cafe_id,ARRAY['config-commissions'],ARRAY['create']),'canUpdate',aldeem_people_private.section_allowed(p_cafe_id,ARRAY['config-commissions'],ARRAY['update']),'canDelete',aldeem_people_private.section_allowed(p_cafe_id,ARRAY['config-commissions'],ARRAY['delete']),'canApprove',aldeem_people_private.section_allowed(p_cafe_id,ARRAY['config-commissions'],ARRAY['approve']),'canConfigure',aldeem_people_private.section_allowed(p_cafe_id,ARRAY['config-commissions'],ARRAY['create','update','delete']));END IF;RETURN result;$p$);
SELECT pg_temp.patch('erp_branch_private.erp_tasks_read_before_scope(uuid,jsonb)'::regprocedure,
  $p$RETURN erp_access_private.mask_snapshot(p_cafe_id,'tasks',result);$p$,
  $p$result:=erp_access_private.mask_snapshot(p_cafe_id,'tasks',result);IF aldeem_people_private.settings_staff(p_cafe_id,ARRAY['config-employee-tasks'],'view') THEN result:=result||jsonb_build_object('canConfigure',aldeem_people_private.section_allowed(p_cafe_id,ARRAY['config-employee-tasks'],ARRAY['create','update','delete']));END IF;RETURN result;$p$);
SELECT pg_temp.patch('public.erp_templates(uuid,text,jsonb,uuid)'::regprocedure,
  $p$RETURN erp_access_private.mask_snapshot(p_cafe_id,'templates',result);$p$,
  $p$result:=erp_access_private.mask_snapshot(p_cafe_id,'templates',result);IF aldeem_people_private.payroll_template_access(p_cafe_id,'read','{}'::jsonb) THEN result:=result||jsonb_build_object('canWrite',aldeem_people_private.section_allowed(p_cafe_id,ARRAY['config-payroll-templates'],ARRAY['create','update','delete']),'canCreate',aldeem_people_private.section_allowed(p_cafe_id,ARRAY['config-payroll-templates'],ARRAY['create']),'canUpdate',aldeem_people_private.section_allowed(p_cafe_id,ARRAY['config-payroll-templates'],ARRAY['update']),'canDelete',aldeem_people_private.section_allowed(p_cafe_id,ARRAY['config-payroll-templates'],ARRAY['delete']));END IF;RETURN result;$p$);

COMMIT;
