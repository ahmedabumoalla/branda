-- Lean reads for the Aldeem people pages (2026-12-03). The user's standing rule: a page loads only what it shows.
-- The existing snapshots carry every item, account, document and the employees' full records; these return the
-- columns the branch cards, organization cards and employee register display, with the same authorization and the
-- same branch scope as the snapshots they replace. Read only; nothing is written.
BEGIN;

CREATE FUNCTION public.aldeem_branch_directory() RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO ''
AS $$
DECLARE c uuid := aldeem_people_private.cafe(); role text; manage boolean;
BEGIN
  role := erp_branch_private.authorize(c); manage := role IN ('owner', 'manager');
  RETURN erp_access_private.mask_snapshot(c, 'branches', jsonb_build_object(
    'branches', coalesce((SELECT jsonb_agg(jsonb_build_object('id', b.id, 'name', b.name, 'address', b.address, 'city', b.city, 'phone', b.phone,
        'lat', b.lat, 'lng', b.lng, 'hours', b.hours, 'active', b.active, 'is_primary', b.is_primary, 'erp_revision', b.erp_revision,
        'details', jsonb_build_object('code', d.code, 'email', d.email, 'tax_number', d.tax_number, 'registration', d.registration, 'note', d.note)) ORDER BY b.is_primary DESC, b.name)
      FROM public.branches b LEFT JOIN public.erp_branch_details d ON d.id = b.id AND d.cafe_id = b.cafe_id
      WHERE b.cafe_id = c AND b.deleted_at IS NULL AND (manage OR erp_branch_private.branch_allowed(c, b.id))), '[]'::jsonb),
    'team', coalesce((SELECT jsonb_object_agg(branch_id, jsonb_build_object('count', n, 'names', names)) FROM (
        SELECT e.branch_id, count(*) AS n, (array_agg(concat_ws(' ', e.first_name, e.last_name) ORDER BY e.first_name))[1:5] AS names
        FROM public.erp_hr_employees e WHERE e.cafe_id = c AND e.active AND e.branch_id IS NOT NULL GROUP BY e.branch_id) t), '{}'::jsonb),
    'canWrite', manage));
END $$;

CREATE FUNCTION public.aldeem_org_directory(p_kind text) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO ''
AS $$
DECLARE c uuid := aldeem_people_private.cafe(); field text;
BEGIN
  IF p_kind NOT IN ('department', 'designation', 'level', 'type') THEN RAISE EXCEPTION 'نوع غير صالح'; END IF;
  PERFORM erp_access_private.assert_allowed(c, 'organization', 'read');
  RETURN erp_access_private.mask_snapshot(c, 'organization', jsonb_build_object(
    'units', coalesce((SELECT jsonb_agg(jsonb_build_object('id', u.id, 'kind', u.kind, 'name', u.name, 'abbreviation', u.abbreviation, 'description', u.description,
        'active', u.active, 'parent_id', u.parent_id, 'manager_ids', u.manager_ids, 'revision', u.revision,
        'members', (SELECT count(*) FROM public.erp_hr_employees e WHERE e.cafe_id = c AND e.active AND CASE p_kind WHEN 'department' THEN e.department_id WHEN 'designation' THEN e.designation_id WHEN 'level' THEN e.level_id ELSE e.type_id END = u.id),
        'names', (SELECT coalesce((array_agg(concat_ws(' ', e.first_name, e.last_name) ORDER BY e.first_name))[1:5], '{}') FROM public.erp_hr_employees e WHERE e.cafe_id = c AND e.active AND CASE p_kind WHEN 'department' THEN e.department_id WHEN 'designation' THEN e.designation_id WHEN 'level' THEN e.level_id ELSE e.type_id END = u.id),
        'heads', CASE WHEN p_kind = 'department' THEN (SELECT coalesce(array_agg(DISTINCT x), '{}') FROM (
            SELECT s.name AS x FROM public.bf_staff s WHERE s.cafe_id = c AND s.user_id = ANY (u.manager_ids)
            UNION SELECT concat_ws(' ', e.first_name, e.last_name) FROM public.erp_hr_employees e WHERE e.cafe_id = c AND e.active AND e.department_id = u.id AND e.manager_id IS NULL) h) ELSE '{}' END
      ) ORDER BY u.active DESC, u.name) FROM public.erp_org_units u WHERE u.cafe_id = c AND u.kind = p_kind), '[]'::jsonb),
    'departments', CASE WHEN p_kind IN ('department', 'designation') THEN coalesce((SELECT jsonb_agg(jsonb_build_object('id', id, 'name', name, 'active', active) ORDER BY name) FROM public.erp_org_units WHERE cafe_id = c AND kind = 'department'), '[]'::jsonb) ELSE '[]'::jsonb END,
    'staff', CASE WHEN p_kind = 'department' THEN coalesce((SELECT jsonb_agg(jsonb_build_object('id', user_id, 'name', name) ORDER BY name) FROM public.bf_staff WHERE cafe_id = c AND active), '[]'::jsonb) ELSE '[]'::jsonb END,
    'canWrite', brand_finance_private.role_for(c) = 'owner' OR erp_access_private.allowed(c, 'organization', 'update')));
END $$;

-- The register: the columns of the table only. A profile, its documents and its edit data load when it is opened
CREATE FUNCTION public.aldeem_employee_register(p_filter jsonb DEFAULT '{}'::jsonb) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO ''
AS $$
DECLARE c uuid := aldeem_people_private.cafe(); q text := coalesce(p_filter->>'query', ''); p integer := coalesce((p_filter->>'page')::integer, 1);
  status text := coalesce(p_filter->>'status', ''); kind text := coalesce(p_filter->>'kind', ''); owner boolean; answer jsonb;
BEGIN
  PERFORM erp_access_private.assert_allowed(c, 'hr', 'read');
  PERFORM erp_hr_private.authorize(c);
  IF p NOT BETWEEN 1 AND 100000 OR length(q) > 120 OR status NOT IN ('', 'active', 'inactive') OR kind NOT IN ('', 'user', 'employee') THEN RAISE EXCEPTION 'مرشحات الموظفين غير صالحة'; END IF;
  owner := brand_finance_private.role_for(c) = 'owner';
  WITH matching AS MATERIALIZED (
    SELECT * FROM erp_branch_private.erp_hr_employees e WHERE e.cafe_id = c
      AND (q = '' OR lower(e.code || ' ' || e.first_name || ' ' || e.last_name || ' ' || coalesce(e.payload->>'email', '') || ' ' || coalesce(e.payload->>'mobile', '')) LIKE '%' || lower(q) || '%')
      AND (status = '' OR e.active = (status = 'active')) AND (kind = '' OR (e.user_id IS NULL) = (kind = 'employee'))),
  page AS (SELECT * FROM matching ORDER BY first_name, last_name, id LIMIT 50 OFFSET (p - 1) * 50)
  SELECT jsonb_build_object('total', (SELECT count(*) FROM matching),
    'rows', coalesce((SELECT jsonb_agg(jsonb_build_object('id', e.id, 'code', e.code, 'name', btrim(concat_ws(' ', e.first_name, e.payload->>'middleName', e.last_name)),
        'mobile', coalesce(e.payload->>'mobile', ''), 'departmentId', e.department_id, 'designationId', e.designation_id, 'branchId', e.branch_id, 'managerId', e.manager_id,
        'idType', coalesce(e.payload->>'idType', ''), 'idExpiry', e.payload->>'idExpiry', 'active', e.active, 'userId', e.user_id,
        'login', CASE WHEN owner THEN (SELECT jsonb_build_object('active', s.active, 'role', s.role) FROM public.bf_staff s WHERE s.cafe_id = c AND s.user_id = e.user_id) END)
      ORDER BY e.first_name, e.last_name, e.id) FROM page e), '[]'::jsonb),
    'units', coalesce((SELECT jsonb_object_agg(u.id, u.name) FROM public.erp_org_units u WHERE u.cafe_id = c AND u.id IN (SELECT department_id FROM page UNION SELECT designation_id FROM page)), '{}'::jsonb),
    'branches', coalesce((SELECT jsonb_object_agg(b.id, b.name) FROM public.branches b WHERE b.cafe_id = c AND b.id IN (SELECT branch_id FROM page)), '{}'::jsonb),
    'managers', coalesce((SELECT jsonb_object_agg(m.id, concat_ws(' ', m.first_name, m.last_name)) FROM public.erp_hr_employees m WHERE m.cafe_id = c AND m.id IN (SELECT manager_id FROM page)), '{}'::jsonb),
    'canWrite', owner) INTO answer;
  RETURN erp_access_private.mask_snapshot(c, 'hr', answer);
END $$;

REVOKE ALL ON FUNCTION public.aldeem_branch_directory(), public.aldeem_org_directory(text), public.aldeem_employee_register(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.aldeem_branch_directory(), public.aldeem_org_directory(text), public.aldeem_employee_register(jsonb) TO authenticated;
COMMIT;
