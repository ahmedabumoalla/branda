-- Khayal Aldeem workshop on transfers: a branch requests products from a workshop warehouse, the workshop accepts or rejects,
-- prepares and sends, and the branch confirms receipt. Stock really moves from the workshop to the branch through the same
-- posting path as every transfer, so the item trail shows it. The workshop pages carry their own ticks, valid only for orders
-- whose source is a workshop warehouse; «التحويلات والتوريد» ticks cover every order. Earlier workshop records stay untouched.
BEGIN;

-- Whether the signed-in person may act on an order from this source (NULL source: on any order, for page-level buttons)
CREATE FUNCTION aldeem_pack_private.may(c uuid, p_action text, p_source uuid) RETURNS boolean LANGUAGE sql STABLE SET search_path TO ''
AS $$
  SELECT aldeem_pack_private.ticked(c, 'inventory-transfers', p_action) OR (
    (p_source IS NULL OR EXISTS (SELECT FROM aldeem_pack_private.sites WHERE cafe_id = c AND warehouse_id = p_source AND kind = 'workshop')) AND (
      (p_action = 'view' AND (aldeem_pack_private.ticked(c, 'workshop-product-order', 'view') OR aldeem_pack_private.ticked(c, 'workshop-branch-requests', 'view') OR aldeem_pack_private.ticked(c, 'workshop-deliveries', 'view')))
      OR (p_action = 'create' AND aldeem_pack_private.ticked(c, 'workshop-product-order', 'create'))
      OR (p_action = 'approve' AND aldeem_pack_private.ticked(c, 'workshop-branch-requests', 'approve'))
      OR (p_action = 'update' AND (aldeem_pack_private.ticked(c, 'workshop-branch-requests', 'update') OR aldeem_pack_private.ticked(c, 'workshop-deliveries', 'update')))));
$$;
CREATE FUNCTION aldeem_pack_private.may_any(c uuid, p_action text) RETURNS boolean LANGUAGE sql STABLE SET search_path TO ''
AS $$ SELECT aldeem_pack_private.may(c, p_action, NULL); $$;

-- Warehouse rights stay open while any warehouse or workshop page is ticked
CREATE OR REPLACE FUNCTION aldeem_pack_private.rights(c uuid, w uuid) RETURNS text[] LANGUAGE plpgsql SET search_path TO ''
AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT EXISTS (SELECT FROM public.cafes WHERE id = c AND slug = 'khayal-aldeem' AND deleted_at IS NULL)
    THEN RAISE EXCEPTION 'هذه المساحة خاصة بحساب الديم' USING ERRCODE = '42501'; END IF;
  IF brand_finance_private.role_for(c) = 'owner' THEN RETURN ARRAY['owner','view','receipt','issue','count','approve','report','items','transfer','request']; END IF;
  IF NOT EXISTS (SELECT FROM public.erp_hr_employees e CROSS JOIN LATERAL aldeem_people_private.employee_actions(e.id) t
      WHERE e.cafe_id = c AND e.user_id = auth.uid() AND e.active AND t.action = 'view'
        AND t.section IN ('inventory-warehouses', 'finance-warehouse-report', 'inventory-transfers', 'workshop-product-order', 'workshop-branch-requests', 'workshop-deliveries')) THEN RETURN '{}'; END IF;
  RETURN coalesce((SELECT a.rights FROM aldeem_pack_private.access a JOIN public.erp_hr_employees e ON (e.cafe_id, e.id) = (a.cafe_id, a.employee_id)
    WHERE a.cafe_id = c AND a.warehouse_id = w AND e.active AND e.user_id = auth.uid()), '{}');
END $$;

CREATE OR REPLACE FUNCTION public.aldeem_transfer_write(p_cafe uuid, p_request uuid, p_action text, p jsonb) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $$
DECLARE
  c uuid := p_cafe; t aldeem_pack_private.transfers; tid uuid := nullif(p->>'id', '')::uuid; done aldeem_pack_private.requests;
  src uuid; dst uuid; owner boolean; x jsonb; ln aldeem_pack_private.transfer_lines; item uuid; qty numeric; d uuid; fid uuid;
  out_value numeric; in_value numeric; gap numeric; transit uuid; shortage uuid; v_kind text;
  note text := btrim(coalesce(p->>'note', '')); v_reason text := nullif(btrim(coalesce(p->>'reason', '')), '');
BEGIN
  IF p_request IS NULL OR p_action NOT IN ('create', 'approve', 'reject', 'dispatch', 'receive', 'cancel')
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
    IF (SELECT count(*) FROM aldeem_pack_private.sites s JOIN public.bf_warehouses b ON (b.cafe_id, b.id) = (s.cafe_id, s.warehouse_id)
        WHERE s.cafe_id = c AND s.warehouse_id IN (src, dst) AND b.active) <> 2 THEN RAISE EXCEPTION 'المستودع غير متاح'; END IF;
    IF NOT aldeem_pack_private.may(c, 'create', src)
      OR NOT ((v_kind = 'transfer' AND 'transfer' = ANY (aldeem_pack_private.rights(c, src))) OR (v_kind = 'request' AND 'request' = ANY (aldeem_pack_private.rights(c, dst))))
      THEN RAISE EXCEPTION 'لا تملك صلاحية هذا الإجراء' USING ERRCODE = '42501'; END IF;
    IF jsonb_typeof(p->'lines') IS DISTINCT FROM 'array' OR jsonb_array_length(p->'lines') NOT BETWEEN 1 AND 200 THEN RAISE EXCEPTION 'أضف صنفًا واحدًا على الأقل'; END IF;
    INSERT INTO aldeem_pack_private.transfers (cafe_id, kind, source_id, target_id, status, note, created_by, approved_by, approved_at)
      VALUES (c, v_kind, src, dst, CASE WHEN owner THEN 'approved' ELSE 'requested' END, note, auth.uid(),
        CASE WHEN owner THEN auth.uid() END, CASE WHEN owner THEN now() END) RETURNING * INTO t;
    FOR x IN SELECT * FROM jsonb_array_elements(p->'lines') LOOP
      item := nullif(x->>'item', '')::uuid; qty := (x->>'quantity')::numeric;
      IF item IS NULL OR qty IS NULL OR qty <= 0 OR qty > 1000000 OR round(qty, 3) <> qty THEN RAISE EXCEPTION 'راجع الأصناف والكميات'; END IF;
      IF NOT EXISTS (SELECT FROM aldeem_pack_private.products pr JOIN public.bf_items bi ON (bi.cafe_id, bi.id) = (pr.cafe_id, pr.item_id)
          WHERE pr.cafe_id = c AND pr.warehouse_id = src AND pr.item_id = item AND bi.active) THEN RAISE EXCEPTION 'أحد الأصناف غير مرتبط بمستودع المصدر'; END IF;
      IF EXISTS (SELECT FROM aldeem_pack_private.transfer_lines WHERE cafe_id = c AND transfer_id = t.id AND item_id = item) THEN RAISE EXCEPTION 'الصنف مكرر في الأمر'; END IF;
      INSERT INTO aldeem_pack_private.transfer_lines (cafe_id, transfer_id, item_id, requested) VALUES (c, t.id, item, qty);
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
      SELECT id INTO STRICT transit FROM public.bf_accounts WHERE cafe_id = c AND code = '010203003' AND active AND NOT frozen AND NOT is_group AND deleted_at IS NULL;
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
      UPDATE aldeem_pack_private.transfers SET status = 'dispatched', dispatched_by = auth.uid(), dispatched_at = now(), revision = revision + 1 WHERE cafe_id = c AND id = t.id;

    ELSIF p_action = 'receive' THEN
      IF t.status <> 'dispatched' THEN RAISE EXCEPTION 'الأمر لم يُرسل بعد'; END IF;
      IF NOT (aldeem_pack_private.may(c, 'update', t.source_id) AND 'receipt' = ANY (aldeem_pack_private.rights(c, t.target_id)))
        THEN RAISE EXCEPTION 'لا تملك صلاحية الاستلام في هذا المستودع' USING ERRCODE = '42501'; END IF;
      IF NOT owner AND t.dispatched_by = auth.uid() THEN RAISE EXCEPTION 'يستلم الأمر موظف غير الذي أرسله' USING ERRCODE = '42501'; END IF;
      SELECT id INTO STRICT transit FROM public.bf_accounts WHERE cafe_id = c AND code = '010203003' AND active AND NOT frozen AND NOT is_group AND deleted_at IS NULL;
      SELECT id INTO STRICT shortage FROM public.bf_accounts WHERE cafe_id = c AND code = '05020012' AND active AND NOT frozen AND NOT is_group AND deleted_at IS NULL;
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
END $$;


CREATE OR REPLACE FUNCTION public.aldeem_transfer_read(p_cafe uuid, p_mode text, p_id uuid DEFAULT NULL, p_filter jsonb DEFAULT '{}'::jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO ''
AS $$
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
        'update', aldeem_pack_private.may_any(c, 'update'), 'owner', owner));

  ELSIF p_mode = 'catalog' THEN
    IF NOT (owner OR 'view' = ANY (aldeem_pack_private.rights(c, p_id)) OR EXISTS (SELECT FROM aldeem_pack_private.access a JOIN public.erp_hr_employees e ON (e.cafe_id, e.id) = (a.cafe_id, a.employee_id)
        WHERE a.cafe_id = c AND e.user_id = auth.uid() AND e.active AND 'request' = ANY (a.rights)))
      THEN RAISE EXCEPTION 'المستودع غير متاح' USING ERRCODE = '42501'; END IF;
    RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', i.id, 'name', i.name, 'sku', i.sku, 'barcode', i.barcode, 'unit', i.unit, 'quantity', coalesce(st.quantity, 0)) ORDER BY i.name)
      FROM aldeem_pack_private.products pr JOIN public.bf_items i ON (i.cafe_id, i.id) = (pr.cafe_id, pr.item_id)
      LEFT JOIN public.bf_stock st ON (st.cafe_id, st.warehouse_id, st.item_id) = (c, p_id, i.id)
      WHERE pr.cafe_id = c AND pr.warehouse_id = p_id AND i.active), '[]'::jsonb);

  ELSIF p_mode = 'list' THEN
    RETURN coalesce((SELECT jsonb_agg(row ORDER BY created_at DESC) FROM (
      SELECT jsonb_build_object('id', x.id, 'number', x.number, 'kind', x.kind, 'status', x.status, 'source', sb.name, 'target', tb.name,
        'lines', (SELECT count(*) FROM aldeem_pack_private.transfer_lines l WHERE l.cafe_id = c AND l.transfer_id = x.id),
        'value', (SELECT coalesce(sum(l.sent_value), 0) FROM aldeem_pack_private.transfer_lines l WHERE l.cafe_id = c AND l.transfer_id = x.id),
        'createdAt', x.created_at, 'createdBy', aldeem_pack_private.person(c, x.created_by), 'sourceKind', ss.kind, 'targetKind', ts.kind) row, x.created_at
      FROM aldeem_pack_private.transfers x
      JOIN public.bf_warehouses sb ON (sb.cafe_id, sb.id) = (x.cafe_id, x.source_id) JOIN public.bf_warehouses tb ON (tb.cafe_id, tb.id) = (x.cafe_id, x.target_id)
      JOIN aldeem_pack_private.sites ss ON (ss.cafe_id, ss.warehouse_id) = (x.cafe_id, x.source_id) JOIN aldeem_pack_private.sites ts ON (ts.cafe_id, ts.warehouse_id) = (x.cafe_id, x.target_id)
      WHERE x.cafe_id = c AND (status_filter IS NULL OR x.status = status_filter) AND (scope_filter IS NULL OR (scope_filter = 'workshop') = (ss.kind = 'workshop'))
        AND aldeem_pack_private.may(c, 'view', x.source_id)
        AND (owner OR 'view' = ANY (aldeem_pack_private.rights(c, x.source_id)) OR 'view' = ANY (aldeem_pack_private.rights(c, x.target_id)))
      ORDER BY x.created_at DESC LIMIT 300) q), '[]'::jsonb);

  ELSIF p_mode = 'detail' THEN
    SELECT * INTO t FROM aldeem_pack_private.transfers WHERE cafe_id = c AND id = p_id;
    IF NOT FOUND OR NOT aldeem_pack_private.may(c, 'view', t.source_id) OR NOT (owner OR 'view' = ANY (aldeem_pack_private.rights(c, t.source_id)) OR 'view' = ANY (aldeem_pack_private.rights(c, t.target_id)))
      THEN RAISE EXCEPTION 'أمر التحويل غير متاح' USING ERRCODE = '42501'; END IF;
    RETURN jsonb_build_object('id', t.id, 'number', t.number, 'kind', t.kind, 'status', t.status, 'note', t.note, 'reason', t.reason, 'revision', t.revision,
      'source', jsonb_build_object('id', t.source_id, 'name', (SELECT name FROM public.bf_warehouses WHERE cafe_id = c AND id = t.source_id)),
      'target', jsonb_build_object('id', t.target_id, 'name', (SELECT name FROM public.bf_warehouses WHERE cafe_id = c AND id = t.target_id)),
      'timeline', jsonb_build_object(
        'created', jsonb_build_object('at', t.created_at, 'by', aldeem_pack_private.person(c, t.created_by)),
        'approved', CASE WHEN t.approved_at IS NOT NULL THEN jsonb_build_object('at', t.approved_at, 'by', aldeem_pack_private.person(c, t.approved_by)) END,
        'dispatched', CASE WHEN t.dispatched_at IS NOT NULL THEN jsonb_build_object('at', t.dispatched_at, 'by', aldeem_pack_private.person(c, t.dispatched_by)) END,
        'received', CASE WHEN t.received_at IS NOT NULL THEN jsonb_build_object('at', t.received_at, 'by', aldeem_pack_private.person(c, t.received_by)) END,
        'closed', CASE WHEN t.closed_at IS NOT NULL THEN jsonb_build_object('at', t.closed_at, 'by', aldeem_pack_private.person(c, t.closed_by)) END),
      'lines', coalesce((SELECT jsonb_agg(jsonb_build_object('item', l.item_id, 'name', i.name, 'sku', i.sku, 'unit', i.unit, 'requested', l.requested, 'sent', l.sent, 'received', l.received,
          'sentValue', l.sent_value, 'difference', l.difference_value, 'available', coalesce(st.quantity, 0)) ORDER BY i.name)
        FROM aldeem_pack_private.transfer_lines l JOIN public.bf_items i ON (i.cafe_id, i.id) = (l.cafe_id, l.item_id)
        LEFT JOIN public.bf_stock st ON (st.cafe_id, st.warehouse_id, st.item_id) = (c, t.source_id, l.item_id)
        WHERE l.cafe_id = c AND l.transfer_id = t.id), '[]'::jsonb),
      'can', jsonb_build_object(
        'approve', t.status = 'requested' AND aldeem_pack_private.may(c, 'approve', t.source_id) AND 'approve' = ANY (aldeem_pack_private.rights(c, t.source_id)) AND (owner OR t.created_by <> auth.uid()),
        'dispatch', t.status = 'approved' AND aldeem_pack_private.may(c, 'update', t.source_id) AND 'transfer' = ANY (aldeem_pack_private.rights(c, t.source_id)),
        'receive', t.status = 'dispatched' AND aldeem_pack_private.may(c, 'update', t.source_id) AND 'receipt' = ANY (aldeem_pack_private.rights(c, t.target_id)) AND (owner OR t.dispatched_by <> auth.uid()),
        'cancel', t.status IN ('requested', 'approved') AND (owner OR t.created_by = auth.uid() OR (aldeem_pack_private.may(c, 'approve', t.source_id) AND 'approve' = ANY (aldeem_pack_private.rights(c, t.source_id))))));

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
END $$;


CREATE OR REPLACE FUNCTION aldeem_people_private.page_matrix() RETURNS TABLE(section text, action text, kind text, a text, b text) LANGUAGE sql IMMUTABLE SET search_path TO ''
AS $$ VALUES
('overview','view','key','reports.read',NULL),
('overview','view','erp','reports','read'),
('sales-invoices','view','key','sales.read',NULL),
('sales-invoices','create','key','sales.create',NULL),
('sales-invoices','update','key','sales.update',NULL),
('sales-invoices','pay','key','sales.pay',NULL),
('sales-invoices','delete','key','sales.delete',NULL),
('sales-quotes','view','key','sales.read',NULL),
('sales-quotes','create','key','sales.create',NULL),
('sales-quotes','update','key','sales.update',NULL),
('sales-returns','view','key','sales.read',NULL),
('sales-returns','return','key','sales.return',NULL),
('purchase-invoices','view','key','purchases.read',NULL),
('purchase-invoices','view','key','suppliers.read',NULL),
('purchase-invoices','view','erp','purchases','read'),
('purchase-invoices','create','key','purchases.create',NULL),
('purchase-invoices','create','erp','purchases','create'),
('purchase-invoices','update','key','purchases.update',NULL),
('purchase-invoices','update','erp','purchases','update'),
('purchase-invoices','delete','key','purchases.delete',NULL),
('purchase-invoices','delete','erp','purchases','delete'),
('purchase-invoices','approve','key','purchases.approve',NULL),
('purchase-invoices','approve','erp','purchases','approve'),
('purchase-requests','view','key','purchases.read',NULL),
('purchase-requests','view','key','suppliers.read',NULL),
('purchase-requests','view','erp','purchases','read'),
('purchase-requests','create','key','purchases.create',NULL),
('purchase-requests','create','erp','purchases','create'),
('purchase-requests','update','key','purchases.update',NULL),
('purchase-requests','update','erp','purchases','update'),
('purchase-requests','delete','key','purchases.delete',NULL),
('purchase-requests','delete','erp','purchases','delete'),
('purchase-requests','approve','key','purchases.approve',NULL),
('purchase-requests','approve','erp','purchases','approve'),
('purchase-orders','view','key','purchases.read',NULL),
('purchase-orders','view','key','suppliers.read',NULL),
('purchase-orders','view','erp','purchases','read'),
('purchase-orders','create','key','purchases.create',NULL),
('purchase-orders','create','erp','purchases','create'),
('purchase-orders','update','key','purchases.update',NULL),
('purchase-orders','update','erp','purchases','update'),
('purchase-orders','delete','key','purchases.delete',NULL),
('purchase-orders','delete','erp','purchases','delete'),
('purchase-orders','approve','key','purchases.approve',NULL),
('purchase-orders','approve','erp','purchases','approve'),
('purchase-returns','view','key','purchases.read',NULL),
('purchase-returns','view','erp','purchases','read'),
('purchase-returns','return','key','purchases.return',NULL),
('pos-main-settings','view','key','pos.read',NULL),
('branch-pos-management','view','key','pos.read',NULL),
('branch-pos-management','view','key','shifts.read',NULL),
('branch-pos-management','create','key','pos.create',NULL),
('branch-pos-management','create','key','shifts.create',NULL),
('branch-pos-management','update','key','shifts.update',NULL),
('branch-pos-management','approve','key','shifts.approve',NULL),
('pos-active-shifts','view','key','pos.read',NULL),
('pos-active-shifts','view','key','shifts.read',NULL),
('pos-active-shifts','create','key','pos.create',NULL),
('pos-active-shifts','create','key','shifts.create',NULL),
('pos-active-shifts','update','key','shifts.update',NULL),
('pos-active-shifts','approve','key','shifts.approve',NULL),
('pos-price-management','view','key','pos.read',NULL),
('inventory-products','view','key','inventory.read',NULL),
('inventory-products','view','erp','inventory','read'),
('inventory-products','create','key','inventory.create',NULL),
('inventory-products','create','erp','inventory','create'),
('inventory-products','update','key','inventory.update',NULL),
('inventory-products','update','erp','inventory','update'),
('inventory-products','delete','key','inventory.delete',NULL),
('inventory-products','delete','erp','inventory','delete'),
('inventory-products','import','key','inventory.create',NULL),
('inventory-products','import','erp','inventory','create'),
('inventory-warehouses','view','key','inventory.read',NULL),
('inventory-warehouses','view','erp','inventory','read'),
('inventory-transfers','view','key','inventory.read',NULL),
('inventory-transfers','view','erp','inventory','read'),
('inventory-transfers','create','key','inventory.create',NULL),
('inventory-transfers','update','key','inventory.update',NULL),
('inventory-transfers','approve','key','inventory.approve',NULL),
('inventory-disposal-orders','view','key','inventory.read',NULL),
('inventory-disposal-orders','view','erp','inventory','read'),
('inventory-disposal-orders','create','key','inventory.create',NULL),
('inventory-disposal-orders','create','erp','inventory','create'),
('inventory-disposal-orders','approve','key','inventory.approve',NULL),
('inventory-disposal-orders','approve','erp','inventory','approve'),
('producer-sales','view','key','sales.read',NULL),
('producer-returns','view','key','sales.read',NULL),
('producer-settlements','view','key','sales.read',NULL),
('producer-accounts','view','key','sales.read',NULL),
('franchise-partners','view','key','sales.read',NULL),
('franchise-products','view','key','sales.read',NULL),
('franchise-agreements','view','key','sales.read',NULL),
('franchise-settlements','view','key','sales.read',NULL),
('workshop-product-order','view','key','inventory.read',NULL),
('workshop-product-order','view','erp','inventory','read'),
('workshop-product-order','create','key','inventory.create',NULL),
('workshop-branch-requests','view','key','inventory.read',NULL),
('workshop-branch-requests','view','erp','inventory','read'),
('workshop-branch-requests','approve','key','inventory.approve',NULL),
('workshop-branch-requests','update','key','inventory.update',NULL),
('workshop-deliveries','view','key','inventory.read',NULL),
('workshop-deliveries','view','erp','inventory','read'),
('workshop-deliveries','update','key','inventory.update',NULL),
('customer-management','view','key','loyalty.read',NULL),
('customer-management','view','erp','customers','read'),
('customer-management','create','erp','customers','create'),
('customer-management','update','erp','customers','update'),
('customer-balances','view','key','loyalty.read',NULL),
('customer-balances','view','erp','customers','read'),
('customer-points','view','key','loyalty.read',NULL),
('customer-points','create','key','loyalty.stamp',NULL),
('customer-points','create','key','loyalty.redeem',NULL),
('manufacturing-monitor','view','key','inventory.read',NULL),
('manufacturing-monitor','view','erp','manufacturing','read'),
('manufacturing-monitor','create','erp','manufacturing','create'),
('manufacturing-monitor','update','erp','manufacturing','update'),
('manufacturing-operations','view','key','inventory.read',NULL),
('manufacturing-operations','view','erp','manufacturing','read'),
('manufacturing-operations','create','erp','manufacturing','create'),
('manufacturing-operations','update','erp','manufacturing','update'),
('manufacturing-quality','view','key','inventory.read',NULL),
('manufacturing-quality','view','erp','manufacturing','read'),
('manufacturing-quality','create','erp','manufacturing','create'),
('manufacturing-quality','update','erp','manufacturing','update'),
('manufacturing-quality-reports','view','key','inventory.read',NULL),
('manufacturing-quality-reports','view','erp','manufacturing','read'),
('manufacturing-batches','view','key','inventory.read',NULL),
('manufacturing-batches','view','erp','manufacturing','read'),
('finance-warehouse-report','view','key','inventory.read',NULL),
('finance-warehouse-report','view','key','reports.read',NULL),
('finance-warehouse-report','view','erp','inventory','read'),
('finance-warehouse-report','view','erp','reports','read'),
('finance-treasuries','view','key','finance.read',NULL),
('finance-treasuries','view','erp','finance','read'),
('finance-treasuries','create','key','finance.create',NULL),
('finance-treasuries','create','erp','finance','create'),
('finance-treasuries','approve','key','finance.approve',NULL),
('finance-treasuries','approve','erp','finance','approve'),
('finance-journal','view','key','accounting.read',NULL),
('finance-journal','view','erp','accounting','read'),
('finance-journal','create','key','accounting.create',NULL),
('finance-journal','create','erp','accounting','create'),
('finance-journal','update','key','accounting.update',NULL),
('finance-journal','update','erp','accounting','update'),
('finance-journal','delete','key','accounting.delete',NULL),
('finance-journal','delete','erp','accounting','delete'),
('finance-journal','approve','key','accounting.approve',NULL),
('finance-journal','approve','erp','accounting','approve'),
('finance-reports','view','key','accounting.read',NULL),
('finance-reports','view','key','reports.read',NULL),
('finance-reports','view','erp','accounting','read'),
('finance-reports','view','erp','reports','read'),
('finance-disbursements','view','key','finance.read',NULL),
('finance-disbursements','view','erp','finance','read'),
('finance-disbursements','create','key','finance.create',NULL),
('finance-disbursements','create','erp','finance','create'),
('finance-disbursements','update','key','finance.update',NULL),
('finance-disbursements','update','erp','finance','update'),
('finance-disbursements','delete','key','finance.delete',NULL),
('finance-disbursements','delete','erp','finance','delete'),
('finance-disbursements','approve','key','finance.approve',NULL),
('finance-disbursements','approve','erp','finance','approve'),
('finance-receipts','view','key','finance.read',NULL),
('finance-receipts','view','erp','finance','read'),
('finance-receipts','create','key','finance.create',NULL),
('finance-receipts','create','erp','finance','create'),
('finance-receipts','update','key','finance.update',NULL),
('finance-receipts','update','erp','finance','update'),
('finance-receipts','delete','key','finance.delete',NULL),
('finance-receipts','delete','erp','finance','delete'),
('finance-receipts','approve','key','finance.approve',NULL),
('finance-receipts','approve','erp','finance','approve'),
('finance-chart-of-accounts','view','key','accounting.read',NULL),
('finance-chart-of-accounts','view','erp','accounting','read'),
('finance-chart-of-accounts','create','key','accounting.create',NULL),
('finance-chart-of-accounts','create','erp','accounting','create'),
('finance-chart-of-accounts','update','key','accounting.update',NULL),
('finance-chart-of-accounts','update','erp','accounting','update'),
('finance-chart-of-accounts','delete','key','accounting.delete',NULL),
('finance-chart-of-accounts','delete','erp','accounting','delete'),
('finance-cost-centers','view','key','accounting.read',NULL),
('finance-cost-centers','view','erp','accounting','read'),
('finance-cost-centers','create','key','accounting.create',NULL),
('finance-cost-centers','create','erp','accounting','create'),
('finance-cost-centers','update','key','accounting.update',NULL),
('finance-cost-centers','update','erp','accounting','update'),
('finance-cost-centers','delete','key','accounting.delete',NULL),
('finance-cost-centers','delete','erp','accounting','delete'),
('employee-management','view','erp','hr','read'),
('employee-management','create','erp','hr','create'),
('employee-management','update','erp','hr','update'),
('employee-management','update','erp','hr','files'),
('employee-management','delete','erp','hr','delete'),
('employee-departments','view','erp','organization','read'),
('employee-departments','create','erp','organization','create'),
('employee-departments','update','erp','organization','update'),
('employee-departments','delete','erp','organization','delete'),
('employee-designations','view','erp','organization','read'),
('employee-designations','create','erp','organization','create'),
('employee-designations','update','erp','organization','update'),
('employee-designations','delete','erp','organization','delete'),
('employee-types','view','erp','organization','read'),
('employee-types','create','erp','organization','create'),
('employee-types','update','erp','organization','update'),
('employee-types','delete','erp','organization','delete'),
('employee-organization','view','erp','organization','read'),
('employee-schedules','view','erp','attendance','read'),
('employee-schedules','create','erp','attendance','create'),
('employee-schedules','update','erp','attendance','update'),
('employee-schedules','approve','erp','attendance','approve'),
('employee-payroll','view','erp','payroll','read'),
('employee-payroll','create','erp','payroll','create'),
('employee-payroll','update','erp','payroll','update'),
('employee-payroll','approve','erp','payroll','approve'),
('branch-management','view','erp','branches','read'),
('branch-management','create','erp','branches','create'),
('branch-management','update','erp','branches','update'),
('branch-management','delete','erp','branches','delete')
$$;

DO $resync$
DECLARE e uuid;
BEGIN
  FOR e IN SELECT id FROM public.erp_hr_employees WHERE cafe_id = aldeem_people_private.cafe() LOOP
    PERFORM aldeem_people_private.sync_role(e); PERFORM aldeem_people_private.sync_staff(e);
  END LOOP;
END $resync$;

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA aldeem_pack_private FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION aldeem_people_private.page_matrix() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.aldeem_transfer_write(uuid, uuid, text, jsonb), public.aldeem_transfer_read(uuid, text, uuid, jsonb) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.aldeem_transfer_write(uuid, uuid, text, jsonb), public.aldeem_transfer_read(uuid, text, uuid, jsonb) TO authenticated;
COMMIT;
