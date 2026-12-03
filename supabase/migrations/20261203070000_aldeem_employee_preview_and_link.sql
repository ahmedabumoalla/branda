-- Aldeem employee access, two owner tools (2026-12-03, on the user's request)
-- 1. aldeem_employee_preview(employee): the owner sees an employee's own page as it appears to them (their pages,
--    role, manager). Read only, owner only.
-- 2. aldeem_employee_link_candidate(employee): when the employee's mobile already belongs to a Branda account,
--    it may be used for the employee's sign-in only when it is a plain customer account: active, confirmed, owning
--    no brand, on no team, not an administrator. Returns that account's id, or null. Owner only, read only.
BEGIN;

CREATE FUNCTION public.aldeem_employee_preview(p_employee uuid) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO ''
AS $$
DECLARE c uuid := aldeem_people_private.assert_owner(); e public.erp_hr_employees%ROWTYPE; s public.bf_staff%ROWTYPE;
BEGIN
  SELECT * INTO e FROM public.erp_hr_employees WHERE cafe_id = c AND id = p_employee;
  IF NOT FOUND THEN RAISE EXCEPTION 'الموظف غير موجود'; END IF;
  SELECT * INTO s FROM public.bf_staff WHERE cafe_id = c AND user_id = e.user_id;
  RETURN jsonb_build_object(
    'employee', erp_hr_private.employee(c, e.id),
    'role', coalesce(s.role, 'auditor'),
    'loginActive', coalesce(s.active, false),
    'department', (SELECT name FROM public.erp_org_units WHERE id = e.department_id),
    'designation', (SELECT name FROM public.erp_org_units WHERE id = e.designation_id),
    'branch', (SELECT name FROM public.branches WHERE id = e.branch_id),
    'manager', (SELECT concat_ws(' ', m.first_name, m.last_name) FROM public.erp_hr_employees m WHERE m.cafe_id = c AND m.id = e.manager_id),
    'approverActive', aldeem_people_private.approver_for(e.id) IS NOT NULL,
    'reports', (SELECT count(*) FROM public.erp_hr_employees r WHERE r.cafe_id = c AND r.manager_id = e.id AND r.active));
END $$;

CREATE FUNCTION public.aldeem_employee_link_candidate(p_employee uuid) RETURNS uuid LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO ''
AS $$
DECLARE c uuid := aldeem_people_private.assert_owner(); v_phone text; found uuid;
BEGIN
  SELECT brand_phone_private.staff_normalize(c, coalesce(e.payload->>'mobile', '')) INTO v_phone FROM public.erp_hr_employees e WHERE e.cafe_id = c AND e.id = p_employee AND e.active;
  IF v_phone IS NULL THEN RETURN NULL; END IF;
  SELECT u.id INTO found FROM auth.users u JOIN public.profiles p ON p.id = u.id
  WHERE u.phone IN (v_phone, '+' || v_phone) AND u.phone_confirmed_at IS NOT NULL AND u.deleted_at IS NULL AND (u.banned_until IS NULL OR u.banned_until <= now())
    AND p.role = 'customer' AND p.status = 'active'
    AND NOT EXISTS (SELECT 1 FROM public.cafes x WHERE x.owner_user_id = u.id AND x.deleted_at IS NULL)
    AND NOT EXISTS (SELECT 1 FROM public.bf_staff x WHERE x.user_id = u.id AND x.cafe_id <> c)
    AND NOT EXISTS (SELECT 1 FROM public.cafe_members x WHERE x.user_id = u.id)
    AND NOT EXISTS (SELECT 1 FROM public.erp_hr_employees x WHERE x.user_id = u.id AND NOT (x.cafe_id = c AND x.id = p_employee));
  RETURN found;
END $$;

REVOKE ALL ON FUNCTION public.aldeem_employee_preview(uuid), public.aldeem_employee_link_candidate(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.aldeem_employee_preview(uuid), public.aldeem_employee_link_candidate(uuid) TO authenticated;
COMMIT;
