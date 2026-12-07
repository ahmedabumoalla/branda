-- User report 2026-12-07 (خيال الديم): the owner opened the permissions of the employee linked to his own login and the page
-- refused as if the employee were editing himself. aldeem_employee_access_save already lets the owner through; the read side
-- now marks self only when the caller is not the brand owner. Nothing else in the function changes
CREATE OR REPLACE FUNCTION public.aldeem_employee_page_access(p_employee uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE c uuid := aldeem_people_private.cafe(); e public.erp_hr_employees%ROWTYPE; r aldeem_people_private.job_roles; lr aldeem_people_private.job_roles;
BEGIN
  IF auth.uid() IS NULL OR NOT aldeem_people_private.may_roles(c, 'view') THEN RAISE EXCEPTION 'لا تملك صلاحية الأدوار الوظيفية' USING ERRCODE = '42501'; END IF;
  SELECT * INTO e FROM public.erp_hr_employees WHERE cafe_id = c AND id = p_employee;
  IF NOT FOUND THEN RAISE EXCEPTION 'الموظف غير موجود'; END IF;
  SELECT * INTO r FROM aldeem_people_private.job_roles WHERE cafe_id = c AND id::text = e.payload->>'jobRoleId';
  SELECT j.* INTO lr FROM aldeem_people_private.level_job_roles l JOIN aldeem_people_private.job_roles j ON j.cafe_id = l.cafe_id AND j.id = l.job_role_id AND j.active
    WHERE l.cafe_id = c AND l.level_id = e.level_id;
  RETURN jsonb_build_object(
    'actions', aldeem_people_private.clean_actions(CASE WHEN jsonb_typeof(e.payload->'pageActions') = 'object' THEN e.payload->'pageActions'
      ELSE (SELECT coalesce(jsonb_object_agg(s, jsonb_build_array('view')), '{}'::jsonb) FROM jsonb_array_elements_text(CASE WHEN jsonb_typeof(e.payload->'sidebarSections') = 'array' THEN e.payload->'sidebarSections' ELSE '[]'::jsonb END) s) END),
    'role', CASE WHEN r.id IS NULL THEN NULL ELSE jsonb_build_object('id', r.id, 'name', r.name, 'actions', r.page_actions, 'active', r.active, 'portalRole', r.portal_role) END,
    'revision', e.revision, 'self', e.user_id IS NOT DISTINCT FROM auth.uid() AND NOT EXISTS (SELECT 1 FROM public.cafes WHERE id = c AND owner_user_id = auth.uid()),
    'capped', '[]'::jsonb,
    'levelRole', lr.name,
    'levelRoleActions', CASE WHEN lr.id IS NULL THEN NULL ELSE lr.page_actions END);
END $function$;
