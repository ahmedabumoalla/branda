-- Khayal Aldeem: a productive family's goods are recorded at the counter without prices (user's word of 2026-12-05
-- «نفذ مع استلام»). The cashier records the family, the products and the quantities only; nothing enters the
-- warehouse and nothing is owed yet. Whoever holds «استلام منتجات الأسر» approves it from the dashboard with the
-- costs, which runs the ordinary family receipt (stock in at cost, amount owed to the family), or rejects it.
BEGIN;

CREATE TABLE aldeem_family_private.counter_receipts (
  cafe_id uuid NOT NULL, id uuid NOT NULL DEFAULT gen_random_uuid(), number bigint GENERATED ALWAYS AS IDENTITY,
  request_id uuid NOT NULL, family_id uuid NOT NULL REFERENCES public.erp_families(id), warehouse_id uuid NOT NULL, branch_id uuid,
  lines jsonb NOT NULL CHECK (jsonb_typeof(lines) = 'array' AND jsonb_array_length(lines) BETWEEN 1 AND 100),
  note text NOT NULL DEFAULT '' CHECK (length(note) <= 1000),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  created_by uuid NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
  decided_by uuid, decided_at timestamptz, receipt_id uuid, reason text CHECK (reason IS NULL OR length(reason) <= 500),
  PRIMARY KEY (cafe_id, id), UNIQUE (cafe_id, request_id),
  FOREIGN KEY (cafe_id, warehouse_id) REFERENCES aldeem_pack_private.sites
);
CREATE INDEX ON aldeem_family_private.counter_receipts (cafe_id, status, created_at DESC);
REVOKE ALL ON aldeem_family_private.counter_receipts FROM PUBLIC, anon, authenticated, service_role;

-- Who may record at the counter: a seller on a point of sale, or whoever may receive family goods
CREATE FUNCTION aldeem_family_private.counter_allowed(c uuid) RETURNS boolean LANGUAGE sql STABLE SET search_path TO ''
AS $$ SELECT brand_finance_private.role_for(c) = 'owner' OR aldeem_pack_private.ticked(c, 'branch-pos-management', 'create')
  OR aldeem_pack_private.ticked(c, 'producer-receiving', 'create'); $$;
REVOKE ALL ON FUNCTION aldeem_family_private.counter_allowed(uuid) FROM PUBLIC, anon, authenticated, service_role;

-- The families and their products for the counter form, without any cost
CREATE FUNCTION public.aldeem_family_counter_options(p_cafe uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO ''
AS $$
DECLARE c uuid := p_cafe;
BEGIN
  IF auth.uid() IS NULL OR c IS DISTINCT FROM aldeem_people_private.cafe() OR NOT aldeem_family_private.counter_allowed(c)
    THEN RAISE EXCEPTION 'لا تملك صلاحية تسجيل استلام من الأسر' USING ERRCODE = '42501'; END IF;
  RETURN jsonb_build_object('families', coalesce((SELECT jsonb_agg(jsonb_build_object('id', x.id, 'name', p.name,
      'items', coalesce((SELECT jsonb_agg(jsonb_build_object('id', i.id, 'name', i.name, 'sku', i.sku, 'barcode', i.barcode, 'unit', i.unit) ORDER BY i.name)
        FROM public.erp_family_items y JOIN public.bf_items i ON (i.cafe_id, i.id) = (y.cafe_id, y.item_id) WHERE y.cafe_id = c AND y.family_id = x.id AND i.active), '[]'::jsonb))
      ORDER BY p.name)
    FROM public.erp_families x JOIN public.bf_parties p ON (p.cafe_id, p.id) = (x.cafe_id, x.supplier_id) WHERE x.cafe_id = c AND x.active), '[]'::jsonb));
END $$;
REVOKE ALL ON FUNCTION public.aldeem_family_counter_options(uuid) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.aldeem_family_counter_options(uuid) TO authenticated;

-- The cashier records what arrived: family, products and quantities. Nothing moves until it is approved
CREATE FUNCTION public.aldeem_family_counter_receive(p_cafe uuid, p_request uuid, p jsonb) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $$
DECLARE c uuid := p_cafe; f public.erp_families; site aldeem_pack_private.sites; x jsonb; item uuid; qty numeric; seen uuid[] := '{}';
  clean jsonb := '[]'::jsonb; v_note text := btrim(coalesce(p->>'note', '')); w uuid; prior aldeem_family_private.counter_receipts; result uuid;
BEGIN
  IF p_request IS NULL OR jsonb_typeof(p) IS DISTINCT FROM 'object' OR octet_length(p::text) > 30000 OR length(v_note) > 1000 THEN RAISE EXCEPTION 'طلب غير صالح'; END IF;
  IF auth.uid() IS NULL OR c IS DISTINCT FROM aldeem_people_private.cafe() OR NOT aldeem_family_private.counter_allowed(c)
    THEN RAISE EXCEPTION 'لا تملك صلاحية تسجيل استلام من الأسر' USING ERRCODE = '42501'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(c::text, 60412));
  SELECT * INTO prior FROM aldeem_family_private.counter_receipts WHERE cafe_id = c AND request_id = p_request;
  IF FOUND THEN
    IF prior.created_by <> auth.uid() THEN RAISE EXCEPTION 'رقم الطلب مستخدم'; END IF;
    RETURN prior.id;
  END IF;
  SELECT * INTO f FROM public.erp_families WHERE cafe_id = c AND id = nullif(p->>'family', '')::uuid;
  IF NOT FOUND OR NOT f.active THEN RAISE EXCEPTION 'اختر الأسرة المنتجة'; END IF;
  w := nullif(p->>'warehouse', '')::uuid;
  SELECT * INTO site FROM aldeem_pack_private.sites WHERE cafe_id = c AND warehouse_id = w;
  IF NOT FOUND THEN RAISE EXCEPTION 'مستودع نقطة البيع غير معروف'; END IF;
  IF jsonb_typeof(p->'lines') IS DISTINCT FROM 'array' OR jsonb_array_length(p->'lines') NOT BETWEEN 1 AND 100 THEN RAISE EXCEPTION 'أضف صنفًا واحدًا على الأقل'; END IF;
  FOR x IN SELECT * FROM jsonb_array_elements(p->'lines') LOOP
    item := nullif(x->>'item', '')::uuid; qty := (x->>'quantity')::numeric;
    IF item IS NULL OR qty IS NULL OR qty <= 0 OR qty > 1000000 OR round(qty, 3) <> qty THEN RAISE EXCEPTION 'راجع الأصناف والكميات'; END IF;
    IF item = ANY (seen) THEN RAISE EXCEPTION 'الصنف مكرر في الاستلام'; END IF;
    IF NOT EXISTS (SELECT 1 FROM public.erp_family_items y WHERE y.cafe_id = c AND y.family_id = f.id AND y.item_id = item)
      THEN RAISE EXCEPTION 'كل أصناف الاستلام يجب أن تكون من منتجات هذه الأسرة'; END IF;
    seen := seen || item; clean := clean || jsonb_build_array(jsonb_build_object('item', item, 'quantity', qty));
  END LOOP;
  INSERT INTO aldeem_family_private.counter_receipts (cafe_id, request_id, family_id, warehouse_id, branch_id, lines, note, created_by)
    VALUES (c, p_request, f.id, w, site.branch_id, clean, v_note, auth.uid()) RETURNING id INTO result;
  INSERT INTO public.erp_family_events (cafe_id, family_id, action, payload, actor)
    VALUES (c, f.id, 'counter_receipt', jsonb_build_object('id', result, 'warehouseId', w, 'lines', jsonb_array_length(clean)), auth.uid());
  RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.aldeem_family_counter_receive(uuid, uuid, jsonb) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.aldeem_family_counter_receive(uuid, uuid, jsonb) TO authenticated;

-- The counter receipts for whoever may approve family receipts: what came, from whom, by whom, with the usual cost
CREATE FUNCTION public.aldeem_family_counter_list(p_cafe uuid, p_status text DEFAULT 'pending') RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO ''
AS $$
DECLARE c uuid := p_cafe;
BEGIN
  IF auth.uid() IS NULL OR c IS DISTINCT FROM aldeem_people_private.cafe() OR NOT (brand_finance_private.role_for(c) = 'owner' OR aldeem_family_private.ticked(c, 'producer-receiving', 'view'))
    THEN RAISE EXCEPTION 'هذه الصفحة ليست ضمن صلاحياتك' USING ERRCODE = '42501'; END IF;
  IF p_status NOT IN ('pending', 'approved', 'rejected') THEN RAISE EXCEPTION 'طلب غير صالح'; END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', r.id, 'number', r.number, 'at', r.created_at, 'status', r.status,
      'familyId', r.family_id, 'family', p.name, 'mode', coalesce(x.payload->>'defaultMode', 'after_sale'),
      'warehouseId', r.warehouse_id, 'warehouse', w.name, 'note', r.note, 'reason', r.reason, 'receiptId', r.receipt_id,
      'by', coalesce((SELECT nullif(btrim(concat_ws(' ', e.first_name, e.last_name)), '') FROM public.erp_hr_employees e WHERE e.cafe_id = c AND e.user_id = r.created_by LIMIT 1), 'مالك الحساب'),
      'lines', (SELECT jsonb_agg(jsonb_build_object('item', l->>'item', 'name', i.name, 'unit', i.unit, 'quantity', (l->>'quantity')::numeric,
          'cost', (SELECT ln.unit_cost FROM aldeem_family_private.receipt_lines ln JOIN aldeem_family_private.receipts rc ON (rc.cafe_id, rc.id) = (ln.cafe_id, ln.receipt_id)
            WHERE ln.cafe_id = c AND ln.item_id = i.id AND rc.family_id = r.family_id ORDER BY rc.created_at DESC LIMIT 1)))
        FROM jsonb_array_elements(r.lines) l JOIN public.bf_items i ON i.cafe_id = c AND i.id = (l->>'item')::uuid))
      ORDER BY r.created_at DESC)
    FROM (SELECT * FROM aldeem_family_private.counter_receipts WHERE cafe_id = c AND status = p_status ORDER BY created_at DESC LIMIT 100) r
    JOIN public.erp_families x ON x.id = r.family_id JOIN public.bf_parties p ON (p.cafe_id, p.id) = (x.cafe_id, x.supplier_id)
    JOIN public.bf_warehouses w ON (w.cafe_id, w.id) = (r.cafe_id, r.warehouse_id)), '[]'::jsonb);
END $$;
REVOKE ALL ON FUNCTION public.aldeem_family_counter_list(uuid, text) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.aldeem_family_counter_list(uuid, text) TO authenticated;

-- Approve turns it into the ordinary family receipt with the costs the approver entered (quantities may be corrected);
-- the receipt checks its own permissions and the warehouse «وارد» right. Reject keeps the record with its reason
CREATE FUNCTION public.aldeem_family_counter_decide(p_cafe uuid, p_request uuid, p_id uuid, p_decision text, p jsonb) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $$
DECLARE c uuid := p_cafe; r aldeem_family_private.counter_receipts; receipt uuid; why text := btrim(coalesce(p->>'reason', ''));
BEGIN
  IF p_request IS NULL OR p_id IS NULL OR p_decision NOT IN ('approve', 'reject') OR jsonb_typeof(p) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'طلب غير صالح'; END IF;
  IF auth.uid() IS NULL OR c IS DISTINCT FROM aldeem_people_private.cafe() OR NOT (brand_finance_private.role_for(c) = 'owner' OR aldeem_family_private.ticked(c, 'producer-receiving', 'create'))
    THEN RAISE EXCEPTION 'لا تملك صلاحية اعتماد استلام الأسر' USING ERRCODE = '42501'; END IF;
  SELECT * INTO r FROM aldeem_family_private.counter_receipts WHERE cafe_id = c AND id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'الاستلام غير موجود'; END IF;
  IF r.status = 'approved' AND p_decision = 'approve' THEN RETURN r.receipt_id; END IF;
  IF r.status = 'rejected' AND p_decision = 'reject' THEN RETURN r.id; END IF;
  IF r.status <> 'pending' THEN RAISE EXCEPTION 'تم البت في هذا الاستلام من قبل'; END IF;
  IF p_decision = 'reject' THEN
    IF length(why) NOT BETWEEN 2 AND 500 THEN RAISE EXCEPTION 'اكتب سبب الرفض'; END IF;
    UPDATE aldeem_family_private.counter_receipts SET status = 'rejected', reason = why, decided_by = auth.uid(), decided_at = now() WHERE cafe_id = c AND id = r.id;
    RETURN r.id;
  END IF;
  receipt := public.aldeem_family_write(c, p_request, 'receive', jsonb_build_object('family', r.family_id, 'warehouse', r.warehouse_id,
    'mode', coalesce(p->>'mode', 'after_sale'), 'note', left(btrim(concat_ws(' · ', 'استلام الكاشير رقم ' || r.number, nullif(btrim(coalesce(p->>'note', r.note)), ''))), 1000),
    'lines', coalesce(p->'lines', '[]'::jsonb)));
  UPDATE aldeem_family_private.counter_receipts SET status = 'approved', receipt_id = receipt, decided_by = auth.uid(), decided_at = now() WHERE cafe_id = c AND id = r.id;
  RETURN receipt;
END $$;
REVOKE ALL ON FUNCTION public.aldeem_family_counter_decide(uuid, uuid, uuid, text, jsonb) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.aldeem_family_counter_decide(uuid, uuid, uuid, text, jsonb) TO authenticated;

-- Found while rehearsing this at 01:00 Riyadh: inventory postings carry the Riyadh date, but the open-period check
-- compared it with the server's UTC date, so from midnight to 03:00 Riyadh every warehouse posting was refused as
-- «تاريخ العملية مستقبل». Today in Riyadh now counts as today; nothing else in the check changes.
DO $open$
DECLARE d text := pg_get_functiondef('erp_inventory_private.assert_open(uuid,date)'::regprocedure);
  a text := 'p_date>current_date';
BEGIN
  IF (length(d) - length(replace(d, a, ''))) / length(a) <> 1 THEN RAISE EXCEPTION 'assert_open anchor changed'; END IF;
  EXECUTE replace(d, a, $x$p_date>greatest(current_date,(now() AT TIME ZONE 'Asia/Riyadh')::date)$x$);
END $open$;

COMMIT;
