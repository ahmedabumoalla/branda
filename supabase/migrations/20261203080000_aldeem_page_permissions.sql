-- Aldeem permissions per page and per button (2026-12-03). Generated from lib/aldeem/page-permissions.ts.
--
-- The gap this closes: erp_access_private.allowed_before_system_settings opens every ERP domain to a team member
-- who has no ERP role assignment. Every Aldeem employee with a sign-in now always has exactly one assignment: a
-- personal role written from the actions ticked for them, per page (view, add, edit, delete, import, approve...),
-- capped by the role of their job level when the level has one. Their Branda Finance action keys come from the same
-- ticks, with the direct manager as approver on every key that changes data. Nothing outside the ticks is granted.
BEGIN;

CREATE FUNCTION aldeem_people_private.page_matrix() RETURNS TABLE(section text, action text, kind text, a text, b text) LANGUAGE sql IMMUTABLE SET search_path TO ''
AS $$ VALUES
('overview','view','key','reports.read',NULL),
('overview','view','erp','reports','read'),
('sales-invoices','view','key','sales.read',NULL),
('sales-invoices','create','key','sales.create',NULL),
('sales-invoices','update','key','sales.update',NULL),
('sales-invoices','pay','key','sales.pay',NULL),
('sales-invoices','delete','key','sales.delete',NULL),
('sales-quotes','view','key','sales.read',NULL),
('sales-quotes','create','key','sales.create',NULL),
('sales-quotes','update','key','sales.update',NULL),
('sales-returns','view','key','sales.read',NULL),
('sales-returns','return','key','sales.return',NULL),
('purchase-invoices','view','key','purchases.read',NULL),
('purchase-invoices','view','key','suppliers.read',NULL),
('purchase-invoices','view','erp','purchases','read'),
('purchase-invoices','create','key','purchases.create',NULL),
('purchase-invoices','create','erp','purchases','create'),
('purchase-invoices','update','key','purchases.update',NULL),
('purchase-invoices','update','erp','purchases','update'),
('purchase-invoices','delete','key','purchases.delete',NULL),
('purchase-invoices','delete','erp','purchases','delete'),
('purchase-invoices','approve','key','purchases.approve',NULL),
('purchase-invoices','approve','erp','purchases','approve'),
('purchase-requests','view','key','purchases.read',NULL),
('purchase-requests','view','key','suppliers.read',NULL),
('purchase-requests','view','erp','purchases','read'),
('purchase-requests','create','key','purchases.create',NULL),
('purchase-requests','create','erp','purchases','create'),
('purchase-requests','update','key','purchases.update',NULL),
('purchase-requests','update','erp','purchases','update'),
('purchase-requests','delete','key','purchases.delete',NULL),
('purchase-requests','delete','erp','purchases','delete'),
('purchase-requests','approve','key','purchases.approve',NULL),
('purchase-requests','approve','erp','purchases','approve'),
('purchase-orders','view','key','purchases.read',NULL),
('purchase-orders','view','key','suppliers.read',NULL),
('purchase-orders','view','erp','purchases','read'),
('purchase-orders','create','key','purchases.create',NULL),
('purchase-orders','create','erp','purchases','create'),
('purchase-orders','update','key','purchases.update',NULL),
('purchase-orders','update','erp','purchases','update'),
('purchase-orders','delete','key','purchases.delete',NULL),
('purchase-orders','delete','erp','purchases','delete'),
('purchase-orders','approve','key','purchases.approve',NULL),
('purchase-orders','approve','erp','purchases','approve'),
('purchase-returns','view','key','purchases.read',NULL),
('purchase-returns','view','erp','purchases','read'),
('purchase-returns','return','key','purchases.return',NULL),
('pos-main-settings','view','key','pos.read',NULL),
('branch-pos-management','view','key','pos.read',NULL),
('branch-pos-management','view','key','shifts.read',NULL),
('branch-pos-management','create','key','pos.create',NULL),
('branch-pos-management','create','key','shifts.create',NULL),
('branch-pos-management','update','key','shifts.update',NULL),
('branch-pos-management','approve','key','shifts.approve',NULL),
('pos-active-shifts','view','key','pos.read',NULL),
('pos-active-shifts','view','key','shifts.read',NULL),
('pos-active-shifts','create','key','pos.create',NULL),
('pos-active-shifts','create','key','shifts.create',NULL),
('pos-active-shifts','update','key','shifts.update',NULL),
('pos-active-shifts','approve','key','shifts.approve',NULL),
('pos-price-management','view','key','pos.read',NULL),
('inventory-products','view','key','inventory.read',NULL),
('inventory-products','view','erp','inventory','read'),
('inventory-products','create','key','inventory.create',NULL),
('inventory-products','create','erp','inventory','create'),
('inventory-products','update','key','inventory.update',NULL),
('inventory-products','update','erp','inventory','update'),
('inventory-products','delete','key','inventory.delete',NULL),
('inventory-products','delete','erp','inventory','delete'),
('inventory-products','import','key','inventory.create',NULL),
('inventory-products','import','erp','inventory','create'),
('inventory-warehouses','view','key','inventory.read',NULL),
('inventory-warehouses','view','erp','inventory','read'),
('inventory-disposal-orders','view','key','inventory.read',NULL),
('inventory-disposal-orders','view','erp','inventory','read'),
('inventory-disposal-orders','create','key','inventory.create',NULL),
('inventory-disposal-orders','create','erp','inventory','create'),
('inventory-disposal-orders','approve','key','inventory.approve',NULL),
('inventory-disposal-orders','approve','erp','inventory','approve'),
('producer-sales','view','key','sales.read',NULL),
('producer-returns','view','key','sales.read',NULL),
('producer-settlements','view','key','sales.read',NULL),
('producer-accounts','view','key','sales.read',NULL),
('franchise-partners','view','key','sales.read',NULL),
('franchise-products','view','key','sales.read',NULL),
('franchise-agreements','view','key','sales.read',NULL),
('franchise-settlements','view','key','sales.read',NULL),
('workshop-product-order','view','key','inventory.read',NULL),
('workshop-product-order','view','erp','manufacturing','read'),
('workshop-product-order','create','erp','manufacturing','create'),
('workshop-product-order','update','erp','manufacturing','update'),
('workshop-branch-requests','view','key','inventory.read',NULL),
('workshop-branch-requests','view','erp','manufacturing','read'),
('workshop-branch-requests','create','erp','manufacturing','create'),
('workshop-branch-requests','update','erp','manufacturing','update'),
('workshop-deliveries','view','key','inventory.read',NULL),
('workshop-deliveries','view','erp','manufacturing','read'),
('workshop-deliveries','create','erp','manufacturing','create'),
('workshop-deliveries','update','erp','manufacturing','update'),
('customer-management','view','key','loyalty.read',NULL),
('customer-management','view','erp','customers','read'),
('customer-management','create','erp','customers','create'),
('customer-management','update','erp','customers','update'),
('customer-balances','view','key','loyalty.read',NULL),
('customer-balances','view','erp','customers','read'),
('customer-points','view','key','loyalty.read',NULL),
('customer-points','create','key','loyalty.stamp',NULL),
('customer-points','create','key','loyalty.redeem',NULL),
('manufacturing-monitor','view','key','inventory.read',NULL),
('manufacturing-monitor','view','erp','manufacturing','read'),
('manufacturing-monitor','create','erp','manufacturing','create'),
('manufacturing-monitor','update','erp','manufacturing','update'),
('manufacturing-operations','view','key','inventory.read',NULL),
('manufacturing-operations','view','erp','manufacturing','read'),
('manufacturing-operations','create','erp','manufacturing','create'),
('manufacturing-operations','update','erp','manufacturing','update'),
('manufacturing-quality','view','key','inventory.read',NULL),
('manufacturing-quality','view','erp','manufacturing','read'),
('manufacturing-quality','create','erp','manufacturing','create'),
('manufacturing-quality','update','erp','manufacturing','update'),
('manufacturing-quality-reports','view','key','inventory.read',NULL),
('manufacturing-quality-reports','view','erp','manufacturing','read'),
('manufacturing-batches','view','key','inventory.read',NULL),
('manufacturing-batches','view','erp','manufacturing','read'),
('finance-warehouse-report','view','key','inventory.read',NULL),
('finance-warehouse-report','view','key','reports.read',NULL),
('finance-warehouse-report','view','erp','inventory','read'),
('finance-warehouse-report','view','erp','reports','read'),
('finance-treasuries','view','key','finance.read',NULL),
('finance-treasuries','view','erp','finance','read'),
('finance-treasuries','create','key','finance.create',NULL),
('finance-treasuries','create','erp','finance','create'),
('finance-treasuries','approve','key','finance.approve',NULL),
('finance-treasuries','approve','erp','finance','approve'),
('finance-journal','view','key','accounting.read',NULL),
('finance-journal','view','erp','accounting','read'),
('finance-journal','create','key','accounting.create',NULL),
('finance-journal','create','erp','accounting','create'),
('finance-journal','update','key','accounting.update',NULL),
('finance-journal','update','erp','accounting','update'),
('finance-journal','delete','key','accounting.delete',NULL),
('finance-journal','delete','erp','accounting','delete'),
('finance-journal','approve','key','accounting.approve',NULL),
('finance-journal','approve','erp','accounting','approve'),
('finance-reports','view','key','accounting.read',NULL),
('finance-reports','view','key','reports.read',NULL),
('finance-reports','view','erp','accounting','read'),
('finance-reports','view','erp','reports','read'),
('finance-disbursements','view','key','finance.read',NULL),
('finance-disbursements','view','erp','finance','read'),
('finance-disbursements','create','key','finance.create',NULL),
('finance-disbursements','create','erp','finance','create'),
('finance-disbursements','update','key','finance.update',NULL),
('finance-disbursements','update','erp','finance','update'),
('finance-disbursements','delete','key','finance.delete',NULL),
('finance-disbursements','delete','erp','finance','delete'),
('finance-disbursements','approve','key','finance.approve',NULL),
('finance-disbursements','approve','erp','finance','approve'),
('finance-receipts','view','key','finance.read',NULL),
('finance-receipts','view','erp','finance','read'),
('finance-receipts','create','key','finance.create',NULL),
('finance-receipts','create','erp','finance','create'),
('finance-receipts','update','key','finance.update',NULL),
('finance-receipts','update','erp','finance','update'),
('finance-receipts','delete','key','finance.delete',NULL),
('finance-receipts','delete','erp','finance','delete'),
('finance-receipts','approve','key','finance.approve',NULL),
('finance-receipts','approve','erp','finance','approve'),
('finance-chart-of-accounts','view','key','accounting.read',NULL),
('finance-chart-of-accounts','view','erp','accounting','read'),
('finance-chart-of-accounts','create','key','accounting.create',NULL),
('finance-chart-of-accounts','create','erp','accounting','create'),
('finance-chart-of-accounts','update','key','accounting.update',NULL),
('finance-chart-of-accounts','update','erp','accounting','update'),
('finance-chart-of-accounts','delete','key','accounting.delete',NULL),
('finance-chart-of-accounts','delete','erp','accounting','delete'),
('finance-cost-centers','view','key','accounting.read',NULL),
('finance-cost-centers','view','erp','accounting','read'),
('finance-cost-centers','create','key','accounting.create',NULL),
('finance-cost-centers','create','erp','accounting','create'),
('finance-cost-centers','update','key','accounting.update',NULL),
('finance-cost-centers','update','erp','accounting','update'),
('finance-cost-centers','delete','key','accounting.delete',NULL),
('finance-cost-centers','delete','erp','accounting','delete'),
('employee-management','view','erp','hr','read'),
('employee-management','create','erp','hr','create'),
('employee-management','update','erp','hr','update'),
('employee-management','update','erp','hr','files'),
('employee-management','delete','erp','hr','delete'),
('employee-departments','view','erp','organization','read'),
('employee-departments','create','erp','organization','create'),
('employee-departments','update','erp','organization','update'),
('employee-departments','delete','erp','organization','delete'),
('employee-designations','view','erp','organization','read'),
('employee-designations','create','erp','organization','create'),
('employee-designations','update','erp','organization','update'),
('employee-designations','delete','erp','organization','delete'),
('employee-types','view','erp','organization','read'),
('employee-types','create','erp','organization','create'),
('employee-types','update','erp','organization','update'),
('employee-types','delete','erp','organization','delete'),
('employee-organization','view','erp','organization','read'),
('employee-schedules','view','erp','attendance','read'),
('employee-schedules','create','erp','attendance','create'),
('employee-schedules','update','erp','attendance','update'),
('employee-schedules','approve','erp','attendance','approve'),
('employee-payroll','view','erp','payroll','read'),
('employee-payroll','create','erp','payroll','create'),
('employee-payroll','update','erp','payroll','update'),
('employee-payroll','approve','erp','payroll','approve'),
('branch-management','view','erp','branches','read'),
('branch-management','create','erp','branches','create'),
('branch-management','update','erp','branches','update'),
('branch-management','delete','erp','branches','delete')
$$;

-- Pages that stay with the owner, whatever is ticked
CREATE FUNCTION aldeem_people_private.owner_only(p_section text) RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path TO ''
AS $$ SELECT p_section = ANY (ARRAY['system-sections','employee-warehouse-access','employee-roles','account-settings','account-information']) $$;

-- The employee's ticks as (section, action) rows: a page counts only with its view ticked. Records saved before
-- per-button ticks existed read their pages as view only
CREATE FUNCTION aldeem_people_private.employee_actions(p_employee uuid) RETURNS TABLE(section text, action text) LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO ''
AS $$
  WITH e AS (SELECT payload FROM public.erp_hr_employees WHERE cafe_id = aldeem_people_private.cafe() AND id = p_employee),
  ticks AS (
    SELECT k AS section, v AS action FROM e, jsonb_each(CASE WHEN jsonb_typeof(e.payload->'pageActions') = 'object' THEN e.payload->'pageActions' ELSE '{}'::jsonb END) x(k, list),
      jsonb_array_elements_text(CASE WHEN jsonb_typeof(list) = 'array' THEN list ELSE '[]'::jsonb END) v
    UNION ALL
    SELECT s, 'view' FROM e, jsonb_array_elements_text(CASE WHEN jsonb_typeof(e.payload->'sidebarSections') = 'array' THEN e.payload->'sidebarSections' ELSE '[]'::jsonb END) s
    WHERE jsonb_typeof(e.payload->'pageActions') IS DISTINCT FROM 'object')
  SELECT DISTINCT t.section, t.action FROM ticks t
  WHERE NOT aldeem_people_private.owner_only(t.section)
    AND EXISTS (SELECT 1 FROM ticks v WHERE v.section = t.section AND v.action = 'view')
    AND EXISTS (SELECT 1 FROM aldeem_people_private.page_matrix() m WHERE m.section = t.section AND m.action = t.action);
$$;

-- Branda Finance action keys: every catalog key written, granted only through a tick
CREATE OR REPLACE FUNCTION aldeem_people_private.employee_permissions(p_employee uuid) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO ''
AS $$
DECLARE granted text[]; approver uuid;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.erp_hr_employees WHERE cafe_id = aldeem_people_private.cafe() AND id = p_employee) THEN RETURN NULL; END IF;
  SELECT coalesce(array_agg(DISTINCT m.a), '{}') INTO granted FROM aldeem_people_private.employee_actions(p_employee) t
    JOIN aldeem_people_private.page_matrix() m ON m.section = t.section AND m.action = t.action AND m.kind = 'key';
  approver := aldeem_people_private.approver_for(p_employee);
  RETURN (SELECT jsonb_object_agg(k, CASE WHEN k = ANY (granted) THEN
      CASE WHEN approver IS NOT NULL AND k NOT LIKE '%.read' THEN jsonb_build_object('enabled', true, 'approverId', approver::text) ELSE jsonb_build_object('enabled', true) END
    ELSE jsonb_build_object('enabled', false) END) FROM unnest(employee_access_private.catalog()) k);
END $$;

CREATE TABLE aldeem_people_private.personal_roles (
  employee_id uuid PRIMARY KEY,
  cafe_id uuid NOT NULL REFERENCES public.cafes(id) ON DELETE CASCADE,
  role_id uuid NOT NULL,
  FOREIGN KEY (cafe_id, employee_id) REFERENCES public.erp_hr_employees(cafe_id, id) ON DELETE CASCADE,
  FOREIGN KEY (cafe_id, role_id) REFERENCES public.erp_roles(cafe_id, id) ON DELETE CASCADE
);
ALTER TABLE aldeem_people_private.personal_roles ENABLE ROW LEVEL SECURITY;

-- The ERP permissions of the ticks, capped by the level's role when the level carries one
CREATE FUNCTION aldeem_people_private.role_permissions(p_employee uuid) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO ''
AS $$
DECLARE cap jsonb; e public.erp_hr_employees%ROWTYPE;
BEGIN
  SELECT * INTO e FROM public.erp_hr_employees WHERE cafe_id = aldeem_people_private.cafe() AND id = p_employee;
  SELECT r.permissions INTO cap FROM aldeem_people_private.level_roles l JOIN public.erp_roles r ON r.cafe_id = l.cafe_id AND r.id = l.role_id AND r.active WHERE l.level_id = e.level_id;
  RETURN (SELECT jsonb_object_agg(d, (SELECT jsonb_object_agg(op,
      EXISTS (SELECT 1 FROM aldeem_people_private.employee_actions(p_employee) t JOIN aldeem_people_private.page_matrix() m
        ON m.section = t.section AND m.action = t.action AND m.kind = 'erp' AND m.a = d AND m.b = op)
      AND (cap IS NULL OR (coalesce((cap #>> ARRAY[d, 'read'])::boolean, false) AND coalesce((cap #>> ARRAY[d, op])::boolean, false))))
    FROM unnest(ARRAY['read','create','update','delete','approve','settings','files']) op))
  FROM unnest(erp_access_private.domains()) d);
END $$;

-- One personal role and one assignment for every employee who signs in
CREATE FUNCTION aldeem_people_private.sync_role(p_employee uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $$
DECLARE c uuid := aldeem_people_private.cafe(); e public.erp_hr_employees%ROWTYPE; rid uuid; perms jsonb;
BEGIN
  SELECT * INTO e FROM public.erp_hr_employees WHERE cafe_id = c AND id = p_employee;
  IF NOT FOUND THEN RETURN; END IF;
  perms := aldeem_people_private.role_permissions(p_employee);
  SELECT role_id INTO rid FROM aldeem_people_private.personal_roles WHERE employee_id = p_employee;
  IF rid IS NULL THEN
    rid := gen_random_uuid();
    INSERT INTO public.erp_roles (cafe_id, id, name, description, kind, active, permissions, blocked)
    VALUES (c, rid, left('صلاحيات خاصة · ' || btrim(concat_ws(' ', e.first_name, e.last_name)), 120), 'تُكتب تلقائيًا من صلاحيات الموظف في ملفه ولا تُعدل يدويًا', 'employee', true, perms, '[]'::jsonb);
    INSERT INTO aldeem_people_private.personal_roles (employee_id, cafe_id, role_id) VALUES (p_employee, c, rid);
  ELSE
    UPDATE public.erp_roles SET permissions = perms, active = true, blocked = '[]'::jsonb, revision = revision + 1, updated_at = now()
    WHERE cafe_id = c AND id = rid AND permissions IS DISTINCT FROM perms;
  END IF;
  INSERT INTO public.erp_role_assignments (cafe_id, id, role_id, employee_id, revision) VALUES (c, gen_random_uuid(), rid, p_employee, 1)
  ON CONFLICT (cafe_id, employee_id) DO UPDATE SET role_id = excluded.role_id, revision = public.erp_role_assignments.revision + 1
  WHERE public.erp_role_assignments.role_id IS DISTINCT FROM excluded.role_id;
END $$;

-- The level now caps the personal role instead of assigning its own
CREATE OR REPLACE FUNCTION aldeem_people_private.sync_level_role(p_employee uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $$ BEGIN PERFORM aldeem_people_private.sync_role(p_employee); END $$;

CREATE OR REPLACE FUNCTION aldeem_people_private.employee_changed() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $$
DECLARE report uuid;
BEGIN
  IF NEW.cafe_id <> aldeem_people_private.cafe() THEN RETURN NEW; END IF;
  IF pg_trigger_depth() > 2 THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' OR NEW.level_id IS DISTINCT FROM OLD.level_id OR NEW.user_id IS DISTINCT FROM OLD.user_id
     OR NEW.payload->'pageActions' IS DISTINCT FROM OLD.payload->'pageActions' OR NEW.payload->'sidebarSections' IS DISTINCT FROM OLD.payload->'sidebarSections'
     OR NEW.active IS DISTINCT FROM OLD.active THEN
    PERFORM aldeem_people_private.sync_role(NEW.id);
  END IF;
  IF TG_OP = 'INSERT' OR NEW.manager_id IS DISTINCT FROM OLD.manager_id OR NEW.user_id IS DISTINCT FROM OLD.user_id
     OR NEW.payload->'pageActions' IS DISTINCT FROM OLD.payload->'pageActions' OR NEW.payload->'sidebarSections' IS DISTINCT FROM OLD.payload->'sidebarSections'
     OR NEW.active IS DISTINCT FROM OLD.active THEN
    PERFORM aldeem_people_private.sync_staff(NEW.id);
  END IF;
  IF TG_OP = 'UPDATE' AND (NEW.user_id IS DISTINCT FROM OLD.user_id OR NEW.active IS DISTINCT FROM OLD.active) THEN
    FOR report IN SELECT id FROM public.erp_hr_employees WHERE cafe_id = NEW.cafe_id AND manager_id = NEW.id LOOP
      PERFORM aldeem_people_private.sync_staff(report);
    END LOOP;
  END IF;
  RETURN NEW;
END $$;

-- Changing a level's role re-caps every employee on that level
CREATE OR REPLACE FUNCTION public.aldeem_level_role_set(p_level uuid, p_role uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $$
DECLARE c uuid := aldeem_people_private.assert_owner(); e uuid;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended(c::text, 67939));
  IF NOT EXISTS (SELECT 1 FROM public.erp_org_units WHERE cafe_id = c AND id = p_level AND kind = 'level') THEN RAISE EXCEPTION 'المستوى الوظيفي غير موجود'; END IF;
  IF p_role IS NULL THEN DELETE FROM aldeem_people_private.level_roles WHERE level_id = p_level;
  ELSE
    IF NOT EXISTS (SELECT 1 FROM public.erp_roles WHERE cafe_id = c AND id = p_role) OR EXISTS (SELECT 1 FROM aldeem_people_private.personal_roles WHERE role_id = p_role) THEN RAISE EXCEPTION 'الدور غير متاح'; END IF;
    INSERT INTO aldeem_people_private.level_roles (level_id, cafe_id, role_id) VALUES (p_level, c, p_role)
    ON CONFLICT (level_id) DO UPDATE SET role_id = excluded.role_id, updated_at = now();
  END IF;
  FOR e IN SELECT id FROM public.erp_hr_employees WHERE cafe_id = c AND level_id = p_level LOOP PERFORM aldeem_people_private.sync_role(e); END LOOP;
  PERFORM public.write_audit_log(c, 'aldeem_level_role', 'erp_org_units', p_level, jsonb_build_object('role_id', p_role));
  RETURN public.aldeem_level_roles();
END $$;

-- Personal roles are not offered as level roles
CREATE OR REPLACE FUNCTION public.aldeem_level_roles() RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO ''
AS $$
DECLARE c uuid := aldeem_people_private.assert_owner();
BEGIN
  RETURN jsonb_build_object(
    'links', coalesce((SELECT jsonb_object_agg(level_id, role_id) FROM aldeem_people_private.level_roles WHERE cafe_id = c), '{}'::jsonb),
    'roles', coalesce((SELECT jsonb_agg(jsonb_build_object('id', r.id, 'name', r.name, 'kind', r.kind, 'active', r.active) ORDER BY r.name) FROM public.erp_roles r
      WHERE r.cafe_id = c AND NOT EXISTS (SELECT 1 FROM aldeem_people_private.personal_roles p WHERE p.role_id = r.id)), '[]'::jsonb));
END $$;

-- What the owner's «الصلاحيات» window and preview read: the ticks, and the level's cap per page action
CREATE FUNCTION public.aldeem_employee_page_access(p_employee uuid) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO ''
AS $$
DECLARE c uuid := aldeem_people_private.assert_owner(); cap jsonb; e public.erp_hr_employees%ROWTYPE;
BEGIN
  SELECT * INTO e FROM public.erp_hr_employees WHERE cafe_id = c AND id = p_employee;
  IF NOT FOUND THEN RAISE EXCEPTION 'الموظف غير موجود'; END IF;
  SELECT r.permissions INTO cap FROM aldeem_people_private.level_roles l JOIN public.erp_roles r ON r.cafe_id = l.cafe_id AND r.id = l.role_id AND r.active WHERE l.level_id = e.level_id;
  RETURN jsonb_build_object(
    'actions', coalesce((SELECT jsonb_object_agg(section, list) FROM (SELECT section, jsonb_agg(action ORDER BY action) list FROM aldeem_people_private.employee_actions(p_employee) GROUP BY section) x), '{}'::jsonb),
    'capped', CASE WHEN cap IS NULL THEN '[]'::jsonb ELSE coalesce((SELECT jsonb_agg(DISTINCT m.section || ':' || m.action) FROM aldeem_people_private.page_matrix() m
      WHERE m.kind = 'erp' AND NOT (coalesce((cap #>> ARRAY[m.a, 'read'])::boolean, false) AND coalesce((cap #>> ARRAY[m.a, m.b])::boolean, false))), '[]'::jsonb) END,
    'levelRole', (SELECT r.name FROM aldeem_people_private.level_roles l JOIN public.erp_roles r ON r.cafe_id = l.cafe_id AND r.id = l.role_id WHERE l.level_id = e.level_id));
END $$;

-- Every Aldeem employee gets a personal role now, signed in or not, so no assignment-less account can exist
DO $backfill$
DECLARE e uuid;
BEGIN
  FOR e IN SELECT id FROM public.erp_hr_employees WHERE cafe_id = aldeem_people_private.cafe() LOOP
    PERFORM aldeem_people_private.sync_role(e); PERFORM aldeem_people_private.sync_staff(e);
  END LOOP;
END $backfill$;

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA aldeem_people_private FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON ALL TABLES IN SCHEMA aldeem_people_private FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.aldeem_employee_page_access(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.aldeem_employee_page_access(uuid) TO authenticated;
COMMIT;
