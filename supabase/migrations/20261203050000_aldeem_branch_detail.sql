-- The Aldeem branch page (2026-12-03): one branch, read when it is opened. Its record, the people who work there,
-- the last thirty days of documents posted to it and its change log. Same authorization and branch scope as the
-- branches directory. Read only.
BEGIN;

CREATE FUNCTION public.aldeem_branch_detail(p_branch uuid) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO ''
AS $$
DECLARE c uuid := aldeem_people_private.cafe(); role text; manage boolean; since timestamptz := now() - interval '30 days';
BEGIN
  role := erp_branch_private.authorize(c); manage := role IN ('owner', 'manager');
  IF NOT EXISTS (SELECT 1 FROM public.branches WHERE cafe_id = c AND id = p_branch AND deleted_at IS NULL)
     OR NOT (manage OR erp_branch_private.branch_allowed(c, p_branch)) THEN
    RAISE EXCEPTION 'الفرع غير متاح' USING ERRCODE = '42501';
  END IF;
  RETURN erp_access_private.mask_snapshot(c, 'branches', jsonb_build_object(
    'branch', (SELECT jsonb_build_object('id', b.id, 'name', b.name, 'address', b.address, 'city', b.city, 'phone', b.phone,
        'lat', b.lat, 'lng', b.lng, 'hours', b.hours, 'active', b.active, 'is_primary', b.is_primary, 'erp_revision', b.erp_revision, 'created_at', b.created_at,
        'details', jsonb_build_object('code', d.code, 'email', d.email, 'tax_number', d.tax_number, 'registration', d.registration, 'note', d.note))
      FROM public.branches b LEFT JOIN public.erp_branch_details d ON d.id = b.id AND d.cafe_id = b.cafe_id WHERE b.cafe_id = c AND b.id = p_branch),
    'team', coalesce((SELECT jsonb_agg(jsonb_build_object('id', e.id, 'code', e.code, 'name', btrim(concat_ws(' ', e.first_name, e.payload->>'middleName', e.last_name)),
        'designation', u.name, 'department', dep.name, 'mobile', coalesce(e.payload->>'mobile', ''), 'active', e.active,
        'manager', btrim(concat_ws(' ', m.first_name, m.last_name)), 'login', s.active IS TRUE) ORDER BY e.active DESC, e.first_name)
      FROM public.erp_hr_employees e
      LEFT JOIN public.erp_org_units u ON u.id = e.designation_id
      LEFT JOIN public.erp_org_units dep ON dep.id = e.department_id
      LEFT JOIN public.erp_hr_employees m ON m.cafe_id = e.cafe_id AND m.id = e.manager_id
      LEFT JOIN public.bf_staff s ON s.cafe_id = e.cafe_id AND s.user_id = e.user_id
      WHERE e.cafe_id = c AND e.branch_id = p_branch), '[]'::jsonb),
    'activity', (SELECT jsonb_build_object(
        'sales', count(*) FILTER (WHERE x.kind = 'sale'), 'salesTotal', coalesce(sum(x.total) FILTER (WHERE x.kind = 'sale'), 0),
        'refunds', count(*) FILTER (WHERE x.kind = 'refund'), 'refundsTotal', coalesce(sum(x.total) FILTER (WHERE x.kind = 'refund'), 0),
        'purchases', count(*) FILTER (WHERE x.kind = 'purchase'), 'documents', count(*), 'lastAt', max(x.created_at))
      FROM public.erp_branch_documents bd JOIN public.bf_documents x ON x.cafe_id = bd.cafe_id AND x.id = bd.document_id
      WHERE bd.cafe_id = c AND bd.branch_id = p_branch AND x.created_at >= since),
    'events', coalesce((SELECT jsonb_agg(jsonb_build_object('id', ev.id, 'action', ev.action, 'created_at', ev.created_at,
        'actor', coalesce((SELECT s2.name FROM public.bf_staff s2 WHERE s2.cafe_id = c AND s2.user_id = ev.actor),
                          CASE WHEN ev.actor = (SELECT owner_user_id FROM public.cafes WHERE id = c) THEN 'مالك الحساب' END, 'النظام'))
        ORDER BY ev.created_at DESC)
      FROM (SELECT * FROM public.erp_branch_events WHERE cafe_id = c AND branch_id = p_branch ORDER BY created_at DESC LIMIT 15) ev), '[]'::jsonb),
    'canWrite', manage));
END $$;

REVOKE ALL ON FUNCTION public.aldeem_branch_detail(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.aldeem_branch_detail(uuid) TO authenticated;
COMMIT;
