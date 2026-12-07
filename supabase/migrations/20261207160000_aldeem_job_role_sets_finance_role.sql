-- User report 2026-12-07 (خيال الديم): an employee with the job role «محاسب» and its buttons ticked was refused the sales
-- invoice because his sign-in was granted as «عرض ومتابعة». The job role's finance role now decides it, on saving his
-- buttons and on granting his sign-in. Abu Mustafa's sign-in is corrected to the role of his job
CREATE OR REPLACE FUNCTION public.aldeem_employee_portal_grant(p_employee uuid, p_user uuid, p_role text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE c uuid := aldeem_people_private.assert_owner(); e public.erp_hr_employees%ROWTYPE; u auth.users%ROWTYPE; v_name text; v_phone text;
BEGIN
  PERFORM 1 FROM public.cafes WHERE id = c FOR UPDATE;
  SELECT * INTO e FROM public.erp_hr_employees WHERE cafe_id = c AND id = p_employee FOR UPDATE;
  IF NOT FOUND OR NOT e.active THEN RAISE EXCEPTION 'الموظف غير نشط أو غير موجود'; END IF;
  IF p_role IS NULL OR p_role NOT IN ('manager','accountant','warehouse','auditor','cashier') THEN RAISE EXCEPTION 'اختر دور الموظف في المالية'; END IF;
  IF e.user_id IS NOT NULL AND e.user_id <> p_user THEN RAISE EXCEPTION 'للموظف حساب دخول آخر'; END IF;
  v_phone := brand_phone_private.staff_normalize(c, coalesce(e.payload->>'mobile', ''));
  SELECT * INTO u FROM auth.users WHERE id = p_user FOR UPDATE;
  IF NOT FOUND OR u.deleted_at IS NOT NULL OR (u.banned_until IS NOT NULL AND u.banned_until > now())
     OR u.raw_app_meta_data->'aldeem_employee' IS DISTINCT FROM 'true'::jsonb
     OR u.raw_app_meta_data->>'finance_cafe_id' IS DISTINCT FROM c::text
     OR NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = p_user AND status = 'active' AND role = 'customer')
     -- a phone sign-in matching the employee's mobile, or an email sign-in the owner created for this employee
     OR NOT ((u.phone_confirmed_at IS NOT NULL AND v_phone IS NOT NULL AND regexp_replace(coalesce(u.phone, ''), '^\+', '') = v_phone
              AND u.raw_app_meta_data->'finance_phone_staff' IS NOT DISTINCT FROM 'true'::jsonb)
          OR (u.email IS NOT NULL AND u.email_confirmed_at IS NOT NULL
              AND u.raw_app_meta_data->'finance_staff_provisioned' IS NOT DISTINCT FROM 'true'::jsonb)) THEN
    RAISE EXCEPTION 'حساب الدخول لا يطابق جوال الموظف' USING ERRCODE = '42501';
  END IF;
  IF EXISTS (SELECT 1 FROM public.bf_staff WHERE user_id = p_user AND cafe_id <> c) THEN RAISE EXCEPTION 'الجوال مرتبط بفريق علامة أخرى' USING ERRCODE = '23505'; END IF;
  -- An employee with a job role signs in with that role's finance role, whatever card was picked
  SELECT coalesce(r.portal_role, p_role) INTO p_role FROM (SELECT 1) x LEFT JOIN aldeem_people_private.job_roles r
    ON r.cafe_id = c AND r.id::text = e.payload->>'jobRoleId' AND r.active AND r.portal_role IN ('manager','accountant','warehouse','auditor','cashier');
  v_name := left(btrim(concat_ws(' ', e.first_name, e.payload->>'middleName', e.last_name)), 100);
  IF length(v_name) < 2 THEN v_name := 'موظف ' || e.code; END IF;
  INSERT INTO public.bf_staff (cafe_id, user_id, name, role, active, pos_permissions) VALUES (c, p_user, v_name, p_role, true, '{}'::jsonb)
  ON CONFLICT (cafe_id, user_id) DO UPDATE SET name = excluded.name, role = excluded.role, active = true;
  UPDATE public.erp_hr_employees SET user_id = p_user, payload = payload || jsonb_build_object('userId', p_user::text), revision = revision + 1, updated_at = now()
  WHERE cafe_id = c AND id = p_employee;
  PERFORM aldeem_people_private.sync_staff(p_employee);
  PERFORM public.write_audit_log(c, 'aldeem_employee_portal_grant', 'erp_hr_employees', p_employee, jsonb_build_object('role', p_role));
  RETURN jsonb_build_object('employeeId', p_employee, 'userId', p_user, 'role', p_role);
END $function$;

CREATE OR REPLACE FUNCTION public.aldeem_employee_access_save(p_employee uuid, p_role uuid, p_actions jsonb, p_revision integer)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE c uuid := aldeem_people_private.cafe(); e public.erp_hr_employees%ROWTYPE; acts jsonb := aldeem_people_private.clean_actions(p_actions);
  owner boolean := (public.is_platform_admin() OR EXISTS (SELECT 1 FROM public.cafes WHERE id = c AND owner_user_id = auth.uid())); role_acts jsonb := '{}'::jsonb; result int;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'طلب غير صالح'; END IF;
  SELECT * INTO e FROM public.erp_hr_employees WHERE cafe_id = c AND id = p_employee FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'الموظف غير موجود'; END IF;
  IF e.revision IS DISTINCT FROM p_revision THEN
    IF aldeem_people_private.clean_actions(coalesce(e.payload->'pageActions', '{}'::jsonb)) = acts AND (e.payload->>'jobRoleId') IS NOT DISTINCT FROM p_role::text THEN RETURN e.revision; END IF;
    RAISE EXCEPTION 'تغير ملف الموظف أعد فتحه' USING ERRCODE = '40001';
  END IF;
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
  -- The job role carries the finance role (محاسب = accountant): his sign-in follows it so the finance pages open as ticked
  IF p_role IS NOT NULL AND e.user_id IS NOT NULL THEN
    UPDATE public.bf_staff s SET role = r.portal_role FROM aldeem_people_private.job_roles r
    WHERE r.cafe_id = c AND r.id = p_role AND r.portal_role IN ('manager','accountant','warehouse','auditor','cashier')
      AND s.cafe_id = c AND s.user_id = e.user_id AND s.role IS DISTINCT FROM r.portal_role;
  END IF;
  RETURN result;
END $function$;
