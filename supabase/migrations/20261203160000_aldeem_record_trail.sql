-- Khayal Aldeem record trail: any record opens its full story. A finance document, a warehouse document, a transfer order
-- or an item returns its header, every journal line with its account, party and cost center, every stock movement with the
-- running quantity, the related documents and the recorded events. Read only. A viewer sees a record only when they may see
-- the record itself: the owner, the matching read key, or the right on one of the warehouses involved. Never owner-only by accident
BEGIN;

CREATE SCHEMA IF NOT EXISTS aldeem_trail_private;
REVOKE ALL ON SCHEMA aldeem_trail_private FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION aldeem_trail_private.kind_label(k text) RETURNS text LANGUAGE sql IMMUTABLE SET search_path TO ''
AS $$ SELECT CASE k WHEN 'sale' THEN 'فاتورة مبيعات' WHEN 'purchase' THEN 'فاتورة مشتريات' WHEN 'refund' THEN 'مرتجع مبيعات'
  WHEN 'stock_adjust' THEN 'حركة مخزنية' WHEN 'stock_transfer' THEN 'تحويل مخزني' WHEN 'receipt' THEN 'سند قبض' WHEN 'expense' THEN 'سند صرف'
  WHEN 'transfer' THEN 'تحويل مالي' WHEN 'opening' THEN 'رصيد افتتاحي' WHEN 'settlement' THEN 'تسوية' WHEN 'journal' THEN 'قيد يومية'
  WHEN 'shift_variance' THEN 'فرق وردية' ELSE coalesce(k, 'مستند') END $$;

CREATE FUNCTION aldeem_trail_private.op_label(op text, purpose text) RETURNS text LANGUAGE sql IMMUTABLE SET search_path TO ''
AS $$ SELECT CASE op WHEN 'opening' THEN 'رصيد افتتاحي' WHEN 'receipt' THEN 'وارد' WHEN 'issue' THEN CASE WHEN purpose = 'disposal' THEN 'هالك' ELSE 'صادر' END
  WHEN 'count' THEN 'جرد' WHEN 'transfer_out' THEN 'تحويل صادر' WHEN 'transfer_in' THEN 'تحويل وارد' ELSE NULL END $$;

-- Whether the viewer may see a warehouse's records
CREATE FUNCTION aldeem_trail_private.warehouse_visible(c uuid, w uuid) RETURNS boolean LANGUAGE plpgsql SET search_path TO ''
AS $$
BEGIN
  IF EXISTS (SELECT FROM public.cafes WHERE id = c AND owner_user_id = auth.uid()) THEN RETURN true; END IF;
  IF w IS NULL THEN RETURN false; END IF;
  IF EXISTS (SELECT FROM aldeem_pack_private.sites WHERE cafe_id = c AND warehouse_id = w) THEN RETURN 'view' = ANY (aldeem_pack_private.rights(c, w)); END IF;
  RETURN employee_access_private.allows(c, 'inventory.read', false);
END $$;

-- Whether the viewer may see a finance document
CREATE FUNCTION aldeem_trail_private.document_visible(c uuid, d public.bf_documents) RETURNS boolean LANGUAGE plpgsql SET search_path TO ''
AS $$
BEGIN
  IF EXISTS (SELECT FROM public.cafes WHERE id = c AND owner_user_id = auth.uid()) THEN RETURN true; END IF;
  IF employee_access_private.allows(c, 'reports.read', false) THEN RETURN true; END IF;
  IF d.kind IN ('sale', 'refund') THEN RETURN employee_access_private.allows(c, 'sales.read', false); END IF;
  IF d.kind = 'purchase' THEN RETURN employee_access_private.allows(c, 'purchases.read', false); END IF;
  IF d.kind IN ('stock_adjust', 'stock_transfer') THEN
    RETURN EXISTS (SELECT FROM public.bf_movements m WHERE m.cafe_id = c AND m.document_id = d.id AND aldeem_trail_private.warehouse_visible(c, m.warehouse_id))
      OR (d.warehouse_id IS NOT NULL AND aldeem_trail_private.warehouse_visible(c, d.warehouse_id));
  END IF;
  IF d.kind = 'journal' THEN RETURN employee_access_private.allows(c, 'accounting.read', false); END IF;
  RETURN employee_access_private.allows(c, 'finance.read', false) OR employee_access_private.allows(c, 'accounting.read', false);
END $$;

-- Journal lines of a set of finance documents, with the cost center the warehouse posting carried
CREATE FUNCTION aldeem_trail_private.journal(c uuid, docs uuid[]) RETURNS jsonb LANGUAGE sql STABLE SET search_path TO ''
AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('document', j.document_id, 'number', d.number, 'account', a.code, 'accountName', a.name,
      'debit', j.debit, 'credit', j.credit, 'party', p.name, 'memo', j.memo, 'center', cc.code, 'centerName', cc.name, 'at', j.created_at)
    ORDER BY j.created_at, d.number, j.debit DESC, a.code), '[]'::jsonb)
  FROM public.bf_journal j
  JOIN public.bf_documents d ON (d.cafe_id, d.id) = (j.cafe_id, j.document_id)
  LEFT JOIN public.bf_accounts a ON (a.cafe_id, a.id) = (j.cafe_id, j.account_id)
  LEFT JOIN public.bf_parties p ON (p.cafe_id, p.id) = (j.cafe_id, j.party_id)
  LEFT JOIN aldeem_pack_private.postings po ON (po.cafe_id, po.finance_id) = (j.cafe_id, j.document_id)
  LEFT JOIN public.erp_cost_centers cc ON (cc.cafe_id, cc.id) = (j.cafe_id, po.center_id)
  WHERE j.cafe_id = c AND j.document_id = ANY (docs);
$$;

-- Stock movements of a set of finance documents, with the running quantity of that item in that warehouse
CREATE FUNCTION aldeem_trail_private.movements(c uuid, docs uuid[]) RETURNS jsonb LANGUAGE sql STABLE SET search_path TO ''
AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('document', m.document_id, 'warehouse', w.name, 'item', i.name, 'sku', i.sku, 'unit', i.unit,
      'quantity', m.quantity, 'unitCost', m.unit_cost, 'value', round(m.quantity * coalesce(m.unit_cost, 0), 2), 'at', m.created_at,
      'running', (SELECT sum(m2.quantity) FROM public.bf_movements m2 WHERE m2.cafe_id = c AND m2.warehouse_id = m.warehouse_id AND m2.item_id = m.item_id
        AND (m2.created_at, m2.id) <= (m.created_at, m.id)))
    ORDER BY m.created_at, m.id), '[]'::jsonb)
  FROM public.bf_movements m
  LEFT JOIN public.bf_warehouses w ON (w.cafe_id, w.id) = (m.cafe_id, m.warehouse_id)
  LEFT JOIN public.bf_items i ON (i.cafe_id, i.id) = (m.cafe_id, m.item_id)
  WHERE m.cafe_id = c AND m.document_id = ANY (docs);
$$;

CREATE FUNCTION aldeem_trail_private.doc_ref(c uuid, d public.bf_documents, relation text) RETURNS jsonb LANGUAGE sql STABLE SET search_path TO ''
AS $$
  SELECT jsonb_build_object('kind', 'finance_document', 'id', d.id, 'number', d.number, 'label', aldeem_trail_private.kind_label(d.kind),
    'relation', relation, 'date', d.created_at, 'total', d.total);
$$;

CREATE FUNCTION public.aldeem_record_trail(p_cafe uuid, p_kind text, p_id uuid, p_filter jsonb DEFAULT '{}'::jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $$
DECLARE
  c uuid := p_cafe; owner boolean; d public.bf_documents; inv public.erp_inventory_documents; t aldeem_pack_private.transfers;
  item public.bf_items; docs uuid[]; fin uuid; related jsonb := '[]'::jsonb; events jsonb := '[]'::jsonb; header jsonb; lines jsonb := '[]'::jsonb;
  page_offset int := greatest(0, least(coalesce((p_filter->>'offset')::int, 0), 100000)); product_view boolean;
BEGIN
  IF auth.uid() IS NULL OR p_id IS NULL OR NOT EXISTS (SELECT FROM public.cafes WHERE id = c AND slug = 'khayal-aldeem' AND deleted_at IS NULL)
    THEN RAISE EXCEPTION 'هذا السجل غير متاح' USING ERRCODE = '42501'; END IF;
  owner := EXISTS (SELECT FROM public.cafes WHERE id = c AND owner_user_id = auth.uid());

  IF p_kind = 'finance_document' THEN
    SELECT * INTO d FROM public.bf_documents WHERE cafe_id = c AND id = p_id;
    IF NOT FOUND OR NOT aldeem_trail_private.document_visible(c, d) THEN RAISE EXCEPTION 'هذا السجل غير متاح' USING ERRCODE = '42501'; END IF;
    docs := ARRAY[d.id];
    header := jsonb_build_object('kind', 'finance_document', 'id', d.id, 'number', d.number, 'label', aldeem_trail_private.kind_label(d.kind), 'type', d.kind,
      'date', d.created_at, 'warehouse', (SELECT name FROM public.bf_warehouses WHERE cafe_id = c AND id = d.warehouse_id),
      'branch', (SELECT b.name FROM public.erp_branch_documents x JOIN public.branches b ON b.id = x.branch_id WHERE x.cafe_id = c AND x.document_id = d.id LIMIT 1),
      'party', (SELECT name FROM public.bf_parties WHERE cafe_id = c AND id = d.party_id), 'actor', aldeem_pack_private.person(c, d.created_by),
      'subtotal', d.subtotal, 'discount', d.discount, 'tax', d.tax, 'total', d.total, 'paid', d.paid, 'vatRate', d.vat_rate, 'note', d.note);
    lines := coalesce((SELECT jsonb_agg(jsonb_build_object('name', coalesce(l.name, i.name), 'quantity', l.quantity, 'unit', coalesce(l.unit_label, i.unit),
        'unitPrice', l.unit_price, 'net', l.net, 'tax', l.tax, 'cost', l.cost) ORDER BY l.id)
      FROM public.bf_document_lines l LEFT JOIN public.bf_items i ON (i.cafe_id, i.id) = (l.cafe_id, l.item_id) WHERE l.cafe_id = c AND l.document_id = d.id), '[]'::jsonb);
    related := coalesce((SELECT jsonb_agg(r ORDER BY r->>'date') FROM (
        SELECT aldeem_trail_private.doc_ref(c, o, 'المستند الأصلي') r FROM public.bf_documents o WHERE o.cafe_id = c AND o.id = d.reference_id
        UNION ALL SELECT aldeem_trail_private.doc_ref(c, o, CASE o.kind WHEN 'refund' THEN 'مرتجع على هذا المستند' WHEN 'receipt' THEN 'تحصيل لهذا المستند' ELSE 'مستند مرتبط' END)
          FROM public.bf_documents o WHERE o.cafe_id = c AND o.reference_id = d.id
        UNION ALL SELECT jsonb_build_object('kind', 'inventory_document', 'id', x.id, 'number', null, 'label', coalesce(aldeem_trail_private.op_label(po.operation, x.payload->>'purpose'), 'مستند مخزني'),
            'relation', 'المستند المخزني', 'date', x.created_at, 'code', x.code)
          FROM aldeem_pack_private.postings po JOIN public.erp_inventory_documents x ON (x.cafe_id, x.id) = (po.cafe_id, po.doc_id) WHERE po.cafe_id = c AND po.finance_id = d.id
        UNION ALL SELECT jsonb_build_object('kind', 'transfer', 'id', tr.id, 'number', tr.number, 'label', CASE tr.kind WHEN 'request' THEN 'طلب توريد' ELSE 'أمر تحويل' END,
            'relation', 'أمر التحويل', 'date', tr.created_at)
          FROM aldeem_pack_private.transfers tr WHERE tr.cafe_id = c AND EXISTS (SELECT FROM aldeem_pack_private.transfer_lines tl
            JOIN aldeem_pack_private.postings po ON po.cafe_id = tl.cafe_id AND po.doc_id IN (tl.out_doc, tl.in_doc)
            WHERE tl.cafe_id = c AND tl.transfer_id = tr.id AND (po.finance_id = d.id OR tl.difference_doc = d.id))
      ) q), '[]'::jsonb);
    events := coalesce((SELECT jsonb_agg(e ORDER BY e->>'at') FROM (
        SELECT jsonb_build_object('at', created_at, 'action', action, 'note', reason, 'by', aldeem_pack_private.person(c, created_by)) e FROM public.bf_invoice_payment_events WHERE cafe_id = c AND invoice_id = d.id
        UNION ALL SELECT jsonb_build_object('at', created_at, 'action', action, 'note', details->>'reason', 'by', aldeem_pack_private.person(c, created_by)) FROM public.bf_gl_events WHERE cafe_id = c AND entity_id = d.id
      ) q), '[]'::jsonb);

  ELSIF p_kind = 'inventory_document' THEN
    SELECT * INTO inv FROM public.erp_inventory_documents WHERE cafe_id = c AND id = p_id;
    IF NOT FOUND OR NOT aldeem_trail_private.warehouse_visible(c, inv.warehouse_id) THEN RAISE EXCEPTION 'هذا السجل غير متاح' USING ERRCODE = '42501'; END IF;
    fin := coalesce(inv.finance_document_id, (SELECT finance_id FROM aldeem_pack_private.postings WHERE cafe_id = c AND doc_id = inv.id));
    docs := CASE WHEN fin IS NULL THEN ARRAY[]::uuid[] ELSE ARRAY[fin] END;
    header := jsonb_build_object('kind', 'inventory_document', 'id', inv.id, 'number', (SELECT number FROM public.bf_documents WHERE cafe_id = c AND id = fin), 'code', inv.code,
      'label', coalesce(aldeem_trail_private.op_label((SELECT operation FROM aldeem_pack_private.postings WHERE cafe_id = c AND doc_id = inv.id), inv.payload->>'purpose'), 'مستند مخزني'),
      'type', inv.kind, 'status', inv.status, 'date', inv.effective_on, 'warehouse', (SELECT name FROM public.bf_warehouses WHERE cafe_id = c AND id = inv.warehouse_id),
      'party', (SELECT name FROM public.bf_parties WHERE cafe_id = c AND id = inv.party_id), 'actor', aldeem_pack_private.person(c, inv.created_by),
      'center', (SELECT cc.code || ' · ' || cc.name FROM aldeem_pack_private.postings po JOIN public.erp_cost_centers cc ON (cc.cafe_id, cc.id) = (po.cafe_id, po.center_id) WHERE po.cafe_id = c AND po.doc_id = inv.id),
      'note', inv.payload->>'note');
    lines := coalesce((SELECT jsonb_agg(jsonb_build_object('name', i.name, 'quantity', l.quantity, 'unit', coalesce(l.unit_name, i.unit), 'unitPrice', l.unit_cost,
        'expected', l.expected_quantity, 'counted', l.counted_quantity) ORDER BY l.position)
      FROM public.erp_inventory_lines l JOIN public.bf_items i ON (i.cafe_id, i.id) = (l.cafe_id, l.item_id) WHERE l.cafe_id = c AND l.document_id = inv.id), '[]'::jsonb);
    related := coalesce((SELECT jsonb_agg(r) FROM (
        SELECT aldeem_trail_private.doc_ref(c, o, 'المستند المالي') r FROM public.bf_documents o WHERE o.cafe_id = c AND o.id = fin
        UNION ALL SELECT jsonb_build_object('kind', 'transfer', 'id', tr.id, 'number', tr.number, 'label', CASE tr.kind WHEN 'request' THEN 'طلب توريد' ELSE 'أمر تحويل' END, 'relation', 'أمر التحويل', 'date', tr.created_at)
          FROM aldeem_pack_private.transfers tr WHERE tr.cafe_id = c AND tr.id::text = inv.payload->>'transferId'
      ) q), '[]'::jsonb);
    events := coalesce((SELECT jsonb_agg(jsonb_build_object('at', created_at, 'action', action, 'note', detail->>'note', 'by', aldeem_pack_private.person(c, actor)) ORDER BY created_at)
      FROM public.erp_inventory_events WHERE cafe_id = c AND record_id = inv.id), '[]'::jsonb);

  ELSIF p_kind = 'transfer' THEN
    SELECT * INTO t FROM aldeem_pack_private.transfers WHERE cafe_id = c AND id = p_id;
    IF NOT FOUND OR NOT (aldeem_trail_private.warehouse_visible(c, t.source_id) OR aldeem_trail_private.warehouse_visible(c, t.target_id))
      THEN RAISE EXCEPTION 'هذا السجل غير متاح' USING ERRCODE = '42501'; END IF;
    SELECT coalesce(array_agg(x), ARRAY[]::uuid[]) INTO docs FROM (
      SELECT po.finance_id x FROM aldeem_pack_private.transfer_lines tl JOIN aldeem_pack_private.postings po ON po.cafe_id = tl.cafe_id AND po.doc_id IN (tl.out_doc, tl.in_doc)
        WHERE tl.cafe_id = c AND tl.transfer_id = t.id AND po.finance_id IS NOT NULL
      UNION SELECT tl.difference_doc FROM aldeem_pack_private.transfer_lines tl WHERE tl.cafe_id = c AND tl.transfer_id = t.id AND tl.difference_doc IS NOT NULL) q;
    header := jsonb_build_object('kind', 'transfer', 'id', t.id, 'number', t.number, 'label', CASE t.kind WHEN 'request' THEN 'طلب توريد' ELSE 'أمر تحويل' END, 'type', t.kind,
      'status', t.status, 'date', t.created_at, 'warehouse', (SELECT name FROM public.bf_warehouses WHERE cafe_id = c AND id = t.source_id),
      'target', (SELECT name FROM public.bf_warehouses WHERE cafe_id = c AND id = t.target_id), 'actor', aldeem_pack_private.person(c, t.created_by), 'note', t.note, 'reason', t.reason);
    lines := coalesce((SELECT jsonb_agg(jsonb_build_object('name', i.name, 'quantity', l.requested, 'sent', l.sent, 'received', l.received, 'unit', i.unit,
        'net', l.sent_value, 'difference', l.difference_value) ORDER BY i.name)
      FROM aldeem_pack_private.transfer_lines l JOIN public.bf_items i ON (i.cafe_id, i.id) = (l.cafe_id, l.item_id) WHERE l.cafe_id = c AND l.transfer_id = t.id), '[]'::jsonb);
    related := coalesce((SELECT jsonb_agg(jsonb_build_object('kind', 'inventory_document', 'id', x.id, 'label', coalesce(aldeem_trail_private.op_label(po.operation, NULL), 'مستند مخزني'),
        'relation', (SELECT name FROM public.bf_warehouses WHERE cafe_id = c AND id = x.warehouse_id), 'date', x.created_at, 'code', x.code) ORDER BY x.created_at)
      FROM aldeem_pack_private.transfer_lines tl JOIN public.erp_inventory_documents x ON x.cafe_id = tl.cafe_id AND x.id IN (tl.out_doc, tl.in_doc)
      LEFT JOIN aldeem_pack_private.postings po ON (po.cafe_id, po.doc_id) = (x.cafe_id, x.id)
      WHERE tl.cafe_id = c AND tl.transfer_id = t.id), '[]'::jsonb);
    events := (SELECT coalesce(jsonb_agg(e ORDER BY e->>'at'), '[]'::jsonb) FROM (VALUES
        (jsonb_build_object('at', t.created_at, 'action', 'إنشاء الأمر', 'by', aldeem_pack_private.person(c, t.created_by))),
        (CASE WHEN t.approved_at IS NOT NULL THEN jsonb_build_object('at', t.approved_at, 'action', 'اعتماد', 'by', aldeem_pack_private.person(c, t.approved_by)) END),
        (CASE WHEN t.dispatched_at IS NOT NULL THEN jsonb_build_object('at', t.dispatched_at, 'action', 'إرسال', 'by', aldeem_pack_private.person(c, t.dispatched_by)) END),
        (CASE WHEN t.received_at IS NOT NULL THEN jsonb_build_object('at', t.received_at, 'action', 'استلام', 'by', aldeem_pack_private.person(c, t.received_by)) END),
        (CASE WHEN t.closed_at IS NOT NULL THEN jsonb_build_object('at', t.closed_at, 'action', CASE t.status WHEN 'rejected' THEN 'رفض' ELSE 'إلغاء' END, 'note', t.reason, 'by', aldeem_pack_private.person(c, t.closed_by)) END)
      ) v(e) WHERE e IS NOT NULL);

  ELSIF p_kind = 'item' THEN
    SELECT * INTO item FROM public.bf_items WHERE cafe_id = c AND id = p_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'هذا السجل غير متاح' USING ERRCODE = '42501'; END IF;
    product_view := owner OR aldeem_pack_private.ticked(c, 'inventory-products', 'view');
    IF NOT product_view AND NOT EXISTS (SELECT FROM public.bf_stock s WHERE s.cafe_id = c AND s.item_id = item.id AND aldeem_trail_private.warehouse_visible(c, s.warehouse_id))
      THEN RAISE EXCEPTION 'هذا السجل غير متاح' USING ERRCODE = '42501'; END IF;
    header := jsonb_build_object('kind', 'item', 'id', item.id, 'label', 'تتبع الصنف', 'name', item.name, 'sku', item.sku, 'barcode', item.barcode, 'unit', item.unit,
      'stock', coalesce((SELECT jsonb_agg(jsonb_build_object('warehouse', w.name, 'quantity', s.quantity, 'value', s.value) ORDER BY w.name)
        FROM public.bf_stock s JOIN public.bf_warehouses w ON (w.cafe_id, w.id) = (s.cafe_id, s.warehouse_id)
        WHERE s.cafe_id = c AND s.item_id = item.id AND (product_view OR aldeem_trail_private.warehouse_visible(c, s.warehouse_id))), '[]'::jsonb),
      'total', (SELECT count(*) FROM public.bf_movements m WHERE m.cafe_id = c AND m.item_id = item.id), 'offset', page_offset);
    -- Timeline: every movement, newest first, with where it came from and where it went
    RETURN jsonb_build_object('header', header, 'timeline', coalesce((SELECT jsonb_agg(row ORDER BY at DESC, mid DESC) FROM (
      SELECT m.created_at at, m.id mid, jsonb_build_object('at', m.created_at, 'document', d2.id, 'number', d2.number, 'warehouse', w.name, 'quantity', m.quantity,
        'unitCost', m.unit_cost, 'value', round(m.quantity * coalesce(m.unit_cost, 0), 2),
        'running', (SELECT sum(m2.quantity) FROM public.bf_movements m2 WHERE m2.cafe_id = c AND m2.warehouse_id = m.warehouse_id AND m2.item_id = m.item_id AND (m2.created_at, m2.id) <= (m.created_at, m.id)),
        'direction', CASE
          WHEN d2.kind = 'sale' THEN 'بيع' WHEN d2.kind = 'refund' THEN 'مرتجع' WHEN d2.kind = 'purchase' THEN 'وارد'
          WHEN fc.id IS NOT NULL THEN 'وارد من أسرة منتجة'
          WHEN po.operation IS NOT NULL THEN aldeem_trail_private.op_label(po.operation, x.payload->>'purpose')
          WHEN d2.kind = 'stock_transfer' THEN 'تحويل' WHEN m.quantity >= 0 THEN 'وارد' ELSE 'صادر' END,
        'source', CASE
          WHEN po.operation = 'transfer_in' THEN (SELECT CASE WHEN ss.kind = 'workshop' THEN 'المعمل · ' ELSE '' END || sw.name FROM aldeem_pack_private.transfers tr
            JOIN aldeem_pack_private.sites ss ON (ss.cafe_id, ss.warehouse_id) = (tr.cafe_id, tr.source_id) JOIN public.bf_warehouses sw ON (sw.cafe_id, sw.id) = (tr.cafe_id, tr.source_id)
            WHERE tr.cafe_id = c AND tr.id::text = x.payload->>'transferId')
          WHEN m.quantity > 0 THEN coalesce(p.name, CASE WHEN fc.id IS NOT NULL THEN 'أسرة منتجة' END)
          ELSE w.name END,
        'destination', CASE
          WHEN po.operation = 'transfer_out' THEN (SELECT tw.name FROM aldeem_pack_private.transfers tr JOIN public.bf_warehouses tw ON (tw.cafe_id, tw.id) = (tr.cafe_id, tr.target_id)
            WHERE tr.cafe_id = c AND tr.id::text = x.payload->>'transferId')
          WHEN d2.kind = 'sale' THEN coalesce((SELECT b.name FROM public.erp_branch_documents bd JOIN public.branches b ON b.id = bd.branch_id WHERE bd.cafe_id = c AND bd.document_id = d2.id LIMIT 1), p.name, 'عميل نقدي')
          WHEN m.quantity < 0 THEN coalesce(p.name, (SELECT name FROM public.bf_accounts WHERE cafe_id = c AND id = po.offset_id))
          ELSE w.name END,
        'transfer', (SELECT jsonb_build_object('id', tr.id, 'number', tr.number) FROM aldeem_pack_private.transfers tr WHERE tr.cafe_id = c AND tr.id::text = x.payload->>'transferId')) row
      FROM public.bf_movements m
      JOIN public.bf_documents d2 ON (d2.cafe_id, d2.id) = (m.cafe_id, m.document_id)
      LEFT JOIN public.bf_warehouses w ON (w.cafe_id, w.id) = (m.cafe_id, m.warehouse_id)
      LEFT JOIN public.bf_parties p ON (p.cafe_id, p.id) = (m.cafe_id, d2.party_id)
      LEFT JOIN aldeem_pack_private.postings po ON (po.cafe_id, po.finance_id) = (m.cafe_id, m.document_id)
      LEFT JOIN public.erp_inventory_documents x ON (x.cafe_id, x.id) = (po.cafe_id, po.doc_id)
      LEFT JOIN public.erp_family_consignments fc ON fc.cafe_id = m.cafe_id AND fc.finance_id = m.document_id
      WHERE m.cafe_id = c AND m.item_id = item.id AND (product_view OR aldeem_trail_private.warehouse_visible(c, m.warehouse_id))
      ORDER BY m.created_at DESC, m.id DESC LIMIT 50 OFFSET page_offset) q), '[]'::jsonb));
  ELSE
    RAISE EXCEPTION 'نوع السجل غير معروف';
  END IF;

  RETURN jsonb_build_object('header', header, 'lines', lines, 'journal', aldeem_trail_private.journal(c, docs),
    'movements', aldeem_trail_private.movements(c, docs), 'related', related, 'events', events);
END $$;

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA aldeem_trail_private FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.aldeem_record_trail(uuid, text, uuid, jsonb) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.aldeem_record_trail(uuid, text, uuid, jsonb) TO authenticated;
COMMIT;
