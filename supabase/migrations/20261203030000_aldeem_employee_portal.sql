-- Aldeem employee portal (2026-12-03, on the user's word «عدل القاعدة وكمل الكل»)
--
-- 1. An Aldeem employee gets their own sign-in: a phone staff account of the Aldeem team, created from the
--    employee record by the owner, signing in with a WhatsApp code (purpose aldeem_employee_login). The code is
--    delivered by the platform's general verification-code sender, the same as any other Branda code.
-- 2. What the employee may do follows the pages the owner ticked in «الصلاحيات»: every Branda Finance action key
--    is written explicitly (granted or refused), so no default leaks through.
-- 3. The direct manager approves the employee's actions: every granted action that changes data names the
--    manager's account as its approver. With no manager, the employee approves their own department's work
--    and nothing is routed above them except the owner.
-- 4. A job level can carry a role: employees at that level receive the role's permissions in the ERP system.
-- Everything is scoped to the Aldeem account. Nothing here changes another brand.
BEGIN;

DO $guard$
BEGIN
  IF md5(pg_get_functiondef('phone_otp_delivery_private.claim_admission(text,text)'::regprocedure)) <> '94d7ea648f862c240e05e253c7569e37' THEN
    RAISE EXCEPTION 'claim_admission changed: review before extending it';
  END IF;
END $guard$;

CREATE SCHEMA aldeem_people_private;
REVOKE ALL ON SCHEMA aldeem_people_private FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION aldeem_people_private.cafe() RETURNS uuid LANGUAGE sql IMMUTABLE SET search_path TO ''
AS $$ SELECT 'd027657c-c109-4b4f-9c89-53f8f652c28c'::uuid $$;

-- The owner of the Aldeem account, in a live session
CREATE FUNCTION aldeem_people_private.assert_owner() RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $$
DECLARE c uuid := aldeem_people_private.cafe();
BEGIN
  IF auth.uid() IS NULL OR brand_finance_private.role_for(c) <> 'owner'
     OR NOT EXISTS (SELECT 1 FROM public.cafes WHERE id = c AND owner_user_id = auth.uid()) THEN
    RAISE EXCEPTION 'هذه الإعدادات متاحة لمالك حساب الديم' USING ERRCODE = '42501';
  END IF;
  RETURN c;
END $$;

-- ── Sidebar pages to Branda Finance action keys ─────────────────────────────────────────────────────────────
-- Every catalog key is returned: granted keys {enabled:true}, all others {enabled:false}. Approval, deletion and
-- settings keys are never granted by a page: they stay with the owner.
CREATE FUNCTION aldeem_people_private.section_permissions(p_sections text[]) RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path TO ''
AS $$
  WITH grants(section, key) AS (VALUES
    ('sales-invoices','sales.read'),('sales-invoices','sales.create'),('sales-invoices','sales.update'),('sales-invoices','sales.pay'),
    ('sales-quotes','sales.read'),('sales-quotes','sales.create'),
    ('sales-returns','sales.read'),('sales-returns','sales.return'),
    ('purchase-invoices','purchases.read'),('purchase-invoices','purchases.create'),('purchase-invoices','purchases.update'),('purchase-invoices','suppliers.read'),
    ('purchase-requests','purchases.read'),('purchase-requests','purchases.create'),('purchase-requests','suppliers.read'),
    ('purchase-orders','purchases.read'),('purchase-orders','purchases.create'),('purchase-orders','purchases.update'),('purchase-orders','suppliers.read'),
    ('purchase-returns','purchases.read'),('purchase-returns','purchases.return'),
    ('pos-main-settings','pos.read'),('branch-pos-management','pos.read'),('branch-pos-management','pos.create'),
    ('pos-active-shifts','shifts.read'),('pos-active-shifts','shifts.create'),('pos-active-shifts','shifts.update'),
    ('pos-price-management','pos.read'),
    ('inventory-products','inventory.read'),('inventory-products','inventory.create'),('inventory-products','inventory.update'),
    ('inventory-warehouses','inventory.read'),('inventory-warehouses','inventory.create'),('inventory-warehouses','inventory.update'),
    ('inventory-disposal-orders','inventory.read'),('inventory-disposal-orders','inventory.create'),
    ('workshop-product-order','inventory.read'),('workshop-branch-requests','inventory.read'),('workshop-deliveries','inventory.read'),
    ('manufacturing-monitor','inventory.read'),('manufacturing-operations','inventory.read'),('manufacturing-batches','inventory.read'),
    ('producer-sales','sales.read'),('producer-accounts','sales.read'),
    ('customer-management','loyalty.read'),('customer-balances','loyalty.read'),
    ('customer-points','loyalty.read'),('customer-points','loyalty.stamp'),('customer-points','loyalty.redeem'),
    ('finance-warehouse-report','inventory.read'),('finance-warehouse-report','reports.read'),
    ('finance-treasuries','finance.read'),
    ('finance-journal','accounting.read'),('finance-journal','accounting.create'),
    ('finance-reports','accounting.read'),('finance-reports','reports.read'),
    ('finance-disbursements','finance.read'),('finance-disbursements','finance.create'),
    ('finance-receipts','finance.read'),('finance-receipts','finance.create'),
    ('finance-chart-of-accounts','accounting.read'),('finance-cost-centers','accounting.read')
  )
  SELECT jsonb_object_agg(k, jsonb_build_object('enabled', EXISTS (SELECT 1 FROM grants g WHERE g.key = k AND g.section = ANY (coalesce(p_sections, '{}')))))
  FROM unnest(employee_access_private.catalog()) AS k;
$$;

-- The account that approves an employee's actions: their direct manager's active staff account
CREATE FUNCTION aldeem_people_private.approver_for(p_employee uuid) RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO ''
AS $$
  SELECT m.user_id FROM public.erp_hr_employees e
  JOIN public.erp_hr_employees m ON m.cafe_id = e.cafe_id AND m.id = e.manager_id AND m.active AND m.user_id IS NOT NULL
  JOIN public.bf_staff s ON s.cafe_id = m.cafe_id AND s.user_id = m.user_id AND s.active
  WHERE e.cafe_id = aldeem_people_private.cafe() AND e.id = p_employee AND m.user_id IS DISTINCT FROM e.user_id
$$;

-- An employee's action permissions: the keys of their ticked pages, with the manager on every key that changes data
CREATE FUNCTION aldeem_people_private.employee_permissions(p_employee uuid) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO ''
AS $$
DECLARE e public.erp_hr_employees%ROWTYPE; sections text[]; base jsonb; approver uuid;
BEGIN
  SELECT * INTO e FROM public.erp_hr_employees WHERE cafe_id = aldeem_people_private.cafe() AND id = p_employee;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT coalesce(array_agg(value), '{}') INTO sections FROM jsonb_array_elements_text(CASE WHEN jsonb_typeof(e.payload->'sidebarSections') = 'array' THEN e.payload->'sidebarSections' ELSE '[]'::jsonb END);
  base := aldeem_people_private.section_permissions(sections);
  approver := aldeem_people_private.approver_for(p_employee);
  IF approver IS NULL THEN RETURN base; END IF;
  RETURN (SELECT jsonb_object_agg(k, CASE WHEN (v->>'enabled')::boolean AND k NOT LIKE '%.read' THEN v || jsonb_build_object('approverId', approver::text) ELSE v END)
          FROM jsonb_each(base) AS x(k, v));
END $$;

-- Write the employee's permissions onto their staff account; a changed policy invalidates pending approvals
CREATE FUNCTION aldeem_people_private.sync_staff(p_employee uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $$
DECLARE e public.erp_hr_employees%ROWTYPE; perms jsonb;
BEGIN
  SELECT * INTO e FROM public.erp_hr_employees WHERE cafe_id = aldeem_people_private.cafe() AND id = p_employee;
  IF NOT FOUND OR e.user_id IS NULL THEN RETURN; END IF;
  perms := aldeem_people_private.employee_permissions(p_employee);
  UPDATE public.bf_staff SET action_permissions = perms, action_permissions_revision = coalesce(action_permissions_revision, 0) + 1
  WHERE cafe_id = e.cafe_id AND user_id = e.user_id AND action_permissions IS DISTINCT FROM perms;
END $$;

-- ── Job level to role ──────────────────────────────────────────────────────────────────────────────────────
CREATE TABLE aldeem_people_private.level_roles (
  level_id uuid PRIMARY KEY REFERENCES public.erp_org_units(id) ON DELETE CASCADE,
  cafe_id uuid NOT NULL REFERENCES public.cafes(id) ON DELETE CASCADE,
  role_id uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (cafe_id, role_id) REFERENCES public.erp_roles(cafe_id, id) ON DELETE CASCADE
);
ALTER TABLE aldeem_people_private.level_roles ENABLE ROW LEVEL SECURITY;

-- The employee's role assignment follows their level. A manual assignment to another role is replaced only when
-- the level carries a role; moving to a level without one removes an assignment that a level had made.
CREATE FUNCTION aldeem_people_private.sync_level_role(p_employee uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $$
DECLARE e public.erp_hr_employees%ROWTYPE; mapped uuid; v_cur public.erp_role_assignments%ROWTYPE;
BEGIN
  SELECT * INTO e FROM public.erp_hr_employees WHERE cafe_id = aldeem_people_private.cafe() AND id = p_employee;
  IF NOT FOUND THEN RETURN; END IF;
  SELECT role_id INTO mapped FROM aldeem_people_private.level_roles WHERE level_id = e.level_id;
  SELECT * INTO v_cur FROM public.erp_role_assignments WHERE cafe_id = e.cafe_id AND employee_id = e.id FOR UPDATE;
  IF mapped IS NOT NULL THEN
    IF v_cur.id IS NULL THEN
      INSERT INTO public.erp_role_assignments (cafe_id, id, role_id, employee_id, revision) VALUES (e.cafe_id, gen_random_uuid(), mapped, e.id, 1);
    ELSIF v_cur.role_id <> mapped THEN
      UPDATE public.erp_role_assignments SET role_id = mapped, revision = revision + 1 WHERE cafe_id = e.cafe_id AND id = v_cur.id;
    END IF;
  ELSIF v_cur.id IS NOT NULL AND EXISTS (SELECT 1 FROM aldeem_people_private.level_roles WHERE cafe_id = e.cafe_id AND role_id = v_cur.role_id) THEN
    DELETE FROM public.erp_role_assignments WHERE cafe_id = e.cafe_id AND id = v_cur.id;
  END IF;
END $$;

-- Saving an employee keeps their role, their permissions and the approvals of the people they manage in step
CREATE FUNCTION aldeem_people_private.employee_changed() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $$
DECLARE report uuid;
BEGIN
  IF NEW.cafe_id <> aldeem_people_private.cafe() THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' OR NEW.level_id IS DISTINCT FROM OLD.level_id THEN PERFORM aldeem_people_private.sync_level_role(NEW.id); END IF;
  IF TG_OP = 'INSERT' OR NEW.manager_id IS DISTINCT FROM OLD.manager_id OR NEW.user_id IS DISTINCT FROM OLD.user_id
     OR NEW.payload->'sidebarSections' IS DISTINCT FROM OLD.payload->'sidebarSections' OR NEW.active IS DISTINCT FROM OLD.active THEN
    PERFORM aldeem_people_private.sync_staff(NEW.id);
  END IF;
  -- The people this employee manages now route to (or away from) their account
  IF TG_OP = 'UPDATE' AND (NEW.user_id IS DISTINCT FROM OLD.user_id OR NEW.active IS DISTINCT FROM OLD.active) THEN
    FOR report IN SELECT id FROM public.erp_hr_employees WHERE cafe_id = NEW.cafe_id AND manager_id = NEW.id LOOP
      PERFORM aldeem_people_private.sync_staff(report);
    END LOOP;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER aldeem_employee_changed AFTER INSERT OR UPDATE ON public.erp_hr_employees
  FOR EACH ROW EXECUTE FUNCTION aldeem_people_private.employee_changed();

CREATE FUNCTION public.aldeem_level_roles() RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO ''
AS $$
DECLARE c uuid := aldeem_people_private.assert_owner();
BEGIN
  RETURN jsonb_build_object(
    'links', coalesce((SELECT jsonb_object_agg(level_id, role_id) FROM aldeem_people_private.level_roles WHERE cafe_id = c), '{}'::jsonb),
    'roles', coalesce((SELECT jsonb_agg(jsonb_build_object('id', id, 'name', name, 'kind', kind, 'active', active) ORDER BY name) FROM public.erp_roles WHERE cafe_id = c), '[]'::jsonb));
END $$;

CREATE FUNCTION public.aldeem_level_role_set(p_level uuid, p_role uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $$
DECLARE c uuid := aldeem_people_private.assert_owner(); e uuid;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended(c::text, 67939));
  IF NOT EXISTS (SELECT 1 FROM public.erp_org_units WHERE cafe_id = c AND id = p_level AND kind = 'level') THEN RAISE EXCEPTION 'المستوى الوظيفي غير موجود'; END IF;
  IF p_role IS NULL THEN DELETE FROM aldeem_people_private.level_roles WHERE level_id = p_level;
  ELSE
    IF NOT EXISTS (SELECT 1 FROM public.erp_roles WHERE cafe_id = c AND id = p_role) THEN RAISE EXCEPTION 'الدور غير موجود'; END IF;
    INSERT INTO aldeem_people_private.level_roles (level_id, cafe_id, role_id) VALUES (p_level, c, p_role)
    ON CONFLICT (level_id) DO UPDATE SET role_id = excluded.role_id, updated_at = now();
  END IF;
  FOR e IN SELECT id FROM public.erp_hr_employees WHERE cafe_id = c AND level_id = p_level LOOP PERFORM aldeem_people_private.sync_level_role(e); END LOOP;
  PERFORM public.write_audit_log(c, 'aldeem_level_role', 'erp_org_units', p_level, jsonb_build_object('role_id', p_role));
  RETURN public.aldeem_level_roles();
END $$;

-- ── The employee's sign-in account ─────────────────────────────────────────────────────────────────────────
CREATE FUNCTION public.aldeem_employee_portal_grant(p_employee uuid, p_user uuid, p_role text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $$
DECLARE c uuid := aldeem_people_private.assert_owner(); e public.erp_hr_employees%ROWTYPE; u auth.users%ROWTYPE; v_name text; v_phone text;
BEGIN
  PERFORM 1 FROM public.cafes WHERE id = c FOR UPDATE;
  SELECT * INTO e FROM public.erp_hr_employees WHERE cafe_id = c AND id = p_employee FOR UPDATE;
  IF NOT FOUND OR NOT e.active THEN RAISE EXCEPTION 'الموظف غير نشط أو غير موجود'; END IF;
  IF p_role IS NULL OR p_role NOT IN ('manager','accountant','warehouse','auditor','cashier') THEN RAISE EXCEPTION 'اختر دور الموظف في المالية'; END IF;
  IF e.user_id IS NOT NULL AND e.user_id <> p_user THEN RAISE EXCEPTION 'للموظف حساب دخول آخر'; END IF;
  v_phone := brand_phone_private.staff_normalize(c, coalesce(e.payload->>'mobile', ''));
  SELECT * INTO u FROM auth.users WHERE id = p_user FOR UPDATE;
  IF NOT FOUND OR u.deleted_at IS NOT NULL OR (u.banned_until IS NOT NULL AND u.banned_until > now()) OR u.phone_confirmed_at IS NULL
     OR v_phone IS NULL OR regexp_replace(coalesce(u.phone, ''), '^\+', '') <> v_phone
     OR u.raw_app_meta_data->'aldeem_employee' IS DISTINCT FROM 'true'::jsonb
     OR u.raw_app_meta_data->'finance_phone_staff' IS DISTINCT FROM 'true'::jsonb
     OR u.raw_app_meta_data->>'finance_cafe_id' IS DISTINCT FROM c::text
     OR NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = p_user AND status = 'active' AND role = 'customer') THEN
    RAISE EXCEPTION 'حساب الدخول لا يطابق جوال الموظف' USING ERRCODE = '42501';
  END IF;
  IF EXISTS (SELECT 1 FROM public.bf_staff WHERE user_id = p_user AND cafe_id <> c) THEN RAISE EXCEPTION 'الجوال مرتبط بفريق علامة أخرى' USING ERRCODE = '23505'; END IF;
  v_name := left(btrim(concat_ws(' ', e.first_name, e.payload->>'middleName', e.last_name)), 100);
  IF length(v_name) < 2 THEN v_name := 'موظف ' || e.code; END IF;
  INSERT INTO public.bf_staff (cafe_id, user_id, name, role, active, pos_permissions) VALUES (c, p_user, v_name, p_role, true, '{}'::jsonb)
  ON CONFLICT (cafe_id, user_id) DO UPDATE SET name = excluded.name, role = excluded.role, active = true;
  UPDATE public.erp_hr_employees SET user_id = p_user, payload = payload || jsonb_build_object('userId', p_user::text), revision = revision + 1, updated_at = now()
  WHERE cafe_id = c AND id = p_employee;
  PERFORM aldeem_people_private.sync_staff(p_employee);
  PERFORM public.write_audit_log(c, 'aldeem_employee_portal_grant', 'erp_hr_employees', p_employee, jsonb_build_object('role', p_role));
  RETURN jsonb_build_object('employeeId', p_employee, 'userId', p_user, 'role', p_role);
END $$;

CREATE FUNCTION public.aldeem_employee_portal_revoke(p_employee uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $$
DECLARE c uuid := aldeem_people_private.assert_owner(); e public.erp_hr_employees%ROWTYPE;
BEGIN
  SELECT * INTO e FROM public.erp_hr_employees WHERE cafe_id = c AND id = p_employee FOR UPDATE;
  IF NOT FOUND OR e.user_id IS NULL THEN RAISE EXCEPTION 'لا يوجد دخول مفعّل لهذا الموظف'; END IF;
  UPDATE public.bf_staff SET active = false WHERE cafe_id = c AND user_id = e.user_id;
  PERFORM public.write_audit_log(c, 'aldeem_employee_portal_revoke', 'erp_hr_employees', p_employee, '{}'::jsonb);
  RETURN jsonb_build_object('employeeId', p_employee, 'active', false);
END $$;

CREATE FUNCTION public.aldeem_employee_portal_state() RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO ''
AS $$
DECLARE c uuid := aldeem_people_private.assert_owner();
BEGIN
  RETURN coalesce((SELECT jsonb_object_agg(e.id, jsonb_build_object('userId', e.user_id, 'active', coalesce(s.active, false), 'role', s.role,
      'approverId', aldeem_people_private.approver_for(e.id)))
    FROM public.erp_hr_employees e LEFT JOIN public.bf_staff s ON s.cafe_id = e.cafe_id AND s.user_id = e.user_id
    WHERE e.cafe_id = c), '{}'::jsonb);
END $$;

-- What the signed-in employee's own page shows about them
CREATE FUNCTION public.aldeem_employee_self() RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO ''
AS $$
DECLARE c uuid := aldeem_people_private.cafe(); e public.erp_hr_employees%ROWTYPE; s public.bf_staff%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL THEN RETURN NULL; END IF;
  SELECT * INTO s FROM public.bf_staff WHERE cafe_id = c AND user_id = auth.uid() AND active;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT * INTO e FROM public.erp_hr_employees WHERE cafe_id = c AND user_id = auth.uid() AND active;
  IF NOT FOUND THEN RETURN NULL; END IF;
  RETURN jsonb_build_object(
    'employee', erp_hr_private.employee(c, e.id),
    'role', s.role,
    'department', (SELECT name FROM public.erp_org_units WHERE id = e.department_id),
    'designation', (SELECT name FROM public.erp_org_units WHERE id = e.designation_id),
    'branch', (SELECT name FROM public.branches WHERE id = e.branch_id),
    'manager', (SELECT concat_ws(' ', m.first_name, m.last_name) FROM public.erp_hr_employees m WHERE m.cafe_id = c AND m.id = e.manager_id),
    'approverActive', aldeem_people_private.approver_for(e.id) IS NOT NULL,
    'reports', (SELECT count(*) FROM public.erp_hr_employees r WHERE r.cafe_id = c AND r.manager_id = e.id AND r.active));
END $$;

-- ── Sign-in code ───────────────────────────────────────────────────────────────────────────────────────────
ALTER TABLE public.customer_phone_otp_requests DROP CONSTRAINT customer_phone_otp_requests_purpose_check;
ALTER TABLE public.customer_phone_otp_requests ADD CONSTRAINT customer_phone_otp_requests_purpose_check
  CHECK (purpose = ANY (ARRAY['customer_signup'::text, 'customer_login'::text, 'finance_cashier_login'::text, 'aldeem_employee_login'::text]));
ALTER TABLE public.customer_phone_otp_requests ADD CONSTRAINT customer_phone_otp_requests_employee_ip_check
  CHECK (purpose <> 'aldeem_employee_login' OR (finance_ip_hash IS NOT NULL AND finance_ip_hash ~ '^[a-f0-9]{64}$'));

-- A phone that may receive an Aldeem employee code: one confirmed account, an active employee, an active staff row
CREATE FUNCTION public.aldeem_employee_phone_enabled(p_phone text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO ''
AS $$
  SELECT coalesce(brand_phone_private.valid_mobile(p_phone), false)
  AND (SELECT count(*) = 1 FROM auth.users WHERE phone IN (p_phone, '+' || p_phone))
  AND EXISTS (
    SELECT 1 FROM auth.users u
    JOIN public.profiles p ON p.id = u.id AND p.role = 'customer' AND p.status = 'active'
    JOIN public.bf_staff s ON s.user_id = u.id AND s.cafe_id = aldeem_people_private.cafe() AND s.active
    JOIN public.erp_hr_employees e ON e.cafe_id = s.cafe_id AND e.user_id = u.id AND e.active
    JOIN public.cafes c ON c.id = s.cafe_id AND c.deleted_at IS NULL AND c.status IN ('active', 'published')
    WHERE brand_phone_private.staff_canonical(c.id, p_phone) AND u.phone IN (p_phone, '+' || p_phone) AND u.phone_confirmed_at IS NOT NULL
      AND u.deleted_at IS NULL AND (u.banned_until IS NULL OR u.banned_until <= now())
      AND u.raw_app_meta_data->'aldeem_employee' = 'true'::jsonb
      AND platform_access_private.service_enabled(c.id, 'finance'));
$$;

CREATE FUNCTION public.begin_aldeem_employee_otp_request(p_phone_normalized text, p_provider_instance text, p_ip_hash text, p_global_daily_limit integer DEFAULT 20)
RETURNS TABLE(request_id uuid, result text, retry_after_seconds integer) LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $$
DECLARE c uuid := aldeem_people_private.cafe(); v_request uuid; v_latest timestamptz; v_count integer; v_seen boolean;
BEGIN
  IF p_phone_normalized IS NULL OR NOT brand_phone_private.valid_mobile(p_phone_normalized)
     OR p_provider_instance IS NULL OR length(p_provider_instance) NOT BETWEEN 1 AND 200
     OR p_ip_hash IS NULL OR p_ip_hash !~ '^[a-f0-9]{64}$' OR p_global_daily_limit IS NULL OR p_global_daily_limit < 1
     OR NOT public.aldeem_employee_phone_enabled(p_phone_normalized) THEN
    RETURN QUERY SELECT NULL::uuid, 'unavailable'::text, NULL::integer; RETURN;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('aldeem-employee-otp-phone:' || p_phone_normalized, 0));
  PERFORM pg_advisory_xact_lock(hashtextextended('aldeem-employee-otp-ip:' || p_ip_hash, 0));
  PERFORM pg_advisory_xact_lock(hashtextextended('customer-phone-otp-global:' || p_provider_instance, 0));
  SELECT max(r.created_at) INTO v_latest FROM public.customer_phone_otp_requests r WHERE r.purpose = 'aldeem_employee_login' AND r.phone_normalized = p_phone_normalized;
  IF v_latest > now() - interval '60 seconds' THEN
    RETURN QUERY SELECT NULL::uuid, 'cooldown'::text, greatest(1, ceil(extract(epoch FROM v_latest + interval '60 seconds' - now()))::integer); RETURN;
  END IF;
  SELECT count(*) INTO v_count FROM public.customer_phone_otp_requests r WHERE r.purpose = 'aldeem_employee_login' AND r.phone_normalized = p_phone_normalized AND r.created_at >= now() - interval '1 hour';
  IF v_count >= 3 THEN RETURN QUERY SELECT NULL::uuid, 'hourly_limit'::text, NULL::integer; RETURN; END IF;
  SELECT count(*) INTO v_count FROM public.customer_phone_otp_requests r WHERE r.purpose = 'aldeem_employee_login' AND r.finance_ip_hash = p_ip_hash AND r.created_at >= now() - interval '1 hour';
  IF v_count >= 20 THEN RETURN QUERY SELECT NULL::uuid, 'hourly_limit'::text, NULL::integer; RETURN; END IF;
  SELECT count(*) INTO v_count FROM public.customer_phone_otp_requests r WHERE r.purpose = 'aldeem_employee_login' AND r.phone_normalized = p_phone_normalized AND r.created_at >= now() - interval '24 hours';
  IF v_count >= 6 THEN RETURN QUERY SELECT NULL::uuid, 'daily_limit'::text, NULL::integer; RETURN; END IF;
  SELECT EXISTS (SELECT 1 FROM public.customer_phone_otp_requests r WHERE r.provider_instance = p_provider_instance AND r.phone_normalized = p_phone_normalized
    AND r.status IN ('pending', 'accepted') AND r.created_at >= date_trunc('day', now())) INTO v_seen;
  SELECT count(DISTINCT r.phone_normalized) INTO v_count FROM public.customer_phone_otp_requests r
  WHERE r.provider_instance = p_provider_instance AND r.status IN ('pending', 'accepted') AND r.created_at >= date_trunc('day', now());
  IF NOT v_seen AND v_count >= p_global_daily_limit THEN RETURN QUERY SELECT NULL::uuid, 'global_limit'::text, NULL::integer; RETURN; END IF;
  -- Another sign-in already waits for this phone: answering both would make the code's sender ambiguous
  IF EXISTS (SELECT 1 FROM public.customer_phone_otp_requests r WHERE r.phone_normalized = p_phone_normalized AND r.provider_instance = p_provider_instance
    AND r.status = 'pending' AND r.provider_dispatched_at IS NULL AND r.created_at > now() - interval '2 minutes') THEN
    RETURN QUERY SELECT NULL::uuid, 'cooldown'::text, 60; RETURN;
  END IF;
  INSERT INTO public.customer_phone_otp_requests (cafe_id, phone_normalized, purpose, provider_instance, finance_ip_hash)
  VALUES (c, p_phone_normalized, 'aldeem_employee_login', p_provider_instance, p_ip_hash) RETURNING id INTO v_request;
  RETURN QUERY SELECT v_request, 'created'::text, 60;
END $$;

CREATE FUNCTION public.complete_aldeem_employee_otp_request(p_request_id uuid, p_accepted boolean) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $$
BEGIN
  UPDATE public.customer_phone_otp_requests
  SET status = CASE WHEN p_accepted OR provider_dispatched_at IS NOT NULL THEN 'accepted' ELSE 'failed' END, completed_at = now()
  WHERE id = p_request_id AND purpose = 'aldeem_employee_login' AND status = 'pending';
END $$;

-- The code hook admits the new purpose for the Aldeem team only
DO $claim$
DECLARE src text := pg_get_functiondef('phone_otp_delivery_private.claim_admission(text,text)'::regprocedure);
  a text := 'CASE WHEN r.purpose=''finance_cashier_login'' THEN brand_phone_private.staff_canonical(c.id,p_phone_normalized)';
  b text := '     WHERE s.cafe_id=c.id AND s.role=''cashier'' AND s.active AND u.phone IN(p_phone_normalized,''+''||p_phone_normalized)))';
BEGIN
  IF (length(src) - length(replace(src, a, ''))) / length(a) <> 1 OR (length(src) - length(replace(src, b, ''))) / length(b) <> 1 THEN
    RAISE EXCEPTION 'claim_admission anchors not found';
  END IF;
  src := replace(src, a, 'CASE WHEN r.purpose IN(''finance_cashier_login'',''aldeem_employee_login'') THEN brand_phone_private.staff_canonical(c.id,p_phone_normalized)');
  src := replace(src, b, b || E'\n   OR\n   (r.purpose=''aldeem_employee_login'' AND r.finance_ip_hash IS NOT NULL AND c.id=aldeem_people_private.cafe() AND c.status IN(''active'',''published'')\n    AND platform_access_private.service_enabled(c.id,''finance'') AND public.aldeem_employee_phone_enabled(p_phone_normalized))');
  EXECUTE src;
END $claim$;

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA aldeem_people_private FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON ALL TABLES IN SCHEMA aldeem_people_private FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.aldeem_level_roles(), public.aldeem_level_role_set(uuid, uuid), public.aldeem_employee_portal_grant(uuid, uuid, text),
  public.aldeem_employee_portal_revoke(uuid), public.aldeem_employee_portal_state(), public.aldeem_employee_self(),
  public.aldeem_employee_phone_enabled(text), public.begin_aldeem_employee_otp_request(text, text, text, integer),
  public.complete_aldeem_employee_otp_request(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.aldeem_level_roles(), public.aldeem_level_role_set(uuid, uuid), public.aldeem_employee_portal_grant(uuid, uuid, text),
  public.aldeem_employee_portal_revoke(uuid), public.aldeem_employee_portal_state(), public.aldeem_employee_self() TO authenticated;
REVOKE ALL ON FUNCTION public.aldeem_employee_phone_enabled(text), public.begin_aldeem_employee_otp_request(text, text, text, integer),
  public.complete_aldeem_employee_otp_request(uuid, boolean) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.aldeem_employee_phone_enabled(text), public.begin_aldeem_employee_otp_request(text, text, text, integer),
  public.complete_aldeem_employee_otp_request(uuid, boolean) TO service_role;
COMMIT;
