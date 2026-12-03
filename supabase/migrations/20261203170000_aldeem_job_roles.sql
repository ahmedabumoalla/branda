-- Khayal Aldeem job roles: a role is a named set of page buttons. An employee linked to a role gets its buttons plus their
-- personal ticks; editing a role re-syncs every linked employee's personal ERP role and action keys at once.
-- Job roles and employee access are no longer owner-only: anyone with «الأدوار الوظيفية» ticks may manage them, but only
-- with buttons they hold themselves, never on their own file, and the database checks both.
BEGIN;

CREATE OR REPLACE FUNCTION aldeem_people_private.page_matrix() RETURNS TABLE(section text, action text, kind text, a text, b text) LANGUAGE sql IMMUTABLE SET search_path TO ''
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
('inventory-transfers','view','key','inventory.read',NULL),
('inventory-transfers','view','erp','inventory','read'),
('inventory-transfers','create','key','inventory.create',NULL),
('inventory-transfers','update','key','inventory.update',NULL),
('inventory-transfers','approve','key','inventory.approve',NULL),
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
('workshop-product-order','view','erp','inventory','read'),
('workshop-product-order','create','key','inventory.create',NULL),
('workshop-branch-requests','view','key','inventory.read',NULL),
('workshop-branch-requests','view','erp','inventory','read'),
('workshop-branch-requests','approve','key','inventory.approve',NULL),
('workshop-branch-requests','update','key','inventory.update',NULL),
('workshop-deliveries','view','key','inventory.read',NULL),
('workshop-deliveries','view','erp','inventory','read'),
('workshop-deliveries','update','key','inventory.update',NULL),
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
('branch-management','delete','erp','branches','delete'),
('employee-roles','view','page',NULL,NULL),
('employee-roles','create','page',NULL,NULL),
('employee-roles','update','page',NULL,NULL),
('employee-roles','delete','page',NULL,NULL)
$$;

CREATE OR REPLACE FUNCTION aldeem_people_private.owner_only(p_section text) RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path TO ''
AS $$ SELECT p_section = ANY (ARRAY['system-sections','employee-warehouse-access','account-settings','account-information']) $$;

CREATE TABLE aldeem_people_private.job_roles (
  cafe_id uuid NOT NULL, id uuid NOT NULL DEFAULT gen_random_uuid(), seed_key text,
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 80), description text NOT NULL DEFAULT '' CHECK (length(description) <= 300),
  portal_role text NOT NULL DEFAULT 'auditor' CHECK (portal_role IN ('auditor', 'warehouse', 'accountant', 'cashier', 'manager')),
  page_actions jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(page_actions) = 'object'),
  active boolean NOT NULL DEFAULT true, revision int NOT NULL DEFAULT 1, created_at timestamptz NOT NULL DEFAULT now(), updated_by uuid,
  PRIMARY KEY (cafe_id, id), UNIQUE (cafe_id, name), UNIQUE (cafe_id, seed_key)
);

-- Keep only real (section, action) pairs that are not owner-only, and only for pages whose view is included
CREATE FUNCTION aldeem_people_private.clean_actions(p jsonb) RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path TO ''
AS $$
  WITH pairs AS (
    SELECT DISTINCT k AS section, v AS action FROM jsonb_each(CASE WHEN jsonb_typeof(p) = 'object' THEN p ELSE '{}'::jsonb END) x(k, list),
      jsonb_array_elements_text(CASE WHEN jsonb_typeof(list) = 'array' THEN list ELSE '[]'::jsonb END) v
  ), valid AS (
    SELECT q.section, q.action FROM pairs q
    WHERE NOT aldeem_people_private.owner_only(q.section)
      AND EXISTS (SELECT 1 FROM aldeem_people_private.page_matrix() m WHERE m.section = q.section AND m.action = q.action)
      AND EXISTS (SELECT 1 FROM pairs w WHERE w.section = q.section AND w.action = 'view')
  )
  SELECT coalesce(jsonb_object_agg(section, list), '{}'::jsonb) FROM (SELECT section, jsonb_agg(action ORDER BY action) list FROM valid GROUP BY section) g;
$$;

-- The employee's ticks: their job role's buttons plus their own ticks (older records fall back to sidebarSections as view)
CREATE OR REPLACE FUNCTION aldeem_people_private.employee_actions(p_employee uuid) RETURNS TABLE(section text, action text) LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO ''
AS $$
  WITH e AS (SELECT payload FROM public.erp_hr_employees WHERE cafe_id = aldeem_people_private.cafe() AND id = p_employee),
  own AS (
    SELECT k AS section, v AS action FROM e, jsonb_each(CASE WHEN jsonb_typeof(e.payload->'pageActions') = 'object' THEN e.payload->'pageActions' ELSE '{}'::jsonb END) x(k, list),
      jsonb_array_elements_text(CASE WHEN jsonb_typeof(list) = 'array' THEN list ELSE '[]'::jsonb END) v
    UNION ALL
    SELECT s, 'view' FROM e, jsonb_array_elements_text(CASE WHEN jsonb_typeof(e.payload->'sidebarSections') = 'array' THEN e.payload->'sidebarSections' ELSE '[]'::jsonb END) s
    WHERE jsonb_typeof(e.payload->'pageActions') IS DISTINCT FROM 'object'),
  role_ticks AS (
    SELECT k AS section, v AS action FROM e JOIN aldeem_people_private.job_roles r
      ON r.cafe_id = aldeem_people_private.cafe() AND r.active AND r.id::text = e.payload->>'jobRoleId',
      jsonb_each(r.page_actions) x(k, list), jsonb_array_elements_text(CASE WHEN jsonb_typeof(list) = 'array' THEN list ELSE '[]'::jsonb END) v),
  ticks AS (SELECT * FROM own UNION ALL SELECT * FROM role_ticks)
  SELECT DISTINCT t.section, t.action FROM ticks t
  WHERE NOT aldeem_people_private.owner_only(t.section)
    AND EXISTS (SELECT 1 FROM ticks v WHERE v.section = t.section AND v.action = 'view')
    AND EXISTS (SELECT 1 FROM aldeem_people_private.page_matrix() m WHERE m.section = t.section AND m.action = t.action);
$$;

-- A delegate may hand out only buttons they hold themselves
CREATE FUNCTION aldeem_people_private.within_own(c uuid, p jsonb) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO ''
AS $$
  SELECT EXISTS (SELECT 1 FROM public.cafes WHERE id = c AND owner_user_id = auth.uid()) OR NOT EXISTS (
    SELECT 1 FROM jsonb_each(aldeem_people_private.clean_actions(p)) x(k, list), jsonb_array_elements_text(list) v
    WHERE NOT EXISTS (SELECT 1 FROM public.erp_hr_employees e CROSS JOIN LATERAL aldeem_people_private.employee_actions(e.id) t
      WHERE e.cafe_id = c AND e.user_id = auth.uid() AND e.active AND t.section = k AND t.action = v));
$$;

-- Permission keys of an employee file change only by the owner, or inside a checked delegate call (aldeem.people_grant)
CREATE OR REPLACE FUNCTION aldeem_people_private.guard_employee() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $$
DECLARE owner boolean := auth.uid() IS NULL OR EXISTS (SELECT 1 FROM public.cafes WHERE id = NEW.cafe_id AND owner_user_id = auth.uid());
  granted boolean := coalesce(current_setting('aldeem.people_grant', true), '') = NEW.id::text;
  k text;
BEGIN
  IF NEW.cafe_id IS DISTINCT FROM aldeem_people_private.cafe() THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' THEN
    IF NOT owner THEN
      NEW.payload := coalesce(NEW.payload, '{}'::jsonb) - 'pageActions' - 'sidebarSections' - 'userId' - 'jobRoleId';
      NEW.user_id := NULL;
    END IF;
    RETURN NEW;
  END IF;
  FOREACH k IN ARRAY ARRAY['pageActions', 'sidebarSections', 'jobRoleId'] LOOP
    -- inside a checked call the new state stands as sent (a removed role stays removed); elsewhere a missing key keeps the saved one
    IF NOT (owner OR granted) OR (NOT granted AND NOT (coalesce(NEW.payload, '{}'::jsonb) ? k)) THEN
      NEW.payload := CASE WHEN OLD.payload ? k THEN jsonb_set(coalesce(NEW.payload, '{}'::jsonb), ARRAY[k], OLD.payload -> k) ELSE coalesce(NEW.payload, '{}'::jsonb) - k END;
    END IF;
  END LOOP;
  IF NOT owner THEN
    NEW.user_id := OLD.user_id;
    NEW.payload := CASE WHEN OLD.payload ? 'userId' THEN jsonb_set(NEW.payload, '{userId}', OLD.payload -> 'userId') ELSE NEW.payload - 'userId' END;
  END IF;
  RETURN NEW;
END $$;

-- A role change on the file re-syncs the employee like a change of ticks
DO $changed$
DECLARE d text := pg_get_functiondef('aldeem_people_private.employee_changed()'::regprocedure);
  a text := $x$NEW.payload->'pageActions' IS DISTINCT FROM OLD.payload->'pageActions'$x$;
BEGIN
  IF (length(d) - length(replace(d, a, ''))) / length(a) <> 2 THEN RAISE EXCEPTION 'employee_changed anchor changed'; END IF;
  EXECUTE replace(d, a, $x$(NEW.payload->'pageActions' IS DISTINCT FROM OLD.payload->'pageActions' OR NEW.payload->'jobRoleId' IS DISTINCT FROM OLD.payload->'jobRoleId')$x$);
END $changed$;

-- Editing a role updates every employee linked to it
CREATE FUNCTION aldeem_people_private.job_role_changed() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $$
DECLARE e uuid;
BEGIN
  FOR e IN SELECT id FROM public.erp_hr_employees WHERE cafe_id = NEW.cafe_id AND payload->>'jobRoleId' = NEW.id::text LOOP
    PERFORM aldeem_people_private.sync_role(e); PERFORM aldeem_people_private.sync_staff(e);
  END LOOP;
  RETURN NEW;
END $$;
CREATE TRIGGER aldeem_job_role_changed AFTER UPDATE ON aldeem_people_private.job_roles FOR EACH ROW
  WHEN (OLD.page_actions IS DISTINCT FROM NEW.page_actions OR OLD.active IS DISTINCT FROM NEW.active) EXECUTE FUNCTION aldeem_people_private.job_role_changed();

CREATE FUNCTION aldeem_people_private.may_roles(c uuid, p_action text) RETURNS boolean LANGUAGE sql STABLE SET search_path TO ''
AS $$ SELECT EXISTS (SELECT 1 FROM public.cafes WHERE id = c AND owner_user_id = auth.uid()) OR aldeem_pack_private.ticked(c, 'employee-roles', p_action); $$;

CREATE FUNCTION public.aldeem_job_roles_read() RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO ''
AS $$
DECLARE c uuid := aldeem_people_private.cafe();
BEGIN
  IF auth.uid() IS NULL OR NOT aldeem_people_private.may_roles(c, 'view') THEN RAISE EXCEPTION 'لا تملك صلاحية الأدوار الوظيفية' USING ERRCODE = '42501'; END IF;
  RETURN jsonb_build_object(
    'roles', coalesce((SELECT jsonb_agg(jsonb_build_object('id', r.id, 'name', r.name, 'description', r.description, 'portalRole', r.portal_role, 'actions', r.page_actions,
        'active', r.active, 'revision', r.revision, 'seeded', r.seed_key IS NOT NULL,
        'employees', (SELECT count(*) FROM public.erp_hr_employees e WHERE e.cafe_id = c AND e.payload->>'jobRoleId' = r.id::text)) ORDER BY r.active DESC, r.name)
      FROM aldeem_people_private.job_roles r WHERE r.cafe_id = c), '[]'::jsonb),
    'can', jsonb_build_object('create', aldeem_people_private.may_roles(c, 'create'), 'update', aldeem_people_private.may_roles(c, 'update'),
      'delete', aldeem_people_private.may_roles(c, 'delete'), 'owner', EXISTS (SELECT 1 FROM public.cafes WHERE id = c AND owner_user_id = auth.uid())));
END $$;

CREATE FUNCTION public.aldeem_job_role_save(p jsonb) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $$
DECLARE c uuid := aldeem_people_private.cafe(); rid uuid := nullif(p->>'id', '')::uuid; acts jsonb := aldeem_people_private.clean_actions(p->'actions');
  old aldeem_people_private.job_roles;
BEGIN
  IF auth.uid() IS NULL OR jsonb_typeof(p) IS DISTINCT FROM 'object' OR octet_length(p::text) > 60000 THEN RAISE EXCEPTION 'طلب غير صالح'; END IF;
  IF NOT aldeem_people_private.may_roles(c, CASE WHEN rid IS NULL THEN 'create' ELSE 'update' END) THEN RAISE EXCEPTION 'لا تملك صلاحية هذا الإجراء' USING ERRCODE = '42501'; END IF;
  IF NOT aldeem_people_private.within_own(c, acts) THEN RAISE EXCEPTION 'لا يمكنك منح أزرار لا تملكها' USING ERRCODE = '42501'; END IF;
  IF length(btrim(coalesce(p->>'name', ''))) NOT BETWEEN 1 AND 80 THEN RAISE EXCEPTION 'اكتب اسم الدور'; END IF;
  IF rid IS NULL THEN
    INSERT INTO aldeem_people_private.job_roles (cafe_id, name, description, portal_role, page_actions, active, updated_by)
      VALUES (c, btrim(p->>'name'), left(btrim(coalesce(p->>'description', '')), 300), coalesce(nullif(p->>'portalRole', ''), 'auditor'), acts, coalesce((p->>'active')::boolean, true), auth.uid())
      RETURNING id INTO rid;
  ELSE
    SELECT * INTO old FROM aldeem_people_private.job_roles WHERE cafe_id = c AND id = rid FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'الدور غير موجود'; END IF;
    IF old.revision IS DISTINCT FROM (p->>'revision')::int THEN RAISE EXCEPTION 'تغير الدور أعد فتحه' USING ERRCODE = '40001'; END IF;
    -- A delegate cannot strip or widen a role they do not fully hold
    IF NOT aldeem_people_private.within_own(c, old.page_actions) THEN RAISE EXCEPTION 'هذا الدور فيه أزرار لا تملكها فلا يعدله إلا من يملكها' USING ERRCODE = '42501'; END IF;
    UPDATE aldeem_people_private.job_roles SET name = btrim(p->>'name'), description = left(btrim(coalesce(p->>'description', '')), 300),
      portal_role = coalesce(nullif(p->>'portalRole', ''), portal_role), page_actions = acts, active = coalesce((p->>'active')::boolean, active),
      revision = revision + 1, updated_by = auth.uid() WHERE cafe_id = c AND id = rid;
  END IF;
  RETURN rid;
EXCEPTION WHEN unique_violation THEN RAISE EXCEPTION 'يوجد دور بالاسم نفسه';
END $$;

CREATE FUNCTION public.aldeem_job_role_delete(p_id uuid, p_revision int) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $$
DECLARE c uuid := aldeem_people_private.cafe(); old aldeem_people_private.job_roles;
BEGIN
  IF auth.uid() IS NULL OR NOT aldeem_people_private.may_roles(c, 'delete') THEN RAISE EXCEPTION 'لا تملك صلاحية هذا الإجراء' USING ERRCODE = '42501'; END IF;
  SELECT * INTO old FROM aldeem_people_private.job_roles WHERE cafe_id = c AND id = p_id FOR UPDATE;
  IF NOT FOUND OR old.revision IS DISTINCT FROM p_revision THEN RAISE EXCEPTION 'تغير الدور أعد فتحه'; END IF;
  IF NOT aldeem_people_private.within_own(c, old.page_actions) THEN RAISE EXCEPTION 'لا يحذف هذا الدور إلا من يملك أزراره' USING ERRCODE = '42501'; END IF;
  IF EXISTS (SELECT 1 FROM public.erp_hr_employees WHERE cafe_id = c AND payload->>'jobRoleId' = p_id::text) THEN RAISE EXCEPTION 'انقل الموظفين المرتبطين بالدور أولًا أو عطّله'; END IF;
  DELETE FROM aldeem_people_private.job_roles WHERE cafe_id = c AND id = p_id;
END $$;

-- An employee's role and personal ticks, saved by the owner or a delegate who holds every button involved, never on their own file
CREATE FUNCTION public.aldeem_employee_access_save(p_employee uuid, p_role uuid, p_actions jsonb, p_revision int) RETURNS int LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $$
DECLARE c uuid := aldeem_people_private.cafe(); e public.erp_hr_employees%ROWTYPE; acts jsonb := aldeem_people_private.clean_actions(p_actions);
  owner boolean := EXISTS (SELECT 1 FROM public.cafes WHERE id = c AND owner_user_id = auth.uid()); role_acts jsonb := '{}'::jsonb; result int;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'طلب غير صالح'; END IF;
  SELECT * INTO e FROM public.erp_hr_employees WHERE cafe_id = c AND id = p_employee FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'الموظف غير موجود'; END IF;
  IF e.revision IS DISTINCT FROM p_revision THEN RAISE EXCEPTION 'تغير ملف الموظف أعد فتحه' USING ERRCODE = '40001'; END IF;
  IF p_role IS NOT NULL THEN
    SELECT page_actions INTO role_acts FROM aldeem_people_private.job_roles WHERE cafe_id = c AND id = p_role AND active;
    IF NOT FOUND THEN RAISE EXCEPTION 'الدور غير متاح'; END IF;
  END IF;
  IF NOT owner THEN
    IF NOT aldeem_people_private.may_roles(c, 'update') THEN RAISE EXCEPTION 'لا تملك صلاحية تعديل صلاحيات الموظفين' USING ERRCODE = '42501'; END IF;
    IF e.user_id IS NOT DISTINCT FROM auth.uid() THEN RAISE EXCEPTION 'لا يعدل الموظف صلاحياته بنفسه' USING ERRCODE = '42501'; END IF;
    IF NOT aldeem_people_private.within_own(c, acts) OR NOT aldeem_people_private.within_own(c, role_acts) THEN RAISE EXCEPTION 'لا يمكنك منح أزرار لا تملكها' USING ERRCODE = '42501'; END IF;
    -- nor take away buttons the delegate does not hold
    IF NOT aldeem_people_private.within_own(c, coalesce(e.payload->'pageActions', '{}'::jsonb)) THEN RAISE EXCEPTION 'لهذا الموظف أزرار لا تملكها فلا يعدلها إلا من يملكها' USING ERRCODE = '42501'; END IF;
  END IF;
  PERFORM set_config('aldeem.people_grant', p_employee::text, true);
  UPDATE public.erp_hr_employees SET payload = (coalesce(payload, '{}'::jsonb) - 'jobRoleId')
      || jsonb_build_object('pageActions', acts, 'sidebarSections', (SELECT coalesce(jsonb_agg(k), '[]'::jsonb) FROM jsonb_object_keys(acts) k))
      || CASE WHEN p_role IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('jobRoleId', p_role::text) END,
    revision = revision + 1, updated_at = now()
  WHERE cafe_id = c AND id = p_employee RETURNING revision INTO result;
  PERFORM set_config('aldeem.people_grant', '', true);
  RETURN result;
END $$;

-- What the permissions window reads: own ticks, the role and its buttons, and the level cap
CREATE OR REPLACE FUNCTION public.aldeem_employee_page_access(p_employee uuid) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO ''
AS $$
DECLARE c uuid := aldeem_people_private.cafe(); cap jsonb; e public.erp_hr_employees%ROWTYPE; r aldeem_people_private.job_roles;
BEGIN
  IF auth.uid() IS NULL OR NOT aldeem_people_private.may_roles(c, 'view') THEN RAISE EXCEPTION 'لا تملك صلاحية الأدوار الوظيفية' USING ERRCODE = '42501'; END IF;
  SELECT * INTO e FROM public.erp_hr_employees WHERE cafe_id = c AND id = p_employee;
  IF NOT FOUND THEN RAISE EXCEPTION 'الموظف غير موجود'; END IF;
  SELECT * INTO r FROM aldeem_people_private.job_roles WHERE cafe_id = c AND id::text = e.payload->>'jobRoleId';
  SELECT x.permissions INTO cap FROM aldeem_people_private.level_roles l JOIN public.erp_roles x ON x.cafe_id = l.cafe_id AND x.id = l.role_id AND x.active WHERE l.level_id = e.level_id;
  RETURN jsonb_build_object(
    'actions', aldeem_people_private.clean_actions(CASE WHEN jsonb_typeof(e.payload->'pageActions') = 'object' THEN e.payload->'pageActions'
      ELSE (SELECT coalesce(jsonb_object_agg(s, jsonb_build_array('view')), '{}'::jsonb) FROM jsonb_array_elements_text(CASE WHEN jsonb_typeof(e.payload->'sidebarSections') = 'array' THEN e.payload->'sidebarSections' ELSE '[]'::jsonb END) s) END),
    'role', CASE WHEN r.id IS NULL THEN NULL ELSE jsonb_build_object('id', r.id, 'name', r.name, 'actions', r.page_actions, 'active', r.active, 'portalRole', r.portal_role) END,
    'revision', e.revision, 'self', e.user_id IS NOT DISTINCT FROM auth.uid(),
    'capped', CASE WHEN cap IS NULL THEN '[]'::jsonb ELSE coalesce((SELECT jsonb_agg(DISTINCT m.section || ':' || m.action) FROM aldeem_people_private.page_matrix() m
      WHERE m.kind = 'erp' AND NOT (coalesce((cap #>> ARRAY[m.a, 'read'])::boolean, false) AND coalesce((cap #>> ARRAY[m.a, m.b])::boolean, false))), '[]'::jsonb) END,
    'levelRole', (SELECT x.name FROM aldeem_people_private.level_roles l JOIN public.erp_roles x ON x.cafe_id = l.cafe_id AND x.id = l.role_id WHERE l.level_id = e.level_id));
END $$;

-- Ready-made roles, seeded once; existing names are left as they are
DO $seed$
DECLARE c uuid := aldeem_people_private.cafe();
BEGIN
  IF c IS NULL THEN RETURN; END IF;
  INSERT INTO aldeem_people_private.job_roles (cafe_id, seed_key, name, description, portal_role, page_actions)
  SELECT c, s.key, s.name, s.description, s.portal, aldeem_people_private.clean_actions(s.actions::jsonb) FROM (VALUES
    ('general-manager', 'مدير عام', 'كل صفحات النظام وأزرارها عدا إعدادات المالك', 'manager', '{"overview":["view"],"sales-invoices":["view","create","update","delete","pay"],"sales-quotes":["view","create","update"],"sales-returns":["view","return"],"purchase-invoices":["view","create","update","delete","approve"],"purchase-requests":["view","create","update","delete","approve"],"purchase-orders":["view","create","update","delete","approve"],"purchase-returns":["view","return"],"pos-main-settings":["view"],"branch-pos-management":["view","create","update","approve"],"pos-active-shifts":["view","create","update","approve"],"pos-price-management":["view"],"inventory-products":["view","create","update","delete","import"],"inventory-warehouses":["view"],"inventory-transfers":["view","create","update","approve"],"inventory-disposal-orders":["view","create","approve"],"producer-sales":["view"],"producer-returns":["view"],"producer-settlements":["view"],"producer-accounts":["view"],"franchise-partners":["view"],"franchise-products":["view"],"franchise-agreements":["view"],"franchise-settlements":["view"],"workshop-product-order":["view","create"],"workshop-branch-requests":["view","update","approve"],"workshop-deliveries":["view","update"],"customer-management":["view","create","update"],"customer-balances":["view"],"customer-points":["view","create"],"manufacturing-monitor":["view","create","update"],"manufacturing-operations":["view","create","update"],"manufacturing-quality":["view","create","update"],"manufacturing-quality-reports":["view"],"manufacturing-batches":["view"],"finance-warehouse-report":["view"],"finance-treasuries":["view","create","approve"],"finance-journal":["view","create","update","delete","approve"],"finance-reports":["view"],"finance-disbursements":["view","create","update","delete","approve"],"finance-receipts":["view","create","update","delete","approve"],"finance-chart-of-accounts":["view","create","update","delete"],"finance-cost-centers":["view","create","update","delete"],"employee-management":["view","create","update","delete"],"employee-departments":["view","create","update","delete"],"employee-designations":["view","create","update","delete"],"employee-types":["view","create","update","delete"],"employee-organization":["view"],"employee-schedules":["view","create","update","approve"],"employee-payroll":["view","create","update","approve"],"branch-management":["view","create","update","delete"],"employee-roles":["view","create","update","delete"]}'),
    ('branch-manager', 'مدير فرع', 'تشغيل الفرع كاملًا: المبيعات ونقاط البيع والورديات وطلبات المعمل والتحويلات وفريق الفرع', 'manager', '{"overview":["view"],"sales-invoices":["view","create","update","delete","pay"],"sales-quotes":["view","create","update"],"sales-returns":["view","return"],"pos-main-settings":["view"],"branch-pos-management":["view","create","update","approve"],"pos-active-shifts":["view","create","update","approve"],"pos-price-management":["view"],"inventory-products":["view"],"inventory-warehouses":["view"],"inventory-transfers":["view","create","update","approve"],"workshop-product-order":["view","create"],"workshop-deliveries":["view","update"],"customer-management":["view","create","update"],"customer-balances":["view"],"customer-points":["view","create"],"employee-management":["view"],"employee-schedules":["view","create","update","approve"],"branch-management":["view"],"finance-receipts":["view"]}'),
    ('cashier-supervisor', 'مشرف كاشير', 'يشغل الكاشير ويعتمد تعديل الفواتير والمرتجعات والورديات ويطلب من المعمل', 'cashier', '{"sales-invoices":["view","create","update","pay"],"sales-returns":["view","return"],"sales-quotes":["view","create"],"branch-pos-management":["view","create","update","approve"],"pos-active-shifts":["view","create","update","approve"],"customer-management":["view","create","update"],"customer-points":["view","create"],"workshop-product-order":["view","create"],"workshop-deliveries":["view","update"]}'),
    ('cashier', 'كاشير', 'البيع من نقطة البيع وإضافة العملاء وتسجيل النقاط', 'cashier', '{"branch-pos-management":["view","create"],"sales-invoices":["view","create"],"customer-management":["view","create"],"customer-points":["view","create"]}'),
    ('accountant', 'محاسب', 'القيود والسندات والتقارير والاطلاع على المبيعات والمشتريات والمخزون', 'accountant', '{"overview":["view"],"finance-warehouse-report":["view"],"finance-treasuries":["view","create"],"finance-journal":["view","create","update"],"finance-reports":["view"],"finance-disbursements":["view","create","update"],"finance-receipts":["view","create","update"],"finance-chart-of-accounts":["view","create","update"],"finance-cost-centers":["view","create","update"],"sales-invoices":["view"],"sales-quotes":["view"],"sales-returns":["view"],"purchase-invoices":["view"],"purchase-requests":["view"],"purchase-orders":["view"],"purchase-returns":["view"],"inventory-products":["view"],"inventory-warehouses":["view"]}'),
    ('finance-manager', 'مدير مالي', 'المالية كاملة مع الاعتماد وتعديل وحذف المستندات المالية', 'accountant', '{"overview":["view"],"finance-warehouse-report":["view"],"finance-treasuries":["view","create","approve"],"finance-journal":["view","create","update","delete","approve"],"finance-reports":["view"],"finance-disbursements":["view","create","update","delete","approve"],"finance-receipts":["view","create","update","delete","approve"],"finance-chart-of-accounts":["view","create","update","delete"],"finance-cost-centers":["view","create","update","delete"],"sales-invoices":["view","create","update","delete","pay"],"sales-quotes":["view","create","update"],"sales-returns":["view","return"],"purchase-invoices":["view","create","update","delete","approve"],"purchase-requests":["view","create","update","delete","approve"],"purchase-orders":["view","create","update","delete","approve"],"purchase-returns":["view","return"],"inventory-products":["view"],"inventory-warehouses":["view"],"inventory-transfers":["view"],"inventory-disposal-orders":["view"],"employee-payroll":["view"]}'),
    ('storekeeper', 'أمين مستودع', 'الأصناف والوارد والصادر والتحويلات وأوامر الإتلاف دون الاعتماد', 'warehouse', '{"inventory-products":["view","create","update","import"],"inventory-warehouses":["view"],"inventory-transfers":["view","create","update"],"inventory-disposal-orders":["view","create"],"finance-warehouse-report":["view"]}'),
    ('warehouse-supervisor', 'مشرف مستودعات', 'المستودعات كاملة مع اعتماد التحويلات والجرد والإتلاف', 'warehouse', '{"inventory-products":["view","create","update","delete","import"],"inventory-warehouses":["view"],"inventory-transfers":["view","create","update","approve"],"inventory-disposal-orders":["view","create","approve"],"finance-warehouse-report":["view"],"workshop-product-order":["view","create"],"workshop-branch-requests":["view","update","approve"],"workshop-deliveries":["view","update"],"purchase-invoices":["view"],"purchase-requests":["view"],"purchase-orders":["view"],"purchase-returns":["view"]}'),
    ('workshop-manager', 'مسؤول المعمل', 'قبول طلبات الفروع وتجهيزها وإرسالها ومتابعة الاستلام', 'warehouse', '{"workshop-branch-requests":["view","update","approve"],"workshop-deliveries":["view","update"],"inventory-products":["view"],"inventory-warehouses":["view"]}'),
    ('workshop-staff', 'موظف المعمل', 'تجهيز طلبات الفروع وإرسالها دون قبولها أو رفضها', 'warehouse', '{"workshop-branch-requests":["view","update"],"workshop-deliveries":["view"]}'),
    ('purchasing', 'مسؤول المشتريات', 'طلبات وأوامر وفواتير ومرتجعات الشراء والموردون', 'warehouse', '{"purchase-invoices":["view","create","update"],"purchase-requests":["view","create","update"],"purchase-orders":["view","create","update"],"purchase-returns":["view","return"],"inventory-products":["view"],"inventory-warehouses":["view"],"inventory-transfers":["view"]}'),
    ('hr', 'مسؤول الموارد البشرية', 'ملفات الموظفين والأقسام والمسميات والجداول والرواتب', 'auditor', '{"employee-management":["view","create","update","delete"],"employee-departments":["view","create","update","delete"],"employee-designations":["view","create","update","delete"],"employee-types":["view","create","update","delete"],"employee-organization":["view"],"employee-schedules":["view","create","update","approve"],"employee-payroll":["view","create","update","approve"],"branch-management":["view"]}'),
    ('branches-admin', 'مسؤول الفروع', 'بيانات الفروع وإضافتها وتعديلها', 'manager', '{"branch-management":["view","create","update","delete"],"pos-main-settings":["view"],"branch-pos-management":["view"],"pos-active-shifts":["view"],"pos-price-management":["view"]}'),
    ('customer-care', 'مسؤول العملاء والولاء', 'ملفات العملاء وأرصدتهم ونقاط الولاء', 'cashier', '{"customer-management":["view","create","update"],"customer-balances":["view"],"customer-points":["view","create"]}'),
    ('producers', 'مسؤول الأسر المنتجة', 'مبيعات الأسر المنتجة ومرتجعاتها وتسوياتها وحساباتها', 'auditor', '{"producer-sales":["view"],"producer-returns":["view"],"producer-settlements":["view"],"producer-accounts":["view"]}'),
    ('franchise', 'مسؤول الفرنشايز', 'الشركاء والمنتجات والاتفاقيات والتسويات', 'auditor', '{"franchise-partners":["view"],"franchise-products":["view"],"franchise-agreements":["view"],"franchise-settlements":["view"]}'),
    ('manufacturing', 'مسؤول التصنيع والجودة', 'متابعة التصنيع والعمليات والجودة والتشغيلات', 'warehouse', '{"manufacturing-monitor":["view","create","update"],"manufacturing-operations":["view","create","update"],"manufacturing-quality":["view","create","update"],"manufacturing-quality-reports":["view"],"manufacturing-batches":["view"],"inventory-products":["view"]}'),
    ('auditor', 'مدقق', 'اطلاع على كل الصفحات دون أي إضافة أو تعديل', 'auditor', '{"overview":["view"],"sales-invoices":["view"],"sales-quotes":["view"],"sales-returns":["view"],"purchase-invoices":["view"],"purchase-requests":["view"],"purchase-orders":["view"],"purchase-returns":["view"],"pos-main-settings":["view"],"branch-pos-management":["view"],"pos-active-shifts":["view"],"pos-price-management":["view"],"inventory-products":["view"],"inventory-warehouses":["view"],"inventory-transfers":["view"],"inventory-disposal-orders":["view"],"producer-sales":["view"],"producer-returns":["view"],"producer-settlements":["view"],"producer-accounts":["view"],"franchise-partners":["view"],"franchise-products":["view"],"franchise-agreements":["view"],"franchise-settlements":["view"],"workshop-product-order":["view"],"workshop-branch-requests":["view"],"workshop-deliveries":["view"],"customer-management":["view"],"customer-balances":["view"],"customer-points":["view"],"manufacturing-monitor":["view"],"manufacturing-operations":["view"],"manufacturing-quality":["view"],"manufacturing-quality-reports":["view"],"manufacturing-batches":["view"],"finance-warehouse-report":["view"],"finance-treasuries":["view"],"finance-journal":["view"],"finance-reports":["view"],"finance-disbursements":["view"],"finance-receipts":["view"],"finance-chart-of-accounts":["view"],"finance-cost-centers":["view"],"employee-management":["view"],"employee-departments":["view"],"employee-designations":["view"],"employee-types":["view"],"employee-organization":["view"],"employee-schedules":["view"],"employee-payroll":["view"],"branch-management":["view"],"employee-roles":["view"]}')
  ) s(key, name, description, portal, actions)
  ON CONFLICT DO NOTHING;
END $seed$;

DO $resync$
DECLARE e uuid;
BEGIN
  FOR e IN SELECT id FROM public.erp_hr_employees WHERE cafe_id = aldeem_people_private.cafe() LOOP
    PERFORM aldeem_people_private.sync_role(e); PERFORM aldeem_people_private.sync_staff(e);
  END LOOP;
END $resync$;

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA aldeem_people_private FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON ALL TABLES IN SCHEMA aldeem_people_private FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.aldeem_job_roles_read(), public.aldeem_job_role_save(jsonb), public.aldeem_job_role_delete(uuid, int),
  public.aldeem_employee_access_save(uuid, uuid, jsonb, int), public.aldeem_employee_page_access(uuid) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.aldeem_job_roles_read(), public.aldeem_job_role_save(jsonb), public.aldeem_job_role_delete(uuid, int),
  public.aldeem_employee_access_save(uuid, uuid, jsonb, int), public.aldeem_employee_page_access(uuid) TO authenticated;
COMMIT;
