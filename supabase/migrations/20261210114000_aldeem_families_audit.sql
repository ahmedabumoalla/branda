BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '30s';

-- Aldeem productive families audit (2026-12-10)
-- 1. Ticks: approving a cashier's family receipt is its own button («اعتماد» on producer-receiving) and never by the employee
--    who recorded it; a family without documents can be deleted («حذف» on producer-accounts); the «إضافة» tick on the family
--    sales page is removed because that page only reports sales made at the points of sale
-- 2. The returns page reads the returns register (read mode returns) instead of the families list

CREATE FUNCTION pg_temp.patch(p_fn regprocedure, p_anchor text, p_replacement text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE d text := pg_get_functiondef(p_fn); n int := (length(d) - length(replace(d, p_anchor, ''))) / length(p_anchor);
BEGIN
  IF n <> 1 THEN RAISE EXCEPTION 'anchor in % found % times: %', p_fn, n, left(p_anchor, 90); END IF;
  EXECUTE replace(d, p_anchor, p_replacement);
END $$;

SELECT pg_temp.patch('aldeem_people_private.page_matrix()'::regprocedure, $p$('producer-receiving','create','page',NULL,NULL),$p$,
  $p$('producer-receiving','create','page',NULL,NULL),
('producer-receiving','approve','page',NULL,NULL),$p$);
SELECT pg_temp.patch('aldeem_people_private.page_matrix()'::regprocedure, $p$('producer-sales','create','page',NULL,NULL),
$p$, '');
SELECT pg_temp.patch('aldeem_people_private.page_matrix()'::regprocedure, $p$('producer-accounts','update','page',NULL,NULL),$p$,
  $p$('producer-accounts','update','page',NULL,NULL),
('producer-accounts','delete','page',NULL,NULL),$p$);

CREATE OR REPLACE FUNCTION public.aldeem_family_counter_decide(p_cafe uuid, p_request uuid, p_id uuid, p_decision text, p jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE c uuid := p_cafe; r aldeem_family_private.counter_receipts; receipt uuid; why text := btrim(coalesce(p->>'reason', ''));
BEGIN
  IF p_request IS NULL OR p_id IS NULL OR p_decision NOT IN ('approve', 'reject') OR jsonb_typeof(p) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'طلب غير صالح'; END IF;
  IF auth.uid() IS NULL OR c IS DISTINCT FROM aldeem_people_private.cafe() OR NOT (brand_finance_private.role_for(c) = 'owner' OR aldeem_family_private.ticked(c, 'producer-receiving', 'approve'))
    THEN RAISE EXCEPTION 'لا تملك صلاحية اعتماد استلام الأسر' USING ERRCODE = '42501'; END IF;
  SELECT * INTO r FROM aldeem_family_private.counter_receipts WHERE cafe_id = c AND id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'الاستلام غير موجود'; END IF;
  IF r.status = 'approved' AND p_decision = 'approve' THEN RETURN r.receipt_id; END IF;
  IF r.status = 'rejected' AND p_decision = 'reject' THEN RETURN r.id; END IF;
  IF r.status <> 'pending' THEN RAISE EXCEPTION 'تم البت في هذا الاستلام من قبل'; END IF;
  IF brand_finance_private.role_for(c) <> 'owner' AND r.created_by = auth.uid() THEN RAISE EXCEPTION 'يعتمد الاستلام موظف غير الذي سجله' USING ERRCODE = '42501'; END IF;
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
END $function$;

CREATE OR REPLACE FUNCTION public.aldeem_family_counter_list(p_cafe uuid, p_status text DEFAULT 'pending'::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE c uuid := p_cafe;
BEGIN
  IF auth.uid() IS NULL OR c IS DISTINCT FROM aldeem_people_private.cafe() OR NOT (brand_finance_private.role_for(c) = 'owner' OR aldeem_family_private.ticked(c, 'producer-receiving', 'view'))
    THEN RAISE EXCEPTION 'هذه الصفحة ليست ضمن صلاحياتك' USING ERRCODE = '42501'; END IF;
  IF p_status NOT IN ('pending', 'approved', 'rejected') THEN RAISE EXCEPTION 'طلب غير صالح'; END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', r.id, 'number', r.number, 'at', r.created_at, 'status', r.status,
      'familyId', r.family_id, 'family', p.name, 'mode', coalesce(x.payload->>'defaultMode', 'after_sale'),
      'warehouseId', r.warehouse_id, 'warehouse', w.name, 'note', r.note, 'reason', r.reason, 'receiptId', r.receipt_id, 'mine', r.created_by = auth.uid(),
      'by', coalesce((SELECT nullif(btrim(concat_ws(' ', e.first_name, e.last_name)), '') FROM public.erp_hr_employees e WHERE e.cafe_id = c AND e.user_id = r.created_by LIMIT 1), 'مالك الحساب'),
      'lines', (SELECT jsonb_agg(jsonb_build_object('item', l->>'item', 'name', i.name, 'unit', i.unit, 'quantity', (l->>'quantity')::numeric,
          'cost', (SELECT ln.unit_cost FROM aldeem_family_private.receipt_lines ln JOIN aldeem_family_private.receipts rc ON (rc.cafe_id, rc.id) = (ln.cafe_id, ln.receipt_id)
            WHERE ln.cafe_id = c AND ln.item_id = i.id AND rc.family_id = r.family_id ORDER BY rc.created_at DESC LIMIT 1)))
        FROM jsonb_array_elements(r.lines) l JOIN public.bf_items i ON i.cafe_id = c AND i.id = (l->>'item')::uuid))
      ORDER BY r.created_at DESC)
    FROM (SELECT * FROM aldeem_family_private.counter_receipts WHERE cafe_id = c AND status = p_status ORDER BY created_at DESC LIMIT 100) r
    JOIN public.erp_families x ON x.id = r.family_id JOIN public.bf_parties p ON (p.cafe_id, p.id) = (x.cafe_id, x.supplier_id)
    JOIN public.bf_warehouses w ON (w.cafe_id, w.id) = (r.cafe_id, r.warehouse_id)), '[]'::jsonb);
END $function$;

CREATE OR REPLACE FUNCTION public.aldeem_family_read(p_cafe uuid, p_mode text, p_id uuid DEFAULT NULL::uuid, p_filter jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE c uuid := p_cafe; owner boolean; from_d date := coalesce(nullif(p_filter->>'from', '')::date, (now() AT TIME ZONE 'Asia/Riyadh')::date - 30);
  to_d date := coalesce(nullif(p_filter->>'to', '')::date, (now() AT TIME ZONE 'Asia/Riyadh')::date);
BEGIN
  IF auth.uid() IS NULL OR c IS DISTINCT FROM aldeem_people_private.cafe() THEN RAISE EXCEPTION 'هذه المساحة خاصة بحساب الديم' USING ERRCODE = '42501'; END IF;
  owner := EXISTS (SELECT 1 FROM public.cafes WHERE id = c AND owner_user_id = auth.uid());
  IF NOT aldeem_family_private.viewer(c) THEN RAISE EXCEPTION 'لا تملك صلاحية صفحات الأسر المنتجة' USING ERRCODE = '42501'; END IF;
  IF p_mode = 'list' THEN
    RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', x.id, 'number', x.number, 'name', p.name, 'phone', p.phone, 'active', x.active, 'city', x.payload->>'city',
        'mode', coalesce(x.payload->>'defaultMode', 'after_sale'),
        'items', (SELECT count(*) FROM public.erp_family_items fi WHERE fi.cafe_id = c AND fi.family_id = x.id),
        'received', coalesce((SELECT sum(total) FROM aldeem_family_private.receipts r WHERE r.cafe_id = c AND r.family_id = x.id), 0),
        'owed', aldeem_family_private.owed(c, x.id),
        'approvedUnpaid', coalesce((SELECT sum(amount) FROM aldeem_family_private.settlements s WHERE s.cafe_id = c AND s.family_id = x.id AND s.status = 'approved'), 0),
        'lastReceipt', (SELECT max(created_at) FROM aldeem_family_private.receipts r WHERE r.cafe_id = c AND r.family_id = x.id)) ORDER BY x.active DESC, p.name)
      FROM public.erp_families x JOIN public.bf_parties p ON (p.cafe_id, p.id) = (x.cafe_id, x.supplier_id) WHERE x.cafe_id = c), '[]'::jsonb);
  ELSIF p_mode = 'family' THEN
    RETURN aldeem_family_private.family_json(c, p_id, true) || jsonb_build_object('sales', aldeem_family_private.sales(c, p_id, from_d, to_d), 'from', from_d, 'to', to_d);
  ELSIF p_mode = 'options' THEN
    RETURN jsonb_build_object(
      'warehouses', coalesce((SELECT jsonb_agg(jsonb_build_object('id', s.warehouse_id, 'name', b.name, 'branch', br.name, 'receipt', 'receipt' = ANY (r.rights), 'issue', 'issue' = ANY (r.rights)) ORDER BY b.name)
        FROM aldeem_pack_private.sites s JOIN public.bf_warehouses b ON (b.cafe_id, b.id) = (s.cafe_id, s.warehouse_id) LEFT JOIN public.branches br ON br.id = s.branch_id
        CROSS JOIN LATERAL (SELECT aldeem_pack_private.rights(c, s.warehouse_id) rights) r
        WHERE s.cafe_id = c AND b.active AND r.rights && ARRAY['receipt', 'issue']), '[]'::jsonb),
      'families', coalesce((SELECT jsonb_agg(jsonb_build_object('id', x.id, 'name', p.name, 'mode', coalesce(x.payload->>'defaultMode', 'after_sale'),
          'items', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', i.id, 'name', i.name, 'sku', i.sku, 'barcode', i.barcode, 'unit', i.unit, 'cost', (e.payload->>'buyPrice')::numeric) ORDER BY i.name), '[]'::jsonb)
            FROM public.erp_family_items fi JOIN public.bf_items i ON (i.cafe_id, i.id) = (fi.cafe_id, fi.item_id) LEFT JOIN public.erp_inventory_items e ON (e.cafe_id, e.item_id) = (i.cafe_id, i.id)
            WHERE fi.cafe_id = c AND fi.family_id = x.id AND i.active)) ORDER BY p.name)
        FROM public.erp_families x JOIN public.bf_parties p ON (p.cafe_id, p.id) = (x.cafe_id, x.supplier_id) WHERE x.cafe_id = c AND x.active), '[]'::jsonb),
      'accounts', CASE WHEN aldeem_family_private.ticked(c, 'producer-settlements', 'pay') THEN coalesce((SELECT jsonb_agg(jsonb_build_object('id', a.id, 'name', a.name, 'code', a.code, 'kind', a.kind) ORDER BY a.kind, a.code)
        FROM public.bf_accounts a WHERE a.cafe_id = c AND a.kind IN ('cash', 'bank') AND a.active AND NOT a.is_group AND NOT a.frozen AND a.deleted_at IS NULL), '[]'::jsonb) ELSE '[]'::jsonb END,
      'can', jsonb_build_object('receive', aldeem_family_private.ticked(c, 'producer-receiving', 'create'), 'return', aldeem_family_private.ticked(c, 'producer-returns', 'return'),
        'approve', aldeem_family_private.ticked(c, 'producer-settlements', 'approve'), 'pay', aldeem_family_private.ticked(c, 'producer-settlements', 'pay'),
        'create', aldeem_family_private.ticked(c, 'producer-accounts', 'create'), 'update', aldeem_family_private.ticked(c, 'producer-accounts', 'update'),
        'delete', aldeem_family_private.ticked(c, 'producer-accounts', 'delete'), 'approveCounter', aldeem_family_private.ticked(c, 'producer-receiving', 'approve'), 'owner', owner));
  ELSIF p_mode = 'receipts' THEN
    RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', r.id, 'number', r.number, 'at', r.created_at, 'family', p.name, 'familyId', x.id, 'warehouse', b.name, 'branch', br.name,
        'mode', r.mode, 'total', r.total, 'by', aldeem_pack_private.person(c, r.created_by),
        'lines', (SELECT count(*) FROM aldeem_family_private.receipt_lines l WHERE l.cafe_id = c AND l.receipt_id = r.id)) ORDER BY r.created_at DESC)
      FROM (SELECT * FROM aldeem_family_private.receipts WHERE cafe_id = c ORDER BY created_at DESC LIMIT 300) r
      JOIN public.erp_families x ON x.id = r.family_id JOIN public.bf_parties p ON (p.cafe_id, p.id) = (x.cafe_id, x.supplier_id)
      JOIN public.bf_warehouses b ON (b.cafe_id, b.id) = (r.cafe_id, r.warehouse_id) LEFT JOIN public.branches br ON br.id = r.branch_id), '[]'::jsonb);
  ELSIF p_mode = 'returns' THEN
    -- The returns register: every return to a family, newest first, with its lines counted
    RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', t.id, 'number', t.number, 'at', t.created_at, 'family', p.name, 'familyId', x.id, 'warehouse', b.name,
        'reason', t.reason, 'total', t.total, 'by', aldeem_pack_private.person(c, t.created_by),
        'lines', (SELECT count(*) FROM aldeem_family_private.return_lines l WHERE l.cafe_id = c AND l.return_id = t.id)) ORDER BY t.created_at DESC)
      FROM (SELECT * FROM aldeem_family_private.returns WHERE cafe_id = c ORDER BY created_at DESC LIMIT 300) t
      JOIN public.erp_families x ON x.id = t.family_id JOIN public.bf_parties p ON (p.cafe_id, p.id) = (x.cafe_id, x.supplier_id)
      JOIN public.bf_warehouses b ON (b.cafe_id, b.id) = (t.cafe_id, t.warehouse_id)), '[]'::jsonb);
  ELSIF p_mode = 'sales' THEN
    RETURN jsonb_build_object('from', from_d, 'to', to_d, 'rows', coalesce((SELECT jsonb_agg(jsonb_build_object('family', p.name, 'familyId', x.id, 'rows', aldeem_family_private.sales(c, x.id, from_d, to_d)) ORDER BY p.name)
      FROM public.erp_families x JOIN public.bf_parties p ON (p.cafe_id, p.id) = (x.cafe_id, x.supplier_id) WHERE x.cafe_id = c), '[]'::jsonb));
  ELSIF p_mode = 'settlements' THEN
    RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', s.id, 'number', s.number, 'family', p.name, 'familyId', x.id, 'amount', s.amount, 'status', s.status, 'note', s.note, 'revision', s.revision,
        'approvedAt', s.approved_at, 'approvedBy', aldeem_pack_private.person(c, s.approved_by), 'paidAt', s.paid_at, 'paidBy', aldeem_pack_private.person(c, s.paid_by),
        'mine', s.approved_by = auth.uid(), 'financeId', s.finance_id, 'account', (SELECT name FROM public.bf_accounts WHERE cafe_id = c AND id = s.account_id)) ORDER BY s.status = 'approved' DESC, s.approved_at DESC)
      FROM (SELECT * FROM aldeem_family_private.settlements WHERE cafe_id = c ORDER BY approved_at DESC LIMIT 300) s
      JOIN public.erp_families x ON x.id = s.family_id JOIN public.bf_parties p ON (p.cafe_id, p.id) = (x.cafe_id, x.supplier_id)), '[]'::jsonb);
  END IF;
  RAISE EXCEPTION 'عرض غير صالح';
END $function$;

CREATE OR REPLACE FUNCTION public.aldeem_family_write(p_cafe uuid, p_request uuid, p_action text, p jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
#variable_conflict use_variable
DECLARE
  c uuid := p_cafe; owner boolean; done aldeem_family_private.requests; f public.erp_families; r aldeem_family_private.receipts; t aldeem_family_private.returns;
  st aldeem_family_private.settlements; x jsonb; item uuid; qty numeric; cost numeric; d uuid; total numeric := 0; v numeric; result uuid;
  w uuid := nullif(p->>'warehouse', '')::uuid; key text; profile jsonb; party uuid; acct uuid; fid uuid; site aldeem_pack_private.sites;
  note text := btrim(coalesce(p->>'note', '')); available numeric;
BEGIN
  IF p_request IS NULL OR p_action NOT IN ('family', 'delete_family', 'item', 'unlink', 'receive', 'return', 'settle', 'pay', 'cancel_settlement')
    OR jsonb_typeof(p) IS DISTINCT FROM 'object' OR octet_length(p::text) > 60000 OR length(note) > 1000 THEN RAISE EXCEPTION 'طلب غير صالح'; END IF;
  IF auth.uid() IS NULL OR c IS DISTINCT FROM aldeem_people_private.cafe() THEN RAISE EXCEPTION 'هذه المساحة خاصة بحساب الديم' USING ERRCODE = '42501'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(c::text, 60412));
  SELECT * INTO done FROM aldeem_family_private.requests WHERE cafe_id = c AND request_id = p_request;
  IF FOUND THEN
    IF done.actor <> auth.uid() OR done.command <> jsonb_build_array(p_action, p) THEN RAISE EXCEPTION 'رقم الطلب مستخدم'; END IF;
    RETURN done.result;
  END IF;
  owner := EXISTS (SELECT 1 FROM public.cafes WHERE id = c AND owner_user_id = auth.uid());

  IF p_action = 'family' THEN
    IF NOT aldeem_family_private.ticked(c, 'producer-accounts', CASE WHEN nullif(p->>'id', '') IS NULL THEN 'create' ELSE 'update' END)
      THEN RAISE EXCEPTION 'لا تملك صلاحية هذا الإجراء' USING ERRCODE = '42501'; END IF;
    profile := coalesce(p->'profile', '{}'::jsonb);
    IF jsonb_typeof(profile) <> 'object' OR length(btrim(coalesce(p->>'name', ''))) NOT BETWEEN 2 AND 160
      OR EXISTS (SELECT 1 FROM jsonb_each(profile) e WHERE jsonb_typeof(e.value) <> 'string' OR length(e.value #>> '{}') > (CASE WHEN e.key = 'note' THEN 1000 ELSE 160 END))
      OR profile - 'ownerName' - 'phone' - 'nationalId' - 'licenseNumber' - 'licenseExpiry' - 'city' - 'iban' - 'bankName' - 'defaultMode' - 'note' <> '{}'::jsonb
      OR coalesce(profile->>'defaultMode', 'after_sale') NOT IN ('cash', 'after_sale') THEN RAISE EXCEPTION 'راجع بيانات الأسرة المنتجة'; END IF;
    key := brand_phone_private.normalize(c, profile->>'phone');
    IF coalesce(profile->>'phone', '') <> '' AND key IS NULL THEN RAISE EXCEPTION 'رقم جوال الأسرة يجب أن يكون سعوديًا يبدأ بـ 05'; END IF;
    IF key IS NOT NULL AND EXISTS (SELECT 1 FROM public.erp_families y WHERE y.cafe_id = c AND y.phone_key = key AND y.id IS DISTINCT FROM nullif(p->>'id', '')::uuid)
      THEN RAISE EXCEPTION 'رقم الجوال مسجل لأسرة أخرى'; END IF;
    IF nullif(p->>'id', '') IS NULL THEN
      INSERT INTO public.bf_parties (cafe_id, kind, name, phone) VALUES (c, 'supplier', btrim(p->>'name'), coalesce(profile->>'phone', '')) RETURNING id INTO party;
      INSERT INTO public.erp_families (cafe_id, supplier_id, active, payload, phone_key, created_by)
        VALUES (c, party, coalesce((p->>'active')::boolean, true), profile, key, auth.uid()) RETURNING * INTO f;
      INSERT INTO public.erp_family_events (cafe_id, family_id, action, payload, actor) VALUES (c, f.id, 'family_created', profile, auth.uid());
    ELSE
      SELECT * INTO f FROM public.erp_families WHERE cafe_id = c AND id = (p->>'id')::uuid FOR UPDATE;
      IF NOT FOUND THEN RAISE EXCEPTION 'الأسرة غير موجودة'; END IF;
      IF f.revision IS DISTINCT FROM (p->>'revision')::int THEN RAISE EXCEPTION 'تغيرت بيانات الأسرة أعد فتحها' USING ERRCODE = '40001'; END IF;
      UPDATE public.bf_parties SET name = btrim(p->>'name'), phone = coalesce(profile->>'phone', '') WHERE cafe_id = c AND id = f.supplier_id;
      UPDATE public.erp_families SET active = coalesce((p->>'active')::boolean, active), payload = profile, phone_key = key, revision = revision + 1, updated_at = clock_timestamp()
        WHERE id = f.id RETURNING * INTO f;
      INSERT INTO public.erp_family_events (cafe_id, family_id, action, payload, actor) VALUES (c, f.id, 'family_updated', profile || jsonb_build_object('active', f.active), auth.uid());
    END IF;
    result := f.id;

  ELSIF p_action = 'delete_family' THEN
    -- A family is deleted only while it has no receipt, return, settlement, cashier receipt or journal line; otherwise it is archived (stopped)
    IF NOT aldeem_family_private.ticked(c, 'producer-accounts', 'delete') THEN RAISE EXCEPTION 'لا تملك صلاحية هذا الإجراء' USING ERRCODE = '42501'; END IF;
    SELECT * INTO f FROM public.erp_families WHERE cafe_id = c AND id = nullif(p->>'id', '')::uuid FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'الأسرة غير موجودة'; END IF;
    IF f.revision IS DISTINCT FROM (p->>'revision')::int THEN RAISE EXCEPTION 'تغيرت بيانات الأسرة أعد فتحها' USING ERRCODE = '40001'; END IF;
    IF EXISTS (SELECT 1 FROM aldeem_family_private.receipts WHERE cafe_id = c AND family_id = f.id) OR EXISTS (SELECT 1 FROM aldeem_family_private.returns WHERE cafe_id = c AND family_id = f.id)
      OR EXISTS (SELECT 1 FROM aldeem_family_private.settlements WHERE cafe_id = c AND family_id = f.id) OR EXISTS (SELECT 1 FROM aldeem_family_private.counter_receipts WHERE cafe_id = c AND family_id = f.id)
      OR EXISTS (SELECT 1 FROM public.erp_family_consignments WHERE cafe_id = c AND family_id = f.id) OR EXISTS (SELECT 1 FROM public.bf_journal WHERE cafe_id = c AND party_id = f.supplier_id)
      OR EXISTS (SELECT 1 FROM public.bf_documents WHERE cafe_id = c AND party_id = f.supplier_id) OR EXISTS (SELECT 1 FROM public.erp_inventory_documents WHERE cafe_id = c AND party_id = f.supplier_id)
      THEN RAISE EXCEPTION 'للأسرة مستندات مسجلة فلا تُحذف ويمكن إيقافها من تعديل البيانات'; END IF;
    DELETE FROM public.erp_family_items WHERE cafe_id = c AND family_id = f.id;
    DELETE FROM public.erp_family_events WHERE cafe_id = c AND family_id = f.id;
    DELETE FROM public.erp_families WHERE cafe_id = c AND id = f.id;
    UPDATE aldeem_pack_private.products SET supplier_id = NULL WHERE cafe_id = c AND supplier_id = f.supplier_id;
    BEGIN
      DELETE FROM public.bf_parties WHERE cafe_id = c AND id = f.supplier_id;
    EXCEPTION WHEN foreign_key_violation THEN
      UPDATE public.bf_parties SET active = false WHERE cafe_id = c AND id = f.supplier_id;
    END;
    result := f.id;

  ELSIF p_action IN ('item', 'unlink') THEN
    IF NOT aldeem_family_private.ticked(c, 'producer-accounts', 'update') THEN RAISE EXCEPTION 'لا تملك صلاحية هذا الإجراء' USING ERRCODE = '42501'; END IF;
    SELECT * INTO f FROM public.erp_families WHERE cafe_id = c AND id = (p->>'family')::uuid;
    IF NOT FOUND THEN RAISE EXCEPTION 'الأسرة غير موجودة'; END IF;
    item := nullif(p->>'item', '')::uuid;
    IF p_action = 'unlink' THEN
      IF EXISTS (SELECT 1 FROM aldeem_family_private.receipt_lines l JOIN aldeem_family_private.receipts y ON (y.cafe_id, y.id) = (l.cafe_id, l.receipt_id)
          WHERE l.cafe_id = c AND l.item_id = item AND y.family_id = f.id) THEN RAISE EXCEPTION 'الصنف له استلامات مسجلة ولا يُفصل عن الأسرة'; END IF;
      DELETE FROM public.erp_family_items WHERE cafe_id = c AND item_id = item AND family_id = f.id;
      INSERT INTO public.erp_family_events (cafe_id, family_id, action, payload, actor) VALUES (c, f.id, 'item_unlinked', jsonb_build_object('itemId', item), auth.uid());
    ELSE
      IF item IS NULL THEN
        IF length(btrim(coalesce(p->>'name', ''))) NOT BETWEEN 2 AND 150 OR length(coalesce(p->>'barcode', '')) > 64 THEN RAISE EXCEPTION 'اكتب اسم المنتج'; END IF;
        INSERT INTO public.bf_items (cafe_id, name, sku, unit, barcode, min_quantity)
          VALUES (c, btrim(p->>'name'), coalesce(nullif(btrim(p->>'sku'), ''), 'FM-' || left(gen_random_uuid()::text, 8)), coalesce(nullif(btrim(p->>'unit'), ''), 'حبة'), nullif(btrim(coalesce(p->>'barcode', '')), ''), 0)
          RETURNING id INTO item;
        INSERT INTO public.erp_inventory_items (cafe_id, item_id, kind, status, payload)
          VALUES (c, item, 'product', 'active', jsonb_build_object('sellerKind', 'family', 'seller', (SELECT name FROM public.bf_parties WHERE id = f.supplier_id),
            'flavor', coalesce(p->>'flavor', ''), 'buyPrice', coalesce(nullif(p->>'cost', '')::numeric, 0), 'salePrice', coalesce(nullif(p->>'price', '')::numeric, 0)))
          ON CONFLICT (cafe_id, item_id) DO NOTHING;
      ELSIF NOT EXISTS (SELECT 1 FROM public.bf_items i WHERE i.cafe_id = c AND i.id = item AND i.active) THEN RAISE EXCEPTION 'اختر صنفًا فعالًا';
      END IF;
      IF EXISTS (SELECT 1 FROM public.erp_family_items y WHERE y.cafe_id = c AND y.item_id = item AND y.family_id <> f.id) THEN RAISE EXCEPTION 'الصنف مسجل لأسرة أخرى'; END IF;
      INSERT INTO public.erp_family_items (cafe_id, item_id, family_id, created_by) VALUES (c, item, f.id, auth.uid()) ON CONFLICT DO NOTHING;
      INSERT INTO public.erp_family_events (cafe_id, family_id, action, payload, actor) VALUES (c, f.id, 'item_linked', jsonb_build_object('itemId', item), auth.uid());
    END IF;
    result := item;

  ELSIF p_action = 'receive' THEN
    SELECT * INTO f FROM public.erp_families WHERE cafe_id = c AND id = (p->>'family')::uuid;
    IF NOT FOUND OR NOT f.active THEN RAISE EXCEPTION 'الأسرة غير موجودة أو موقوفة'; END IF;
    SELECT * INTO site FROM aldeem_pack_private.sites WHERE cafe_id = c AND warehouse_id = w;
    IF NOT FOUND THEN RAISE EXCEPTION 'اختر مستودع الاستلام'; END IF;
    IF NOT aldeem_family_private.ticked(c, 'producer-receiving', 'create') OR NOT ('receipt' = ANY (aldeem_pack_private.rights(c, w)))
      THEN RAISE EXCEPTION 'لا تملك صلاحية الاستلام في هذا المستودع' USING ERRCODE = '42501'; END IF;
    IF coalesce(p->>'mode', '') NOT IN ('cash', 'after_sale') THEN RAISE EXCEPTION 'اختر طريقة التسوية'; END IF;
    IF jsonb_typeof(p->'lines') IS DISTINCT FROM 'array' OR jsonb_array_length(p->'lines') NOT BETWEEN 1 AND 100 THEN RAISE EXCEPTION 'أضف صنفًا واحدًا على الأقل'; END IF;
    INSERT INTO aldeem_family_private.receipts (cafe_id, family_id, branch_id, warehouse_id, mode, note, created_by)
      VALUES (c, f.id, site.branch_id, w, p->>'mode', note, auth.uid()) RETURNING * INTO r;
    FOR x IN SELECT * FROM jsonb_array_elements(p->'lines') LOOP
      item := nullif(x->>'item', '')::uuid; qty := (x->>'quantity')::numeric; cost := (x->>'cost')::numeric;
      IF item IS NULL OR qty IS NULL OR qty <= 0 OR qty > 1000000 OR round(qty, 3) <> qty OR cost IS NULL OR cost < 0 OR cost > 1000000 THEN RAISE EXCEPTION 'راجع الأصناف والكميات والتكلفة'; END IF;
      IF NOT EXISTS (SELECT 1 FROM public.erp_family_items y WHERE y.cafe_id = c AND y.family_id = f.id AND y.item_id = item) THEN RAISE EXCEPTION 'كل أصناف الاستلام يجب أن تكون من منتجات هذه الأسرة'; END IF;
      IF EXISTS (SELECT 1 FROM aldeem_family_private.receipt_lines WHERE cafe_id = c AND receipt_id = r.id AND item_id = item) THEN RAISE EXCEPTION 'الصنف مكرر في الاستلام'; END IF;
      d := aldeem_family_private.post(c, w, item, 'receipt', qty, cost, f.supplier_id, 'استلام من أسرة منتجة رقم ' || r.number, jsonb_build_object('familyReceiptId', r.id));
      v := aldeem_pack_private.posted_value(c, d, aldeem_family_private.payable(c));
      INSERT INTO aldeem_family_private.receipt_lines (cafe_id, receipt_id, item_id, quantity, unit_cost, value, doc_id) VALUES (c, r.id, item, qty, cost, v, d);
      total := total + v;
    END LOOP;
    UPDATE aldeem_family_private.receipts SET total = total WHERE cafe_id = c AND id = r.id;
    INSERT INTO public.erp_family_events (cafe_id, family_id, action, payload, actor) VALUES (c, f.id, 'aldeem_receipt', jsonb_build_object('id', r.id, 'warehouseId', w, 'total', total, 'mode', r.mode), auth.uid());
    -- Paid on receipt: the amount waits approved for whoever holds «سداد» to pay it from a treasury
    IF r.mode = 'cash' AND total > 0 THEN
      INSERT INTO aldeem_family_private.settlements (cafe_id, family_id, receipt_id, amount, note, status, approved_by)
        VALUES (c, f.id, r.id, total, 'سداد استلام رقم ' || r.number, 'approved', auth.uid());
    END IF;
    result := r.id;

  ELSIF p_action = 'return' THEN
    SELECT * INTO f FROM public.erp_families WHERE cafe_id = c AND id = (p->>'family')::uuid;
    IF NOT FOUND THEN RAISE EXCEPTION 'الأسرة غير موجودة'; END IF;
    IF NOT aldeem_family_private.ticked(c, 'producer-returns', 'return') OR NOT ('issue' = ANY (aldeem_pack_private.rights(c, w)))
      THEN RAISE EXCEPTION 'لا تملك صلاحية الإرجاع من هذا المستودع' USING ERRCODE = '42501'; END IF;
    IF length(btrim(coalesce(p->>'reason', ''))) NOT BETWEEN 2 AND 500 THEN RAISE EXCEPTION 'اكتب سبب الإرجاع'; END IF;
    IF jsonb_typeof(p->'lines') IS DISTINCT FROM 'array' OR jsonb_array_length(p->'lines') NOT BETWEEN 1 AND 100 THEN RAISE EXCEPTION 'أضف صنفًا واحدًا على الأقل'; END IF;
    INSERT INTO aldeem_family_private.returns (cafe_id, family_id, warehouse_id, reason, created_by) VALUES (c, f.id, w, btrim(p->>'reason'), auth.uid()) RETURNING * INTO t;
    FOR x IN SELECT * FROM jsonb_array_elements(p->'lines') LOOP
      item := nullif(x->>'item', '')::uuid; qty := (x->>'quantity')::numeric;
      IF item IS NULL OR qty IS NULL OR qty <= 0 OR round(qty, 3) <> qty THEN RAISE EXCEPTION 'راجع الكميات'; END IF;
      IF NOT EXISTS (SELECT 1 FROM public.erp_family_items y WHERE y.cafe_id = c AND y.family_id = f.id AND y.item_id = item) THEN RAISE EXCEPTION 'الصنف ليس من منتجات هذه الأسرة'; END IF;
      SELECT coalesce((SELECT quantity FROM public.bf_stock WHERE cafe_id = c AND warehouse_id = w AND item_id = item), 0) INTO available;
      IF qty > available THEN RAISE EXCEPTION 'الكمية أكبر من المتوفر في المستودع'; END IF;
      d := aldeem_family_private.post(c, w, item, 'issue', qty, 0, f.supplier_id, 'مرتجع لأسرة منتجة رقم ' || t.number || ' · ' || t.reason, jsonb_build_object('familyReturnId', t.id));
      v := aldeem_pack_private.posted_value(c, d, aldeem_family_private.payable(c));
      INSERT INTO aldeem_family_private.return_lines (cafe_id, return_id, item_id, quantity, value, doc_id) VALUES (c, t.id, item, qty, v, d);
      total := total + v;
    END LOOP;
    UPDATE aldeem_family_private.returns SET total = total WHERE cafe_id = c AND id = t.id;
    INSERT INTO public.erp_family_events (cafe_id, family_id, action, payload, actor) VALUES (c, f.id, 'aldeem_return', jsonb_build_object('id', t.id, 'total', total), auth.uid());
    result := t.id;

  ELSIF p_action = 'settle' THEN
    IF NOT aldeem_family_private.ticked(c, 'producer-settlements', 'approve') THEN RAISE EXCEPTION 'لا تملك صلاحية اعتماد التسويات' USING ERRCODE = '42501'; END IF;
    SELECT * INTO f FROM public.erp_families WHERE cafe_id = c AND id = (p->>'family')::uuid;
    IF NOT FOUND THEN RAISE EXCEPTION 'الأسرة غير موجودة'; END IF;
    v := round((p->>'amount')::numeric, 2);
    IF v IS NULL OR v <= 0 THEN RAISE EXCEPTION 'أدخل مبلغ التسوية'; END IF;
    IF v > aldeem_family_private.owed(c, f.id) - coalesce((SELECT sum(amount) FROM aldeem_family_private.settlements WHERE cafe_id = c AND family_id = f.id AND status = 'approved'), 0) + 0.005
      THEN RAISE EXCEPTION 'المبلغ أكبر من المستحق للأسرة بعد التسويات المعتمدة'; END IF;
    INSERT INTO aldeem_family_private.settlements (cafe_id, family_id, amount, note, status, approved_by) VALUES (c, f.id, v, note, 'approved', auth.uid()) RETURNING id INTO result;

  ELSIF p_action IN ('pay', 'cancel_settlement') THEN
    SELECT * INTO st FROM aldeem_family_private.settlements WHERE cafe_id = c AND id = (p->>'id')::uuid FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'التسوية غير موجودة'; END IF;
    IF st.revision IS DISTINCT FROM (p->>'revision')::int THEN RAISE EXCEPTION 'تغيرت التسوية أعد فتحها' USING ERRCODE = '40001'; END IF;
    IF st.status <> 'approved' THEN RAISE EXCEPTION 'التسوية ليست بانتظار السداد'; END IF;
    IF p_action = 'cancel_settlement' THEN
      IF NOT aldeem_family_private.ticked(c, 'producer-settlements', 'approve') THEN RAISE EXCEPTION 'لا تملك صلاحية هذا الإجراء' USING ERRCODE = '42501'; END IF;
      UPDATE aldeem_family_private.settlements SET status = 'cancelled', closed_by = auth.uid(), closed_at = now(), revision = revision + 1 WHERE cafe_id = c AND id = st.id;
    ELSE
      IF NOT aldeem_family_private.ticked(c, 'producer-settlements', 'pay') THEN RAISE EXCEPTION 'لا تملك صلاحية السداد' USING ERRCODE = '42501'; END IF;
      IF NOT owner AND st.approved_by = auth.uid() THEN RAISE EXCEPTION 'يسدد التسوية موظف غير الذي اعتمدها' USING ERRCODE = '42501'; END IF;
      acct := nullif(p->>'account', '')::uuid;
      IF NOT EXISTS (SELECT 1 FROM public.bf_accounts WHERE cafe_id = c AND id = acct AND kind IN ('cash', 'bank') AND active AND NOT is_group AND NOT frozen AND deleted_at IS NULL)
        THEN RAISE EXCEPTION 'اختر خزينة أو بنكًا للسداد'; END IF;
      IF st.amount > aldeem_family_private.owed(c, st.family_id) + 0.005 THEN RAISE EXCEPTION 'المبلغ أكبر من رصيد الأسرة الحالي'; END IF;
      SELECT * INTO f FROM public.erp_families WHERE id = st.family_id;
      fid := gen_random_uuid();
      INSERT INTO public.bf_documents (id, cafe_id, kind, party_id, account_id, total, paid, note, created_by)
        VALUES (fid, c, 'settlement', f.supplier_id, acct, st.amount, st.amount, left('سداد أسرة منتجة · تسوية رقم ' || st.number || coalesce(' · ' || nullif(st.note, ''), ''), 1000), auth.uid());
      PERFORM brand_finance_private.line(c, fid, aldeem_family_private.payable(c), st.amount, 0, f.supplier_id);
      PERFORM brand_finance_private.line(c, fid, acct, 0, st.amount);
      UPDATE aldeem_family_private.settlements SET status = 'paid', paid_by = auth.uid(), paid_at = now(), account_id = acct, finance_id = fid, revision = revision + 1 WHERE cafe_id = c AND id = st.id;
      INSERT INTO public.erp_family_events (cafe_id, family_id, action, payload, actor) VALUES (c, st.family_id, 'aldeem_payment', jsonb_build_object('settlement', st.id, 'amount', st.amount, 'financeId', fid), auth.uid());
    END IF;
    result := st.id;
  END IF;

  INSERT INTO aldeem_family_private.requests VALUES (c, p_request, auth.uid(), jsonb_build_array(p_action, p), result);
  RETURN result;
END $function$;

COMMIT;
