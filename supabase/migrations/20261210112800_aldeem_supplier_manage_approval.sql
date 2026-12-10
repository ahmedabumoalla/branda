BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '30s';

-- Archiving and deleting a supplier bypassed the approval an employee's manager gives for his updates and deletions:
-- an employee whose suppliers.update or suppliers.delete carries an approver is now refused, and the suppliers reader tells
-- the page (can.archive, can.remove) so the buttons stay hidden for him. The owner and employees without an approver are unchanged

CREATE OR REPLACE FUNCTION aldeem_purchase_private.needs_approval(c uuid, k text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO '' AS $$
  SELECT brand_finance_private.role_for(c) IS DISTINCT FROM 'owner' AND EXISTS (SELECT 1 FROM public.bf_staff s
    WHERE s.cafe_id = c AND s.user_id = auth.uid() AND s.active AND nullif(s.action_permissions->k->>'approverId', '') IS NOT NULL)
$$;
REVOKE ALL ON FUNCTION aldeem_purchase_private.needs_approval(uuid, text) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.aldeem_supplier_manage(p_action text, p_id uuid, p_revision integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE c uuid := aldeem_pricing_private.cafe(); v public.bf_parties; rev integer; why text;
BEGIN
  IF auth.uid() IS NULL OR c IS NULL OR p_id IS NULL OR p_action IS NULL OR p_action NOT IN ('archive', 'restore', 'delete') THEN RAISE EXCEPTION 'طلب غير صالح'; END IF;
  IF NOT employee_access_private.allows(c, CASE WHEN p_action = 'delete' THEN 'suppliers.delete' ELSE 'suppliers.update' END, false) THEN
    RAISE EXCEPTION '%', CASE WHEN p_action = 'delete' THEN 'لا تملك صلاحية حذف الموردين' ELSE 'لا تملك صلاحية أرشفة الموردين' END USING ERRCODE = '42501';
  END IF;
  -- An employee whose updates and deletions go to an approver cannot archive or delete on his own (migration 20261210112800)
  IF aldeem_purchase_private.needs_approval(c, CASE WHEN p_action = 'delete' THEN 'suppliers.delete' ELSE 'suppliers.update' END) THEN
    RAISE EXCEPTION 'أرشفة المورد وحذفه يعتمدهما مسؤولك المباشر اطلب منه تنفيذ ذلك' USING ERRCODE = '42501';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(c::text, 60412));
  SELECT * INTO v FROM public.bf_parties WHERE cafe_id = c AND id = p_id AND kind = 'supplier' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'المورد غير موجود'; END IF;
  SELECT revision INTO rev FROM public.erp_purchase_suppliers WHERE cafe_id = c AND id = p_id FOR UPDATE;
  IF coalesce(rev, 0) IS DISTINCT FROM p_revision THEN RAISE EXCEPTION 'تغير ملف المورد أعد فتحه' USING ERRCODE = '22023'; END IF;
  IF p_action = 'delete' THEN
    why := aldeem_purchase_private.supplier_blocker(c, p_id);
    IF why IS NOT NULL THEN RAISE EXCEPTION '%', why; END IF;
    DELETE FROM aldeem_purchase_private.supplier_items WHERE cafe_id = c AND supplier_id = p_id;
    UPDATE aldeem_pack_private.products SET supplier_id = NULL WHERE cafe_id = c AND supplier_id = p_id;
    DELETE FROM aldeem_purchase_private.supplier_portal_logins WHERE cafe_id = c AND supplier_id = p_id;
    DELETE FROM public.erp_purchase_suppliers WHERE cafe_id = c AND id = p_id;
    DELETE FROM public.bf_parties WHERE cafe_id = c AND id = p_id;
  ELSE
    IF EXISTS (SELECT 1 FROM public.erp_families f WHERE f.cafe_id = c AND f.supplier_id = p_id) THEN RAISE EXCEPTION 'هذا المورد ملف أسرة منتجة ويدار من صفحة حسابات الأسر'; END IF;
    UPDATE public.bf_parties SET active = p_action = 'restore',
      details = CASE WHEN p_action = 'archive' THEN details || jsonb_build_object('archived', true, 'archivedAt', now(), 'archivedBy', auth.uid()) ELSE details - 'archived' - 'archivedAt' - 'archivedBy' END
    WHERE cafe_id = c AND id = p_id;
    UPDATE public.erp_purchase_suppliers SET payload = payload || jsonb_build_object('active', p_action = 'restore'), revision = revision + 1 WHERE cafe_id = c AND id = p_id;
    -- An archived supplier loses its portal sign-in; restoring does not reopen it on its own
    IF p_action = 'archive' THEN
      UPDATE aldeem_purchase_private.supplier_portal_logins SET active = false, updated_at = now(), updated_by = auth.uid() WHERE cafe_id = c AND supplier_id = p_id AND active;
    END IF;
  END IF;
  INSERT INTO public.audit_logs (actor_id, cafe_id, action, entity_table, entity_id, new_data)
    VALUES (auth.uid(), c, 'aldeem_supplier_' || p_action, 'bf_parties', p_id, jsonb_build_object('name', v.name, 'taxNumber', v.tax_number));
  RETURN jsonb_build_object('id', p_id, 'action', p_action);
END $$;
CREATE OR REPLACE FUNCTION public.aldeem_suppliers_read(p_mode text, p_id uuid DEFAULT NULL::uuid, p_filter jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE c uuid := aldeem_pricing_private.cafe(); q text := btrim(coalesce(p_filter->>'query', '')); arch boolean := coalesce(p_filter->>'archived', '') = 'true'; v_off int := greatest(0, least(coalesce((p_filter->>'offset')::int, 0), 100000));
  v_s public.bf_parties; prof jsonb;
BEGIN
  IF auth.uid() IS NULL OR NOT employee_access_private.allows(c, 'suppliers.read', false) OR NOT aldeem_pack_private.ticked(c, 'suppliers-directory', 'view') THEN RAISE EXCEPTION 'لا تملك صلاحية الموردين' USING ERRCODE = '42501'; END IF;
  IF length(q) > 100 THEN RAISE EXCEPTION 'البحث طويل جدًا'; END IF;
  IF p_mode = 'list' THEN
    RETURN jsonb_build_object(
      'rows', coalesce((SELECT jsonb_agg(r ORDER BY r->>'name') FROM (
        SELECT jsonb_build_object('id', s.id, 'name', s.name, 'phone', s.phone, 'taxNumber', s.tax_number, 'active', s.active, 'archived', coalesce(s.details->>'archived', '') = 'true',
          'balance', aldeem_purchase_private.balance(c, s.id),
          'lastPurchase', (SELECT max(d.created_at) FROM public.bf_documents d WHERE d.cafe_id = c AND d.party_id = s.id AND d.kind = 'purchase')) r
        FROM public.bf_parties s WHERE s.cafe_id = c AND s.kind = 'supplier' AND (coalesce(s.details->>'archived', '') = 'true') = arch
          AND (q = '' OR position(lower(q) IN lower(s.name)) > 0 OR position(q IN coalesce(s.phone, '')) > 0 OR position(q IN coalesce(s.tax_number, '')) > 0)
        ORDER BY s.name LIMIT 60 OFFSET v_off) x), '[]'::jsonb),
      'total', (SELECT count(*) FROM public.bf_parties s WHERE s.cafe_id = c AND s.kind = 'supplier' AND (coalesce(s.details->>'archived', '') = 'true') = arch),
      'archivedTotal', (SELECT count(*) FROM public.bf_parties s WHERE s.cafe_id = c AND s.kind = 'supplier' AND coalesce(s.details->>'archived', '') = 'true'),
      'can', jsonb_build_object('create', employee_access_private.allows(c, 'suppliers.create', false), 'update', employee_access_private.allows(c, 'suppliers.update', false),
        'delete', employee_access_private.allows(c, 'suppliers.delete', false), 'pay', employee_access_private.allows(c, 'suppliers.pay', false),
        'archive', employee_access_private.allows(c, 'suppliers.update', false) AND NOT aldeem_purchase_private.needs_approval(c, 'suppliers.update'),
        'remove', employee_access_private.allows(c, 'suppliers.delete', false) AND NOT aldeem_purchase_private.needs_approval(c, 'suppliers.delete'),
        'discounts', aldeem_pack_private.ticked(c, 'discounts-management', 'view')));
  END IF;
  SELECT * INTO v_s FROM public.bf_parties WHERE cafe_id = c AND id = p_id AND kind = 'supplier';
  IF NOT FOUND THEN RAISE EXCEPTION 'المورد غير موجود'; END IF;
  IF p_mode = 'profile' THEN
    SELECT payload || jsonb_build_object('revision', revision) INTO prof FROM public.erp_purchase_suppliers WHERE cafe_id = c AND id = v_s.id;
    RETURN jsonb_build_object('supplier', coalesce(prof, '{}'::jsonb) || jsonb_build_object('id', v_s.id, 'name', v_s.name, 'phone', coalesce(v_s.phone, ''), 'email', coalesce(v_s.email, ''),
        'taxNumber', coalesce(v_s.tax_number, ''), 'active', v_s.active, 'revision', coalesce((prof->>'revision')::int, 0)),
      'archived', coalesce(v_s.details->>'archived', '') = 'true', 'family', EXISTS (SELECT 1 FROM public.erp_families f WHERE f.cafe_id = c AND f.supplier_id = v_s.id),
      'deletable', aldeem_purchase_private.supplier_blocker(c, v_s.id) IS NULL,
      'balance', aldeem_purchase_private.balance(c, v_s.id),
      'purchases', (SELECT jsonb_build_object('count', count(*), 'total', coalesce(sum(total), 0), 'last', max(created_at)) FROM public.bf_documents WHERE cafe_id = c AND party_id = v_s.id AND kind = 'purchase'),
      'returns', (SELECT jsonb_build_object('count', count(*), 'total', coalesce(sum(total), 0)) FROM public.bf_documents d WHERE d.cafe_id = c AND d.party_id = v_s.id AND d.kind = 'refund'
        AND EXISTS (SELECT 1 FROM public.bf_documents o WHERE o.cafe_id = c AND o.id = d.reference_id AND o.kind = 'purchase')));
  ELSIF p_mode = 'statement' THEN
    RETURN coalesce((SELECT jsonb_agg(x ORDER BY x->>'at', x->>'id') FROM (
      SELECT jsonb_build_object('id', j.id, 'at', j.created_at, 'document', d.id, 'number', d.number, 'displayNumber', aldeem_sales_private.document_number(c, d.id), 'kind', d.kind, 'account', a.code || ' · ' || a.name,
        'memo', coalesce(nullif(j.memo, ''), d.note, ''), 'debit', j.debit, 'credit', j.credit,
        'balance', sum(j.credit - j.debit) OVER (ORDER BY j.created_at, j.id)) x
      FROM public.bf_journal j JOIN public.bf_accounts a ON a.cafe_id = j.cafe_id AND a.id = j.account_id
      LEFT JOIN public.bf_documents d ON d.cafe_id = j.cafe_id AND d.id = j.document_id
      WHERE j.cafe_id = c AND j.party_id = v_s.id AND a.kind = 'payable' ORDER BY j.created_at DESC, j.id DESC LIMIT 300 OFFSET v_off) y), '[]'::jsonb);
  ELSIF p_mode = 'documents' THEN
    RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', d.id, 'kind', d.kind, 'number', d.number, 'displayNumber', aldeem_sales_private.document_number(c, d.id), 'at', d.created_at, 'total', d.total, 'paid', d.paid, 'tax', d.tax) ORDER BY d.created_at DESC)
      FROM (SELECT * FROM public.bf_documents WHERE cafe_id = c AND party_id = v_s.id AND kind IN ('purchase', 'refund', 'expense') ORDER BY created_at DESC LIMIT 100 OFFSET v_off) d), '[]'::jsonb);
  ELSIF p_mode = 'items' THEN
    RETURN jsonb_build_object(
      'items', coalesce((SELECT jsonb_agg(jsonb_build_object('item', i.id, 'name', i.name, 'sku', i.sku, 'unit', i.unit, 'supplierSku', x.supplier_sku, 'lastPrice', x.last_price,
          'isDefault', x.is_default, 'note', x.note, 'flavor', e.payload->>'flavor', 'weight', e.payload->>'weight') ORDER BY i.name)
        FROM aldeem_purchase_private.supplier_items x JOIN public.bf_items i ON i.cafe_id = x.cafe_id AND i.id = x.item_id
        LEFT JOIN public.erp_inventory_items e ON e.cafe_id = x.cafe_id AND e.item_id = x.item_id
        WHERE x.cafe_id = c AND x.supplier_id = v_s.id), '[]'::jsonb),
      'warehouses', coalesce((SELECT jsonb_agg(jsonb_build_object('item', i.id, 'name', i.name, 'warehouse', w.name) ORDER BY i.name, w.name)
        FROM aldeem_pack_private.products pr JOIN public.bf_items i ON i.cafe_id = pr.cafe_id AND i.id = pr.item_id
        JOIN public.bf_warehouses w ON w.cafe_id = pr.cafe_id AND w.id = pr.warehouse_id WHERE pr.cafe_id = c AND pr.supplier_id = v_s.id), '[]'::jsonb));
  ELSIF p_mode = 'discounts' THEN
    RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', d.id, 'number', d.number, 'name', d.name, 'kind', d.kind, 'scope', d.scope, 'scopeValue', d.scope_value,
        'items', cardinality(d.item_ids), 'mode', d.mode, 'value', d.value, 'startsOn', d.starts_on, 'endsOn', d.ends_on, 'active', d.active,
        'approved', d.approved_at IS NOT NULL, 'live', aldeem_pricing_private.live(d)) ORDER BY d.number DESC)
      FROM aldeem_pricing_private.discounts d WHERE d.cafe_id = c AND d.supplier_id = v_s.id), '[]'::jsonb);
  END IF;
  RAISE EXCEPTION 'عرض غير صالح';
END $function$;

COMMIT;
