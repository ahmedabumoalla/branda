-- «صلاحيات المستودعات» as one view (2026-12-03): every Aldeem warehouse, every active employee and the rights each
-- holds in each warehouse, in one lean read for the owner. Rights are still changed through aldeem_pack_write
-- ('permissions'), unchanged. Read only.
BEGIN;

CREATE FUNCTION public.aldeem_warehouse_access() RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO ''
AS $$
DECLARE c uuid := aldeem_people_private.assert_owner();
BEGIN
  RETURN jsonb_build_object(
    'warehouses', coalesce((SELECT jsonb_agg(jsonb_build_object('id', s.warehouse_id, 'name', b.name, 'address', s.address) ORDER BY s.primary_site DESC, b.name)
      FROM aldeem_pack_private.sites s JOIN public.bf_warehouses b ON (b.cafe_id, b.id) = (s.cafe_id, s.warehouse_id) WHERE s.cafe_id = c AND b.active), '[]'::jsonb),
    'employees', coalesce((SELECT jsonb_agg(jsonb_build_object('id', e.id, 'code', e.code, 'name', btrim(concat_ws(' ', e.first_name, e.payload->>'middleName', e.last_name)),
        'department', dep.name, 'designation', des.name, 'branch', br.name, 'login', coalesce(st.active, false), 'role', st.role) ORDER BY coalesce(st.active, false) DESC, e.first_name)
      FROM public.erp_hr_employees e
      LEFT JOIN public.erp_org_units dep ON dep.id = e.department_id
      LEFT JOIN public.erp_org_units des ON des.id = e.designation_id
      LEFT JOIN public.branches br ON br.id = e.branch_id
      LEFT JOIN public.bf_staff st ON st.cafe_id = e.cafe_id AND st.user_id = e.user_id
      WHERE e.cafe_id = c AND e.active), '[]'::jsonb),
    'access', coalesce((SELECT jsonb_agg(jsonb_build_object('employeeId', a.employee_id, 'warehouseId', a.warehouse_id, 'rights', a.rights))
      FROM aldeem_pack_private.access a WHERE a.cafe_id = c AND cardinality(a.rights) > 0), '[]'::jsonb));
END $$;

REVOKE ALL ON FUNCTION public.aldeem_warehouse_access() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.aldeem_warehouse_access() TO authenticated;
COMMIT;
