-- User report 2026-12-07 (خيال الديم): saving an employee's buttons from the platform administrator's maintenance entry was refused
-- with «لا يمكنك منح أزرار لا تملكها», though that entry shows the owner's screen. An active platform administrator now grants
-- buttons like the owner in these two checks. Nothing else changes
CREATE OR REPLACE FUNCTION aldeem_people_private.within_own(c uuid, p jsonb)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT (public.is_platform_admin() OR EXISTS (SELECT 1 FROM public.cafes WHERE id = c AND owner_user_id = auth.uid())) OR NOT EXISTS (
    SELECT 1 FROM jsonb_each(aldeem_people_private.clean_actions(p)) x(k, list), jsonb_array_elements_text(list) v
    WHERE NOT EXISTS (SELECT 1 FROM public.erp_hr_employees e CROSS JOIN LATERAL aldeem_people_private.employee_actions(e.id) t
      WHERE e.cafe_id = c AND e.user_id = auth.uid() AND e.active AND t.section = k AND t.action = v));
$function$;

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
  RETURN result;
END $function$;

