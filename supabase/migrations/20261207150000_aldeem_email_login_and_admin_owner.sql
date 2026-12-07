-- User report 2026-12-07 (خيال الديم): the email and password sign-in for an employee never completed on production, the
-- grant accepted phone sign-ins only, and the platform administrator's maintenance entry was refused as not the owner.
-- assert_owner now admits an active platform administrator, and the portal grant accepts an email sign-in created for this
-- employee by the owner screen. Every other condition stays as it was
CREATE OR REPLACE FUNCTION aldeem_people_private.assert_owner()
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE c uuid := aldeem_people_private.cafe();
BEGIN
  IF auth.uid() IS NULL OR NOT (public.is_platform_admin() OR (brand_finance_private.role_for(c) = 'owner'
     AND EXISTS (SELECT 1 FROM public.cafes WHERE id = c AND owner_user_id = auth.uid()))) THEN
    RAISE EXCEPTION 'هذه الإعدادات متاحة لمالك حساب الديم' USING ERRCODE = '42501';
  END IF;
  RETURN c;
END $function$;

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
