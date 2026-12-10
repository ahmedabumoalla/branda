BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '30s';

-- Workshop requests in any unit of the item's template, and the courier between branches.
-- 1. A request line keeps the unit the branch chose (شد، قالب، كرتون...) with its factor and quantity; the ledger quantity
--    stays in the base unit (requested = quantity × factor), so stock and costs move exactly as before.
-- 2. The workshop sees each line with its photo, unit price, barcode, unit and the stock available in the workshop.
-- 3. «مندوب التوصيل بين الفروع» (page workshop-courier, its own ticks): after the workshop dispatches an order, the courier
--    confirms he picked it up and then that he handed it to the branch; the branch still confirms receipt with any shortage.
--    The workshop may assign the order to one courier; an unassigned order is open to every courier holding the tick.

ALTER TABLE aldeem_pack_private.transfer_lines
  ADD COLUMN unit_name text, ADD COLUMN unit_factor numeric NOT NULL DEFAULT 1 CHECK (unit_factor > 0), ADD COLUMN unit_quantity numeric;
ALTER TABLE aldeem_pack_private.transfers
  ADD COLUMN courier_id uuid, ADD COLUMN picked_up_by uuid, ADD COLUMN picked_up_at timestamptz, ADD COLUMN delivered_by uuid, ADD COLUMN delivered_at timestamptz;

-- The courier page ticks: view reads the orders on the road, update confirms pickup and handover
DO $do$
DECLARE d text := pg_get_functiondef('aldeem_people_private.page_matrix()'::regprocedure);
  anchor text := $x$('workshop-deliveries','update','key','inventory.update',NULL),$x$;
BEGIN
  IF position('workshop-courier' IN d) = 0 THEN
    IF position(anchor IN d) = 0 THEN RAISE EXCEPTION 'page_matrix anchor missing'; END IF;
    d := replace(d, anchor, anchor || $x$
('workshop-courier','view','key','inventory.read',NULL),
('workshop-courier','view','erp','inventory','read'),
('workshop-courier','update','page',NULL,NULL),$x$);
    EXECUTE d;
  END IF;
END $do$;

CREATE OR REPLACE FUNCTION aldeem_pack_private.may(c uuid, p_action text, p_source uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  SELECT aldeem_pack_private.ticked(c, 'inventory-transfers', p_action) OR (
    (p_source IS NULL OR EXISTS (SELECT FROM aldeem_pack_private.sites WHERE cafe_id = c AND warehouse_id = p_source AND kind = 'workshop')) AND (
      (p_action = 'view' AND (aldeem_pack_private.ticked(c, 'workshop-product-order', 'view') OR aldeem_pack_private.ticked(c, 'workshop-branch-requests', 'view') OR aldeem_pack_private.ticked(c, 'workshop-deliveries', 'view') OR aldeem_pack_private.ticked(c, 'workshop-courier', 'view')))
      OR (p_action = 'create' AND aldeem_pack_private.ticked(c, 'workshop-product-order', 'create'))
      OR (p_action = 'approve' AND aldeem_pack_private.ticked(c, 'workshop-branch-requests', 'approve'))
      OR (p_action = 'update' AND (aldeem_pack_private.ticked(c, 'workshop-branch-requests', 'update') OR aldeem_pack_private.ticked(c, 'workshop-deliveries', 'update')))));
$function$;

-- An employee who may carry workshop orders: active, signed in, holding «تعديل» on the courier page
CREATE OR REPLACE FUNCTION aldeem_pack_private.courier_ok(c uuid, u uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path TO '' AS $$
  SELECT EXISTS (SELECT FROM public.erp_hr_employees e CROSS JOIN LATERAL aldeem_people_private.employee_actions(e.id) t
    WHERE e.cafe_id = c AND e.user_id = u AND e.active AND t.section = 'workshop-courier' AND t.action = 'update');
$$;
-- The courier's own view of an order: a workshop order on the road that is his or still unassigned, or one he carried
CREATE OR REPLACE FUNCTION aldeem_pack_private.courier_sees(c uuid, x aldeem_pack_private.transfers) RETURNS boolean
LANGUAGE sql STABLE SET search_path TO '' AS $$
  SELECT aldeem_pack_private.ticked(c, 'workshop-courier', 'view')
    AND EXISTS (SELECT FROM aldeem_pack_private.sites WHERE cafe_id = c AND warehouse_id = x.source_id AND kind = 'workshop')
    AND ((x.status = 'dispatched' AND (x.courier_id IS NULL OR x.courier_id = auth.uid())) OR x.picked_up_by = auth.uid());
$$;
-- The units of an item for a request: each template unit with its factor, its price and its own barcode when it has one
CREATE OR REPLACE FUNCTION aldeem_pack_private.request_units(c uuid, i uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path TO '' AS $$
  SELECT coalesce((SELECT jsonb_agg(jsonb_build_object('name', u.name, 'factor', u.factor, 'price', aldeem_pack_private.unit_price(c, i, u.name),
      'barcode', coalesce((SELECT iu.barcode FROM aldeem_pack_private.item_units iu WHERE iu.cafe_id = c AND iu.item_id = i AND iu.unit_name = u.name), CASE WHEN u.factor = 1 THEN it.barcode END)) ORDER BY u.factor)
    FROM (SELECT x->>'name' name, (x->>'factor')::numeric factor FROM public.erp_inventory_catalogs t, jsonb_array_elements(t.payload->'units') x
      WHERE t.cafe_id = c AND t.id = m.unit_template_id) u),
    jsonb_build_array(jsonb_build_object('name', it.unit, 'factor', 1, 'price', aldeem_pack_private.unit_price(c, i, it.unit), 'barcode', it.barcode)))
  FROM public.bf_items it LEFT JOIN public.erp_inventory_items m ON (m.cafe_id, m.item_id) = (it.cafe_id, it.id)
  WHERE it.cafe_id = c AND it.id = i;
$$;
REVOKE ALL ON FUNCTION aldeem_pack_private.courier_ok(uuid, uuid), aldeem_pack_private.courier_sees(uuid, aldeem_pack_private.transfers), aldeem_pack_private.request_units(uuid, uuid) FROM PUBLIC;

CREATE OR REPLACE FUNCTION public.aldeem_transfer_read(p_cafe uuid, p_mode text, p_id uuid DEFAULT NULL::uuid, p_filter jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE c uuid := p_cafe; owner boolean; t aldeem_pack_private.transfers; status_filter text := nullif(p_filter->>'status', ''); scope_filter text := nullif(p_filter->>'scope', '');
BEGIN
  IF auth.uid() IS NULL OR NOT EXISTS (SELECT FROM public.cafes WHERE id = c AND slug = 'khayal-aldeem' AND deleted_at IS NULL)
    THEN RAISE EXCEPTION 'هذه المساحة خاصة بحساب الديم' USING ERRCODE = '42501'; END IF;
  owner := brand_finance_private.role_for(c) = 'owner';
  IF p_mode <> 'alerts' AND NOT aldeem_pack_private.may(c, 'view', NULL) THEN RAISE EXCEPTION 'لا تملك صلاحية هذه الصفحة' USING ERRCODE = '42501'; END IF;

  IF p_mode = 'options' THEN
    RETURN jsonb_build_object(
      'sites', coalesce((SELECT jsonb_agg(jsonb_build_object('id', s.warehouse_id, 'name', b.name, 'kind', s.kind, 'branch', br.name, 'centered', s.center_id IS NOT NULL, 'rights', r.rights) ORDER BY s.primary_site DESC, b.name)
        FROM aldeem_pack_private.sites s JOIN public.bf_warehouses b ON (b.cafe_id, b.id) = (s.cafe_id, s.warehouse_id)
        LEFT JOIN public.branches br ON br.id = s.branch_id AND br.cafe_id = s.cafe_id
        CROSS JOIN LATERAL (SELECT aldeem_pack_private.rights(c, s.warehouse_id) rights) r WHERE s.cafe_id = c AND b.active), '[]'::jsonb),
      'can', jsonb_build_object('create', aldeem_pack_private.may_any(c, 'create'), 'approve', aldeem_pack_private.may_any(c, 'approve'),
        'update', aldeem_pack_private.may_any(c, 'update'), 'owner', owner, 'courier', aldeem_pack_private.ticked(c, 'workshop-courier', 'update')));

  ELSIF p_mode = 'catalog' THEN
    IF NOT (owner OR aldeem_pack_private.may(c, 'create', p_id) AND 'transfer' = ANY (aldeem_pack_private.rights(c, p_id)) OR aldeem_pack_private.may(c, 'create', p_id) AND EXISTS (SELECT FROM aldeem_pack_private.access a JOIN public.erp_hr_employees e ON (e.cafe_id, e.id) = (a.cafe_id, a.employee_id)
        WHERE a.cafe_id = c AND e.user_id = auth.uid() AND e.active AND 'request' = ANY (a.rights)))
      THEN RAISE EXCEPTION 'المستودع غير متاح' USING ERRCODE = '42501'; END IF;
    RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', i.id, 'name', i.name, 'sku', i.sku, 'barcode', i.barcode, 'unit', i.unit, 'quantity', coalesce(st.quantity, 0),
        'image', i.image_path, 'units', aldeem_pack_private.request_units(c, i.id)) ORDER BY i.name)
      FROM aldeem_pack_private.products pr JOIN public.bf_items i ON (i.cafe_id, i.id) = (pr.cafe_id, pr.item_id)
      LEFT JOIN public.bf_stock st ON (st.cafe_id, st.warehouse_id, st.item_id) = (c, p_id, i.id)
      WHERE pr.cafe_id = c AND pr.warehouse_id = p_id AND i.active), '[]'::jsonb);

  ELSIF p_mode = 'list' THEN
    RETURN coalesce((SELECT jsonb_agg(row ORDER BY created_at DESC) FROM (
      SELECT jsonb_build_object('id', x.id, 'number', x.number, 'kind', x.kind, 'status', x.status, 'source', sb.name, 'target', tb.name,
        'lines', (SELECT count(*) FROM aldeem_pack_private.transfer_lines l WHERE l.cafe_id = c AND l.transfer_id = x.id),
        'value', (SELECT coalesce(sum(l.sent_value), 0) FROM aldeem_pack_private.transfer_lines l WHERE l.cafe_id = c AND l.transfer_id = x.id),
        'createdAt', x.created_at, 'createdBy', aldeem_pack_private.person(c, x.created_by), 'sourceKind', ss.kind, 'targetKind', ts.kind,
        'courier', aldeem_pack_private.person(c, coalesce(x.picked_up_by, x.courier_id)), 'pickedUpAt', x.picked_up_at, 'deliveredAt', x.delivered_at) row, x.created_at
      FROM aldeem_pack_private.transfers x
      JOIN public.bf_warehouses sb ON (sb.cafe_id, sb.id) = (x.cafe_id, x.source_id) JOIN public.bf_warehouses tb ON (tb.cafe_id, tb.id) = (x.cafe_id, x.target_id)
      JOIN aldeem_pack_private.sites ss ON (ss.cafe_id, ss.warehouse_id) = (x.cafe_id, x.source_id) JOIN aldeem_pack_private.sites ts ON (ts.cafe_id, ts.warehouse_id) = (x.cafe_id, x.target_id)
      WHERE x.cafe_id = c AND (status_filter IS NULL OR x.status = status_filter) AND (scope_filter IS NULL OR (scope_filter = 'workshop') = (ss.kind = 'workshop'))
        AND (x.created_by = auth.uid() OR aldeem_pack_private.may(c, 'view', x.source_id))
        AND (x.created_by = auth.uid() OR owner OR 'view' = ANY (aldeem_pack_private.rights(c, x.source_id)) OR 'view' = ANY (aldeem_pack_private.rights(c, x.target_id)))
      ORDER BY x.created_at DESC, x.id DESC LIMIT 300 OFFSET CASE WHEN coalesce(p_filter->>'offset', '') ~ '^[0-9]{1,7}$' THEN least((p_filter->>'offset')::integer, 1000000) ELSE 0 END
        /* the latest 300 orders: the page says so and the status filter reaches older ones; report exports page with the offset */) q), '[]'::jsonb);

  ELSIF p_mode = 'courier' THEN
    -- The courier's board: orders on the road that are his or unassigned, and the ones he carried in the last 30 days
    IF NOT aldeem_pack_private.ticked(c, 'workshop-courier', 'view') THEN RAISE EXCEPTION 'لا تملك صلاحية صفحة مندوب التوصيل' USING ERRCODE = '42501'; END IF;
    RETURN coalesce((SELECT jsonb_agg(row ORDER BY dispatched_at DESC NULLS LAST) FROM (
      SELECT jsonb_build_object('id', x.id, 'number', x.number, 'status', x.status, 'source', sb.name, 'target', tb.name, 'targetBranch', br.name, 'targetAddress', ts.address,
        'lines', (SELECT count(*) FROM aldeem_pack_private.transfer_lines l WHERE l.cafe_id = c AND l.transfer_id = x.id AND l.sent > 0),
        'dispatchedAt', x.dispatched_at, 'dispatchedBy', aldeem_pack_private.person(c, x.dispatched_by), 'assigned', x.courier_id IS NOT NULL,
        'pickedUpAt', x.picked_up_at, 'deliveredAt', x.delivered_at, 'receivedAt', x.received_at, 'mine', x.picked_up_by = auth.uid(), 'note', x.note) row, x.dispatched_at
      FROM aldeem_pack_private.transfers x
      JOIN public.bf_warehouses sb ON (sb.cafe_id, sb.id) = (x.cafe_id, x.source_id) JOIN public.bf_warehouses tb ON (tb.cafe_id, tb.id) = (x.cafe_id, x.target_id)
      JOIN aldeem_pack_private.sites ts ON (ts.cafe_id, ts.warehouse_id) = (x.cafe_id, x.target_id)
      LEFT JOIN public.branches br ON br.id = ts.branch_id AND br.cafe_id = ts.cafe_id
      WHERE x.cafe_id = c AND aldeem_pack_private.courier_sees(c, x) AND (x.status = 'dispatched' OR x.dispatched_at > now() - interval '30 days')
      ORDER BY x.dispatched_at DESC NULLS LAST LIMIT 300) q), '[]'::jsonb);

  ELSIF p_mode = 'couriers' THEN
    -- The couriers the workshop may assign when it dispatches
    IF NOT (owner OR aldeem_pack_private.may_any(c, 'update')) THEN RAISE EXCEPTION 'لا تملك صلاحية هذا الإجراء' USING ERRCODE = '42501'; END IF;
    RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', e.user_id, 'name', btrim(concat_ws(' ', e.first_name, e.last_name)), 'code', e.code) ORDER BY e.first_name)
      FROM public.erp_hr_employees e WHERE e.cafe_id = c AND e.active AND e.user_id IS NOT NULL AND aldeem_pack_private.courier_ok(c, e.user_id)), '[]'::jsonb);

  ELSIF p_mode = 'detail' THEN
    SELECT * INTO t FROM aldeem_pack_private.transfers WHERE cafe_id = c AND id = p_id;
    IF NOT FOUND OR t.created_by IS DISTINCT FROM auth.uid() AND NOT aldeem_pack_private.courier_sees(c, t)
        AND (NOT aldeem_pack_private.may(c, 'view', t.source_id) OR NOT (owner OR 'view' = ANY (aldeem_pack_private.rights(c, t.source_id)) OR 'view' = ANY (aldeem_pack_private.rights(c, t.target_id))))
      THEN RAISE EXCEPTION 'أمر التحويل غير متاح' USING ERRCODE = '42501'; END IF;
    RETURN jsonb_build_object('id', t.id, 'number', t.number, 'kind', t.kind, 'status', t.status, 'note', t.note, 'reason', t.reason, 'revision', t.revision,
      'source', jsonb_build_object('id', t.source_id, 'name', (SELECT name FROM public.bf_warehouses WHERE cafe_id = c AND id = t.source_id),
        'kind', (SELECT kind FROM aldeem_pack_private.sites WHERE cafe_id = c AND warehouse_id = t.source_id)),
      'target', jsonb_build_object('id', t.target_id, 'name', (SELECT name FROM public.bf_warehouses WHERE cafe_id = c AND id = t.target_id)),
      'courier', CASE WHEN coalesce(t.picked_up_by, t.courier_id) IS NOT NULL THEN jsonb_build_object('id', coalesce(t.picked_up_by, t.courier_id), 'name', aldeem_pack_private.person(c, coalesce(t.picked_up_by, t.courier_id))) END,
      'timeline', jsonb_build_object(
        'created', jsonb_build_object('at', t.created_at, 'by', aldeem_pack_private.person(c, t.created_by)),
        'approved', CASE WHEN t.approved_at IS NOT NULL THEN jsonb_build_object('at', t.approved_at, 'by', aldeem_pack_private.person(c, t.approved_by)) END,
        'dispatched', CASE WHEN t.dispatched_at IS NOT NULL THEN jsonb_build_object('at', t.dispatched_at, 'by', aldeem_pack_private.person(c, t.dispatched_by)) END,
        'pickedUp', CASE WHEN t.picked_up_at IS NOT NULL THEN jsonb_build_object('at', t.picked_up_at, 'by', aldeem_pack_private.person(c, t.picked_up_by)) END,
        'delivered', CASE WHEN t.delivered_at IS NOT NULL THEN jsonb_build_object('at', t.delivered_at, 'by', aldeem_pack_private.person(c, t.delivered_by)) END,
        'received', CASE WHEN t.received_at IS NOT NULL THEN jsonb_build_object('at', t.received_at, 'by', aldeem_pack_private.person(c, t.received_by)) END,
        'closed', CASE WHEN t.closed_at IS NOT NULL THEN jsonb_build_object('at', t.closed_at, 'by', aldeem_pack_private.person(c, t.closed_by)) END),
      'lines', coalesce((SELECT jsonb_agg(jsonb_build_object('item', l.item_id, 'name', i.name, 'sku', i.sku, 'unit', i.unit, 'requested', l.requested, 'sent', l.sent, 'received', l.received,
          'sentValue', l.sent_value, 'difference', l.difference_value, 'available', coalesce(st.quantity, 0), 'image', i.image_path,
          'unitName', coalesce(l.unit_name, i.unit), 'factor', l.unit_factor, 'unitQuantity', coalesce(l.unit_quantity, l.requested / l.unit_factor),
          'price', aldeem_pack_private.unit_price(c, i.id, coalesce(l.unit_name, i.unit)),
          'barcode', coalesce((SELECT iu.barcode FROM aldeem_pack_private.item_units iu WHERE iu.cafe_id = c AND iu.item_id = i.id AND iu.unit_name = coalesce(l.unit_name, i.unit)), i.barcode)) ORDER BY i.name)
        FROM aldeem_pack_private.transfer_lines l JOIN public.bf_items i ON (i.cafe_id, i.id) = (l.cafe_id, l.item_id)
        LEFT JOIN public.bf_stock st ON (st.cafe_id, st.warehouse_id, st.item_id) = (c, t.source_id, l.item_id)
        WHERE l.cafe_id = c AND l.transfer_id = t.id), '[]'::jsonb),
      'can', jsonb_build_object(
        'approve', t.status = 'requested' AND aldeem_pack_private.may(c, 'approve', t.source_id) AND 'approve' = ANY (aldeem_pack_private.rights(c, t.source_id)) AND (owner OR t.created_by <> auth.uid()),
        'dispatch', t.status = 'approved' AND aldeem_pack_private.may(c, 'update', t.source_id) AND 'transfer' = ANY (aldeem_pack_private.rights(c, t.source_id)),
        'receive', t.status = 'dispatched' AND aldeem_pack_private.may(c, 'update', t.source_id) AND 'receipt' = ANY (aldeem_pack_private.rights(c, t.target_id)) AND (owner OR t.dispatched_by <> auth.uid()),
        'cancel', t.status IN ('requested', 'approved') AND (owner OR t.created_by = auth.uid() OR (aldeem_pack_private.may(c, 'approve', t.source_id) AND 'approve' = ANY (aldeem_pack_private.rights(c, t.source_id)))),
        'pickup', t.status = 'dispatched' AND t.picked_up_at IS NULL AND aldeem_pack_private.ticked(c, 'workshop-courier', 'update') AND (t.courier_id IS NULL OR t.courier_id = auth.uid())
          AND EXISTS (SELECT FROM aldeem_pack_private.sites WHERE cafe_id = c AND warehouse_id = t.source_id AND kind = 'workshop'),
        'deliver', t.status = 'dispatched' AND t.picked_up_by = auth.uid() AND t.delivered_at IS NULL AND aldeem_pack_private.ticked(c, 'workshop-courier', 'update')));

  ELSIF p_mode = 'pending' THEN
    -- Workshop orders waiting for this viewer: to accept, to prepare and send, to confirm receipt at the branch, or to carry
    RETURN (SELECT jsonb_build_object('prepare', count(*) FILTER (WHERE x.status IN ('requested', 'approved') AND CASE x.status
          WHEN 'requested' THEN aldeem_pack_private.may(c, 'approve', x.source_id) AND 'approve' = ANY (aldeem_pack_private.rights(c, x.source_id)) AND (owner OR x.created_by <> auth.uid())
          ELSE aldeem_pack_private.may(c, 'update', x.source_id) AND 'transfer' = ANY (aldeem_pack_private.rights(c, x.source_id)) END),
        'receive', count(*) FILTER (WHERE x.status = 'dispatched' AND aldeem_pack_private.may(c, 'update', x.source_id) AND 'receipt' = ANY (aldeem_pack_private.rights(c, x.target_id)) AND (owner OR x.dispatched_by <> auth.uid())),
        'courier', count(*) FILTER (WHERE x.status = 'dispatched' AND x.delivered_at IS NULL AND aldeem_pack_private.ticked(c, 'workshop-courier', 'update')
          AND (x.courier_id = auth.uid() OR x.picked_up_by = auth.uid() OR (x.courier_id IS NULL AND x.picked_up_at IS NULL))))
      FROM aldeem_pack_private.transfers x JOIN aldeem_pack_private.sites ss ON ss.cafe_id = x.cafe_id AND ss.warehouse_id = x.source_id AND ss.kind = 'workshop'
      WHERE x.cafe_id = c AND x.status IN ('requested', 'approved', 'dispatched'));

  ELSIF p_mode = 'alerts' THEN
    -- Items at or under their minimum in every warehouse the viewer can see
    RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('warehouse', pr.warehouse_id, 'warehouseName', b.name, 'item', i.id, 'name', i.name, 'sku', i.sku, 'unit', i.unit,
        'quantity', coalesce(st.quantity, 0), 'minimum', pr.minimum, 'since', pr.low_since, 'supplier', v.name) ORDER BY pr.low_since NULLS LAST, b.name, i.name)
      FROM aldeem_pack_private.products pr JOIN public.bf_items i ON (i.cafe_id, i.id) = (pr.cafe_id, pr.item_id)
      JOIN public.bf_warehouses b ON (b.cafe_id, b.id) = (pr.cafe_id, pr.warehouse_id)
      LEFT JOIN public.bf_stock st ON (st.cafe_id, st.warehouse_id, st.item_id) = (c, pr.warehouse_id, pr.item_id)
      LEFT JOIN public.bf_parties v ON (v.cafe_id, v.id) = (c, pr.supplier_id)
      WHERE pr.cafe_id = c AND pr.minimum > 0 AND coalesce(st.quantity, 0) <= pr.minimum AND b.active AND i.active
        AND 'view' = ANY (aldeem_pack_private.rights(c, pr.warehouse_id))), '[]'::jsonb);
  END IF;
  RAISE EXCEPTION 'عرض غير صالح';
END $function$;

CREATE OR REPLACE FUNCTION public.aldeem_transfer_write(p_cafe uuid, p_request uuid, p_action text, p jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  c uuid := p_cafe; t aldeem_pack_private.transfers; tid uuid := nullif(p->>'id', '')::uuid; done aldeem_pack_private.requests;
  src uuid; dst uuid; owner boolean; x jsonb; ln aldeem_pack_private.transfer_lines; item uuid; qty numeric; d uuid; fid uuid;
  out_value numeric; in_value numeric; gap numeric; transit uuid; shortage uuid; v_kind text; v_unit text; v_factor numeric; v_courier uuid;
  note text := btrim(coalesce(p->>'note', '')); v_reason text := nullif(btrim(coalesce(p->>'reason', '')), '');
BEGIN
  IF p_request IS NULL OR p_action NOT IN ('create', 'approve', 'reject', 'dispatch', 'receive', 'cancel', 'pickup', 'deliver')
    OR jsonb_typeof(p) IS DISTINCT FROM 'object' OR octet_length(p::text) > 60000 OR length(note) > 1000 OR length(v_reason) > 500 THEN RAISE EXCEPTION 'طلب غير صالح'; END IF;
  IF auth.uid() IS NULL OR NOT EXISTS (SELECT FROM public.cafes WHERE id = c AND slug = 'khayal-aldeem' AND deleted_at IS NULL)
    THEN RAISE EXCEPTION 'هذه المساحة خاصة بحساب الديم' USING ERRCODE = '42501'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(c::text, 60412));
  SELECT * INTO done FROM aldeem_pack_private.requests WHERE cafe_id = c AND request_id = p_request;
  IF FOUND THEN
    IF done.actor <> auth.uid() OR done.command <> jsonb_build_array('transfer:' || p_action, p) THEN RAISE EXCEPTION 'رقم الطلب مستخدم'; END IF;
    RETURN done.result;
  END IF;
  owner := brand_finance_private.role_for(c) = 'owner';

  IF p_action = 'create' THEN
    v_kind := p->>'kind'; src := nullif(p->>'source', '')::uuid; dst := nullif(p->>'target', '')::uuid;
    IF v_kind NOT IN ('transfer', 'request') OR src IS NULL OR dst IS NULL OR src = dst THEN RAISE EXCEPTION 'اختر مستودعين مختلفين'; END IF;
    IF v_kind = 'request' AND (SELECT payload->>'stockRequests' FROM public.erp_inventory_settings WHERE cafe_id = c) = 'false' THEN RAISE EXCEPTION 'الطلبات المخزنية موقوفة من إعدادات المخزون'; END IF;
    IF (SELECT count(*) FROM aldeem_pack_private.sites s JOIN public.bf_warehouses b ON (b.cafe_id, b.id) = (s.cafe_id, s.warehouse_id)
        WHERE s.cafe_id = c AND s.warehouse_id IN (src, dst) AND b.active) <> 2 THEN RAISE EXCEPTION 'المستودع غير متاح'; END IF;
    IF NOT aldeem_pack_private.may(c, 'create', src)
      OR NOT ((v_kind = 'transfer' AND 'transfer' = ANY (aldeem_pack_private.rights(c, src))) OR (v_kind = 'request' AND 'request' = ANY (aldeem_pack_private.rights(c, dst))))
      THEN RAISE EXCEPTION 'لا تملك صلاحية هذا الإجراء' USING ERRCODE = '42501'; END IF;
    IF EXISTS (SELECT FROM aldeem_pack_private.sites WHERE cafe_id = c AND warehouse_id IN (src, dst) AND center_id IS NULL)
      THEN RAISE EXCEPTION 'حدد مركز التكلفة للمستودعين من إعداداتهما قبل الطلب'; END IF;
    IF jsonb_typeof(p->'lines') IS DISTINCT FROM 'array' OR jsonb_array_length(p->'lines') NOT BETWEEN 1 AND 200 THEN RAISE EXCEPTION 'أضف صنفًا واحدًا على الأقل'; END IF;
    INSERT INTO aldeem_pack_private.transfers (cafe_id, kind, source_id, target_id, status, note, created_by, approved_by, approved_at)
      VALUES (c, v_kind, src, dst, CASE WHEN owner THEN 'approved' ELSE 'requested' END, note, auth.uid(),
        CASE WHEN owner THEN auth.uid() END, CASE WHEN owner THEN now() END) RETURNING * INTO t;
    FOR x IN SELECT * FROM jsonb_array_elements(p->'lines') LOOP
      item := nullif(x->>'item', '')::uuid; qty := (x->>'quantity')::numeric; v_unit := nullif(btrim(coalesce(x->>'unit', '')), '');
      IF item IS NULL OR qty IS NULL OR qty <= 0 OR qty > 1000000 OR round(qty, 3) <> qty OR length(v_unit) > 100 THEN RAISE EXCEPTION 'راجع الأصناف والكميات'; END IF;
      IF NOT EXISTS (SELECT FROM aldeem_pack_private.products pr JOIN public.bf_items bi ON (bi.cafe_id, bi.id) = (pr.cafe_id, pr.item_id)
          WHERE pr.cafe_id = c AND pr.warehouse_id = src AND pr.item_id = item AND bi.active) THEN RAISE EXCEPTION 'أحد الأصناف غير مرتبط بمستودع المصدر'; END IF;
      -- The unit the branch chose, converted to the base unit the ledger counts in
      v_unit := coalesce(v_unit, (SELECT unit FROM public.bf_items WHERE cafe_id = c AND id = item));
      v_factor := aldeem_pack_private.unit_factor(c, item, v_unit);
      IF v_factor IS NULL OR v_factor <= 0 THEN RAISE EXCEPTION 'الوحدة «%» غير متاحة لهذا الصنف', v_unit; END IF;
      IF qty * v_factor > 1000000 OR round(qty * v_factor, 3) <> qty * v_factor THEN RAISE EXCEPTION 'راجع الكمية بعد تحويلها إلى الوحدة الأساسية'; END IF;
      IF EXISTS (SELECT FROM aldeem_pack_private.transfer_lines WHERE cafe_id = c AND transfer_id = t.id AND item_id = item) THEN RAISE EXCEPTION 'الصنف مكرر في الأمر'; END IF;
      INSERT INTO aldeem_pack_private.transfer_lines (cafe_id, transfer_id, item_id, requested, unit_name, unit_factor, unit_quantity)
        VALUES (c, t.id, item, qty * v_factor, v_unit, v_factor, qty);
    END LOOP;
    tid := t.id;
  ELSE
    SELECT * INTO t FROM aldeem_pack_private.transfers WHERE cafe_id = c AND id = tid FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'أمر التحويل غير موجود'; END IF;
    IF t.revision IS DISTINCT FROM (p->>'revision')::int THEN RAISE EXCEPTION 'تغير أمر التحويل أعد فتحه' USING ERRCODE = '40001'; END IF;

    IF p_action IN ('approve', 'reject') THEN
      IF t.status <> 'requested' THEN RAISE EXCEPTION 'الأمر ليس بانتظار الاعتماد'; END IF;
      IF NOT (aldeem_pack_private.may(c, 'approve', t.source_id) AND 'approve' = ANY (aldeem_pack_private.rights(c, t.source_id)))
        THEN RAISE EXCEPTION 'لا تملك صلاحية اعتماد أوامر هذا المستودع' USING ERRCODE = '42501'; END IF;
      IF NOT owner AND t.created_by = auth.uid() THEN RAISE EXCEPTION 'يعتمد الأمر موظف غير الذي أنشأه' USING ERRCODE = '42501'; END IF;
      IF p_action = 'reject' AND v_reason IS NULL THEN RAISE EXCEPTION 'اكتب سبب الرفض'; END IF;
      UPDATE aldeem_pack_private.transfers SET status = CASE WHEN p_action = 'approve' THEN 'approved' ELSE 'rejected' END,
        approved_by = CASE WHEN p_action = 'approve' THEN auth.uid() END, approved_at = CASE WHEN p_action = 'approve' THEN now() END,
        closed_by = CASE WHEN p_action = 'reject' THEN auth.uid() END, closed_at = CASE WHEN p_action = 'reject' THEN now() END,
        reason = CASE WHEN p_action = 'reject' THEN v_reason END, revision = revision + 1
      WHERE cafe_id = c AND id = t.id;

    ELSIF p_action = 'cancel' THEN
      IF t.status NOT IN ('requested', 'approved') THEN RAISE EXCEPTION 'لا يلغى الأمر بعد إرساله'; END IF;
      IF NOT (owner OR t.created_by = auth.uid()
          OR (aldeem_pack_private.may(c, 'approve', t.source_id) AND 'approve' = ANY (aldeem_pack_private.rights(c, t.source_id))))
        THEN RAISE EXCEPTION 'لا تملك صلاحية إلغاء هذا الأمر' USING ERRCODE = '42501'; END IF;
      UPDATE aldeem_pack_private.transfers SET status = 'cancelled', closed_by = auth.uid(), closed_at = now(), reason = v_reason, revision = revision + 1
      WHERE cafe_id = c AND id = t.id;

    ELSIF p_action = 'dispatch' THEN
      IF t.status <> 'approved' THEN RAISE EXCEPTION 'يُرسل الأمر بعد اعتماده'; END IF;
      IF NOT (aldeem_pack_private.may(c, 'update', t.source_id) AND 'transfer' = ANY (aldeem_pack_private.rights(c, t.source_id)))
        THEN RAISE EXCEPTION 'لا تملك صلاحية الإرسال من هذا المستودع' USING ERRCODE = '42501'; END IF;
      IF EXISTS (SELECT FROM aldeem_pack_private.sites WHERE cafe_id = c AND warehouse_id = t.target_id AND center_id IS NULL)
        THEN RAISE EXCEPTION 'حدد مركز التكلفة لمستودع الاستلام من إعداداته قبل الإرسال'; END IF;
      -- An optional courier: an active employee holding «تعديل» on the courier page
      v_courier := nullif(p->>'courier', '')::uuid;
      IF v_courier IS NOT NULL AND NOT aldeem_pack_private.courier_ok(c, v_courier) THEN RAISE EXCEPTION 'المندوب المختار لا يملك صلاحية التوصيل'; END IF;
      SELECT id INTO STRICT transit FROM public.bf_accounts WHERE cafe_id = c AND code = '010203004' AND active AND NOT frozen AND NOT is_group AND deleted_at IS NULL;
      FOR ln IN SELECT * FROM aldeem_pack_private.transfer_lines WHERE cafe_id = c AND transfer_id = t.id ORDER BY item_id FOR UPDATE LOOP
        qty := coalesce((SELECT (e->>'quantity')::numeric FROM jsonb_array_elements(coalesce(p->'lines', '[]'::jsonb)) e WHERE e->>'item' = ln.item_id::text LIMIT 1), ln.requested);
        IF qty IS NULL OR qty < 0 OR qty > ln.requested OR round(qty, 3) <> qty THEN RAISE EXCEPTION 'كمية الإرسال تتجاوز المطلوب'; END IF;
        d := NULL; out_value := 0;
        IF qty > 0 THEN
          d := aldeem_pack_private.move(c, t.source_id, ln.item_id, 'transfer_out', qty, 0, transit, 'تحويل رقم ' || t.number, jsonb_build_object('transferId', t.id));
          out_value := aldeem_pack_private.posted_value(c, d, transit);
        END IF;
        UPDATE aldeem_pack_private.transfer_lines SET sent = qty, sent_value = out_value, out_doc = d WHERE cafe_id = c AND transfer_id = t.id AND item_id = ln.item_id;
      END LOOP;
      IF NOT EXISTS (SELECT FROM aldeem_pack_private.transfer_lines WHERE cafe_id = c AND transfer_id = t.id AND sent > 0) THEN RAISE EXCEPTION 'أدخل كمية لإرسالها'; END IF;
      UPDATE aldeem_pack_private.transfers SET status = 'dispatched', dispatched_by = auth.uid(), dispatched_at = now(), courier_id = v_courier, revision = revision + 1 WHERE cafe_id = c AND id = t.id;

    ELSIF p_action = 'pickup' THEN
      IF t.status <> 'dispatched' OR t.picked_up_at IS NOT NULL THEN RAISE EXCEPTION 'الطلب ليس بانتظار المندوب'; END IF;
      IF NOT aldeem_pack_private.ticked(c, 'workshop-courier', 'update')
          OR NOT EXISTS (SELECT FROM aldeem_pack_private.sites WHERE cafe_id = c AND warehouse_id = t.source_id AND kind = 'workshop')
        THEN RAISE EXCEPTION 'لا تملك صلاحية التوصيل' USING ERRCODE = '42501'; END IF;
      IF t.courier_id IS NOT NULL AND t.courier_id <> auth.uid() THEN RAISE EXCEPTION 'الطلب مسند لمندوب آخر' USING ERRCODE = '42501'; END IF;
      UPDATE aldeem_pack_private.transfers SET courier_id = auth.uid(), picked_up_by = auth.uid(), picked_up_at = now(), revision = revision + 1 WHERE cafe_id = c AND id = t.id;

    ELSIF p_action = 'deliver' THEN
      IF t.status <> 'dispatched' OR t.delivered_at IS NOT NULL THEN RAISE EXCEPTION 'الطلب ليس في الطريق'; END IF;
      IF NOT aldeem_pack_private.ticked(c, 'workshop-courier', 'update') OR t.picked_up_by IS DISTINCT FROM auth.uid()
        THEN RAISE EXCEPTION 'يسلم الطلب المندوب الذي استلمه من المعمل' USING ERRCODE = '42501'; END IF;
      UPDATE aldeem_pack_private.transfers SET delivered_by = auth.uid(), delivered_at = now(), revision = revision + 1 WHERE cafe_id = c AND id = t.id;

    ELSIF p_action = 'receive' THEN
      IF t.status <> 'dispatched' THEN RAISE EXCEPTION 'الأمر لم يُرسل بعد'; END IF;
      IF NOT (aldeem_pack_private.may(c, 'update', t.source_id) AND 'receipt' = ANY (aldeem_pack_private.rights(c, t.target_id)))
        THEN RAISE EXCEPTION 'لا تملك صلاحية الاستلام في هذا المستودع' USING ERRCODE = '42501'; END IF;
      IF NOT owner AND t.dispatched_by = auth.uid() THEN RAISE EXCEPTION 'يستلم الأمر موظف غير الذي أرسله' USING ERRCODE = '42501'; END IF;
      SELECT id INTO STRICT transit FROM public.bf_accounts WHERE cafe_id = c AND code = '010203004' AND active AND NOT frozen AND NOT is_group AND deleted_at IS NULL;
      SELECT id INTO STRICT shortage FROM public.bf_accounts WHERE cafe_id = c AND code = '05020031' AND active AND NOT frozen AND NOT is_group AND deleted_at IS NULL;
      FOR ln IN SELECT * FROM aldeem_pack_private.transfer_lines WHERE cafe_id = c AND transfer_id = t.id AND sent > 0 ORDER BY item_id FOR UPDATE LOOP
        qty := coalesce((SELECT (e->>'quantity')::numeric FROM jsonb_array_elements(coalesce(p->'lines', '[]'::jsonb)) e WHERE e->>'item' = ln.item_id::text LIMIT 1), ln.sent);
        IF qty IS NULL OR qty < 0 OR qty > ln.sent OR round(qty, 3) <> qty THEN RAISE EXCEPTION 'الكمية المستلمة تتجاوز المرسلة'; END IF;
        IF qty < ln.sent AND v_reason IS NULL THEN RAISE EXCEPTION 'اكتب سبب النقص في الاستلام'; END IF;
        d := NULL; in_value := 0; fid := NULL;
        IF qty > 0 THEN
          d := aldeem_pack_private.move(c, t.target_id, ln.item_id, 'transfer_in', qty, CASE WHEN ln.sent > 0 THEN ln.sent_value / ln.sent ELSE 0 END, transit,
            'استلام تحويل رقم ' || t.number, jsonb_build_object('transferId', t.id));
          in_value := aldeem_pack_private.posted_value(c, d, transit);
        END IF;
        -- In transit nets to zero for every line: what did not arrive, or a rounding cent, goes to the shortage account
        gap := coalesce(ln.sent_value, 0) - in_value;
        IF gap <> 0 THEN
          fid := gen_random_uuid();
          INSERT INTO public.bf_documents (id, cafe_id, kind, warehouse_id, note, created_by)
            VALUES (fid, c, 'stock_adjust', t.target_id, left('فرق استلام تحويل رقم ' || t.number || coalesce(' · ' || v_reason, ''), 1000), auth.uid());
          PERFORM brand_finance_private.line(c, fid, shortage, greatest(gap, 0), greatest(-gap, 0));
          PERFORM brand_finance_private.line(c, fid, transit, greatest(-gap, 0), greatest(gap, 0));
        END IF;
        UPDATE aldeem_pack_private.transfer_lines SET received = qty, received_value = in_value, difference_value = gap, in_doc = d, difference_doc = fid
        WHERE cafe_id = c AND transfer_id = t.id AND item_id = ln.item_id;
      END LOOP;
      UPDATE aldeem_pack_private.transfers SET status = 'received', received_by = auth.uid(), received_at = now(), reason = coalesce(v_reason, transfers.reason), revision = revision + 1
      WHERE cafe_id = c AND id = t.id;
    END IF;
    tid := t.id;
  END IF;
  INSERT INTO aldeem_pack_private.requests VALUES (c, p_request, auth.uid(), jsonb_build_array('transfer:' || p_action, p), tid);
  RETURN tid;
END $function$;

COMMIT;
