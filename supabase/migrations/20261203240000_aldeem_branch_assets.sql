-- Khayal Aldeem branch depth: the branch page shows the branch's warehouses (linked in the warehouse settings or used by its
-- points of sale) with their stock totals, its points of sale with the employee, live shift and today's sales, and on demand
-- the items of one of its warehouses. Same authorization and branch scope as the branch page. Read only.
BEGIN;
CREATE FUNCTION public.aldeem_branch_assets(p_branch uuid, p_part text, p_warehouse uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO ''
AS $$
DECLARE c uuid := aldeem_people_private.cafe(); role text; manage boolean; today date := (now() AT TIME ZONE 'Asia/Riyadh')::date;
BEGIN
  role := erp_branch_private.authorize(c); manage := role IN ('owner', 'manager');
  IF NOT EXISTS (SELECT 1 FROM public.branches WHERE cafe_id = c AND id = p_branch AND deleted_at IS NULL)
     OR NOT (manage OR erp_branch_private.branch_allowed(c, p_branch)) THEN
    RAISE EXCEPTION 'الفرع غير متاح' USING ERRCODE = '42501';
  END IF;
  IF p_part = 'summary' THEN
    RETURN jsonb_build_object(
      'warehouses', coalesce((SELECT jsonb_agg(jsonb_build_object('id', w.id, 'name', w.name, 'kind', coalesce(s.kind, 'branch'), 'linked', s.branch_id = p_branch,
          'center', (SELECT cc.code || ' · ' || cc.name FROM public.erp_cost_centers cc WHERE cc.cafe_id = c AND cc.id = s.center_id),
          'items', (SELECT count(*) FROM public.bf_stock st WHERE st.cafe_id = c AND st.warehouse_id = w.id AND st.quantity <> 0),
          'value', (SELECT coalesce(sum(st.value), 0) FROM public.bf_stock st WHERE st.cafe_id = c AND st.warehouse_id = w.id),
          'low', (SELECT count(*) FROM aldeem_pack_private.products pr LEFT JOIN public.bf_stock st ON (st.cafe_id, st.warehouse_id, st.item_id) = (pr.cafe_id, pr.warehouse_id, pr.item_id)
            WHERE pr.cafe_id = c AND pr.warehouse_id = w.id AND pr.minimum > 0 AND coalesce(st.quantity, 0) <= pr.minimum)) ORDER BY w.name)
        FROM public.bf_warehouses w LEFT JOIN aldeem_pack_private.sites s ON (s.cafe_id, s.warehouse_id) = (w.cafe_id, w.id)
        WHERE w.cafe_id = c AND w.active AND (s.branch_id = p_branch OR EXISTS (SELECT 1 FROM aldeem_pos_private.points pt WHERE pt.cafe_id = c AND pt.branch_id = p_branch AND pt.warehouse_id = w.id))), '[]'::jsonb),
      'points', coalesce((SELECT jsonb_agg(jsonb_build_object('id', pt.id, 'name', pt.name, 'enabled', pt.enabled,
          'employee', coalesce((SELECT btrim(concat_ws(' ', e.first_name, e.last_name)) FROM public.erp_hr_employees e WHERE e.cafe_id = c AND e.user_id = pt.employee_id LIMIT 1),
            (SELECT s.name FROM public.bf_staff s WHERE s.cafe_id = c AND s.user_id = pt.employee_id LIMIT 1), 'مالك الحساب'),
          'warehouse', (SELECT w.name FROM public.bf_warehouses w WHERE w.cafe_id = c AND w.id = pt.warehouse_id),
          'shiftOpen', EXISTS (SELECT 1 FROM aldeem_pos_private.shifts ps JOIN public.bf_shifts sh ON sh.cafe_id = ps.cafe_id AND sh.id = ps.shift_id
            WHERE ps.cafe_id = c AND ps.point_id = pt.id AND sh.status IN ('open', 'handover')),
          'todaySales', (SELECT coalesce(sum(d.total), 0) FROM aldeem_pos_private.requests r JOIN public.bf_documents d ON d.cafe_id = r.cafe_id AND d.id = r.document_id
            WHERE r.cafe_id = c AND r.point_id = pt.id AND d.kind = 'sale' AND (d.created_at AT TIME ZONE 'Asia/Riyadh')::date = today),
          'todayInvoices', (SELECT count(*) FROM aldeem_pos_private.requests r JOIN public.bf_documents d ON d.cafe_id = r.cafe_id AND d.id = r.document_id
            WHERE r.cafe_id = c AND r.point_id = pt.id AND d.kind = 'sale' AND (d.created_at AT TIME ZONE 'Asia/Riyadh')::date = today)) ORDER BY pt.name)
        FROM aldeem_pos_private.points pt WHERE pt.cafe_id = c AND pt.branch_id = p_branch), '[]'::jsonb));
  ELSIF p_part = 'stock' THEN
    IF NOT EXISTS (SELECT 1 FROM public.bf_warehouses w LEFT JOIN aldeem_pack_private.sites s ON (s.cafe_id, s.warehouse_id) = (w.cafe_id, w.id)
        WHERE w.cafe_id = c AND w.id = p_warehouse AND (s.branch_id = p_branch OR EXISTS (SELECT 1 FROM aldeem_pos_private.points pt WHERE pt.cafe_id = c AND pt.branch_id = p_branch AND pt.warehouse_id = w.id)))
      THEN RAISE EXCEPTION 'المستودع لا يتبع هذا الفرع' USING ERRCODE = '42501'; END IF;
    RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', i.id, 'name', i.name, 'sku', i.sku, 'unit', i.unit, 'quantity', st.quantity, 'value', st.value,
        'minimum', pr.minimum) ORDER BY i.name)
      FROM public.bf_stock st JOIN public.bf_items i ON (i.cafe_id, i.id) = (st.cafe_id, st.item_id)
      LEFT JOIN aldeem_pack_private.products pr ON (pr.cafe_id, pr.warehouse_id, pr.item_id) = (st.cafe_id, st.warehouse_id, st.item_id)
      WHERE st.cafe_id = c AND st.warehouse_id = p_warehouse), '[]'::jsonb);
  END IF;
  RAISE EXCEPTION 'عرض غير صالح';
END $$;
REVOKE ALL ON FUNCTION public.aldeem_branch_assets(uuid, text, uuid) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.aldeem_branch_assets(uuid, text, uuid) TO authenticated;
COMMIT;
