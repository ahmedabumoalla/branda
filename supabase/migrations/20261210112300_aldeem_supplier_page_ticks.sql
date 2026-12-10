BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '30s';

-- The supplier directory reads only with «عرض» on «الموردون وحساباتهم»: the purchase pages also carry suppliers.read for
-- their supplier picker, which used to open every supplier's statement and documents. The supplier portal sign-in follows
-- the same page's view and update. A stale discount is refused with a plain data error instead of 40001, which the API
-- layer retries until the gateway times out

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

CREATE OR REPLACE FUNCTION public.aldeem_supplier_portal_admin(p_action text, p_supplier uuid, p_user uuid DEFAULT NULL::uuid, p_email text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE c uuid := aldeem_pricing_private.cafe(); v public.bf_parties; l aldeem_purchase_private.supplier_portal_logins; mail text := lower(btrim(coalesce(p_email, '')));
BEGIN
  IF auth.uid() IS NULL OR c IS NULL OR p_supplier IS NULL OR p_action IS NULL OR p_action NOT IN ('read', 'check', 'grant', 'revoke') THEN RAISE EXCEPTION 'طلب غير صالح'; END IF;
  IF NOT employee_access_private.allows(c, CASE WHEN p_action = 'read' THEN 'suppliers.read' ELSE 'suppliers.update' END, false)
     OR NOT aldeem_pack_private.ticked(c, 'suppliers-directory', CASE WHEN p_action = 'read' THEN 'view' ELSE 'update' END) THEN
    RAISE EXCEPTION 'لا تملك صلاحية دخول الموردين' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v FROM public.bf_parties WHERE cafe_id = c AND id = p_supplier AND kind = 'supplier';
  IF NOT FOUND THEN RAISE EXCEPTION 'المورد غير موجود'; END IF;
  IF p_action = 'grant' THEN
    IF NOT v.active THEN RAISE EXCEPTION 'المورد موقوف فعّله أولًا'; END IF;
    IF p_user IS NULL OR mail !~ '^[^\s@]+@[^\s@]+\.[^\s@]+$' OR length(mail) > 160 THEN RAISE EXCEPTION 'بيانات الدخول غير صالحة'; END IF;
    IF NOT EXISTS (SELECT 1 FROM auth.users u WHERE u.id = p_user AND u.raw_app_meta_data->>'aldeem_supplier' = p_supplier::text AND lower(u.email) = mail) THEN
      RAISE EXCEPTION 'حساب الدخول ليس لهذا المورد' USING ERRCODE = '42501';
    END IF;
    IF EXISTS (SELECT 1 FROM public.cafes WHERE owner_user_id = p_user) OR EXISTS (SELECT 1 FROM public.bf_staff WHERE user_id = p_user)
       OR EXISTS (SELECT 1 FROM public.profiles WHERE id = p_user AND role = 'platform_admin') THEN
      RAISE EXCEPTION 'هذا البريد لحساب آخر في برندة' USING ERRCODE = '42501';
    END IF;
    IF EXISTS (SELECT 1 FROM aldeem_purchase_private.supplier_portal_logins WHERE user_id = p_user AND (cafe_id, supplier_id) <> (c, p_supplier)) THEN
      RAISE EXCEPTION 'هذا البريد مرتبط بمورد آخر' USING ERRCODE = '42501';
    END IF;
    INSERT INTO aldeem_purchase_private.supplier_portal_logins AS t (cafe_id, supplier_id, user_id, email, active, created_by, updated_by)
      VALUES (c, p_supplier, p_user, mail, true, auth.uid(), auth.uid())
      ON CONFLICT (cafe_id, supplier_id) DO UPDATE SET user_id = excluded.user_id, email = excluded.email, active = true, updated_at = now(), updated_by = auth.uid();
    INSERT INTO public.audit_logs (actor_id, cafe_id, action, entity_table, entity_id, new_data)
      VALUES (auth.uid(), c, 'aldeem_supplier_portal_granted', 'bf_parties', p_supplier, jsonb_build_object('email', mail));
  ELSIF p_action = 'revoke' THEN
    UPDATE aldeem_purchase_private.supplier_portal_logins SET active = false, updated_at = now(), updated_by = auth.uid() WHERE cafe_id = c AND supplier_id = p_supplier AND active;
    IF FOUND THEN
      INSERT INTO public.audit_logs (actor_id, cafe_id, action, entity_table, entity_id, new_data)
        VALUES (auth.uid(), c, 'aldeem_supplier_portal_revoked', 'bf_parties', p_supplier, '{}'::jsonb);
    END IF;
  END IF;
  SELECT * INTO l FROM aldeem_purchase_private.supplier_portal_logins WHERE cafe_id = c AND supplier_id = p_supplier;
  RETURN jsonb_build_object('enabled', coalesce(l.active, false), 'email', l.email, 'updatedAt', l.updated_at, 'supplierActive', v.active,
    'userId', CASE WHEN p_action = 'check' THEN l.user_id END);
END $function$;

CREATE OR REPLACE FUNCTION public.aldeem_discount_write(p_action text, p jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE c uuid := aldeem_pricing_private.cafe(); rid uuid := nullif(p->>'id', '')::uuid; old aldeem_pricing_private.discounts; owner boolean := aldeem_pricing_private.owner(c);
  v_kind text := p->>'kind'; v_scope text := coalesce(nullif(p->>'scope', ''), 'all'); ids uuid[];
BEGIN
  IF auth.uid() IS NULL OR jsonb_typeof(p) IS DISTINCT FROM 'object' OR octet_length(p::text) > 30000
    OR p_action NOT IN ('save', 'approve', 'toggle', 'delete') THEN RAISE EXCEPTION 'طلب غير صالح'; END IF;
  IF rid IS NOT NULL THEN
    SELECT * INTO old FROM aldeem_pricing_private.discounts WHERE cafe_id = c AND id = rid FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'الخصم غير موجود'; END IF;
    IF old.revision IS DISTINCT FROM (p->>'revision')::int THEN RAISE EXCEPTION 'تغير الخصم أعد فتحه' USING ERRCODE = '22023'; END IF;
  END IF;
  IF p_action = 'approve' THEN
    IF rid IS NULL OR NOT aldeem_pack_private.ticked(c, 'discounts-management', 'approve') THEN RAISE EXCEPTION 'لا تملك صلاحية اعتماد الخصومات' USING ERRCODE = '42501'; END IF;
    IF NOT owner AND old.created_by = auth.uid() THEN RAISE EXCEPTION 'يعتمد الخصم موظف غير الذي أنشأه' USING ERRCODE = '42501'; END IF;
    UPDATE aldeem_pricing_private.discounts SET approved_by = auth.uid(), approved_at = now(), revision = revision + 1 WHERE cafe_id = c AND id = rid;
    RETURN rid;
  ELSIF p_action = 'toggle' THEN
    IF rid IS NULL OR NOT aldeem_pack_private.ticked(c, 'discounts-management', 'update') THEN RAISE EXCEPTION 'لا تملك صلاحية تعديل الخصومات' USING ERRCODE = '42501'; END IF;
    UPDATE aldeem_pricing_private.discounts SET active = NOT active, revision = revision + 1 WHERE cafe_id = c AND id = rid;
    RETURN rid;
  ELSIF p_action = 'delete' THEN
    IF rid IS NULL OR NOT aldeem_pack_private.ticked(c, 'discounts-management', 'delete') THEN RAISE EXCEPTION 'لا تملك صلاحية حذف الخصومات' USING ERRCODE = '42501'; END IF;
    IF EXISTS (SELECT 1 FROM aldeem_pricing_private.applications WHERE cafe_id = c AND discount_id = rid) THEN RAISE EXCEPTION 'الخصم مستخدم في فواتير، أوقفه بدل حذفه'; END IF;
    DELETE FROM aldeem_pricing_private.discounts WHERE cafe_id = c AND id = rid;
    RETURN rid;
  END IF;
  IF NOT aldeem_pack_private.ticked(c, 'discounts-management', CASE WHEN rid IS NULL THEN 'create' ELSE 'update' END) THEN RAISE EXCEPTION 'لا تملك صلاحية هذا الإجراء' USING ERRCODE = '42501'; END IF;
  SELECT coalesce(array_agg(DISTINCT x::uuid), '{}') INTO ids FROM jsonb_array_elements_text(CASE WHEN jsonb_typeof(p->'itemIds') = 'array' THEN p->'itemIds' ELSE '[]'::jsonb END) x;
  IF v_scope = 'items' AND (cardinality(ids) = 0 OR EXISTS (SELECT 1 FROM unnest(ids) u WHERE NOT EXISTS (SELECT 1 FROM public.bf_items WHERE cafe_id = c AND id = u))) THEN RAISE EXCEPTION 'اختر الأصناف المشمولة'; END IF;
  IF v_kind IN ('supplier', 'branch_supplier') AND nullif(p->>'supplierId', '') IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.bf_parties WHERE cafe_id = c AND id = (p->>'supplierId')::uuid AND kind = 'supplier')
    THEN RAISE EXCEPTION 'المورد غير متاح'; END IF;
  IF rid IS NULL THEN
    INSERT INTO aldeem_pricing_private.discounts (cafe_id, name, kind, supplier_id, branch_id, scope, scope_value, item_ids, mode, value, starts_on, ends_on, active, note, created_by, approved_by, approved_at)
      VALUES (c, btrim(coalesce(p->>'name', '')), v_kind, CASE WHEN v_kind IN ('supplier', 'branch_supplier') THEN nullif(p->>'supplierId', '')::uuid END,
        CASE WHEN v_kind <> 'supplier' THEN nullif(p->>'branchId', '')::uuid END, v_scope, CASE WHEN v_scope IN ('flavor', 'weight') THEN btrim(coalesce(p->>'scopeValue', '')) ELSE '' END,
        CASE WHEN v_scope = 'items' THEN ids ELSE '{}' END, p->>'mode', (p->>'value')::numeric, nullif(p->>'startsOn', '')::date, nullif(p->>'endsOn', '')::date,
        coalesce((p->>'active')::boolean, true), left(btrim(coalesce(p->>'note', '')), 500), auth.uid(),
        CASE WHEN owner THEN auth.uid() END, CASE WHEN owner THEN now() END)
      RETURNING id INTO rid;
  ELSE
    -- An edit by anyone but the owner needs a fresh approval
    UPDATE aldeem_pricing_private.discounts SET name = btrim(coalesce(p->>'name', '')), kind = v_kind,
      supplier_id = CASE WHEN v_kind IN ('supplier', 'branch_supplier') THEN nullif(p->>'supplierId', '')::uuid END,
      branch_id = CASE WHEN v_kind <> 'supplier' THEN nullif(p->>'branchId', '')::uuid END, scope = v_scope,
      scope_value = CASE WHEN v_scope IN ('flavor', 'weight') THEN btrim(coalesce(p->>'scopeValue', '')) ELSE '' END, item_ids = CASE WHEN v_scope = 'items' THEN ids ELSE '{}' END,
      mode = p->>'mode', value = (p->>'value')::numeric, starts_on = nullif(p->>'startsOn', '')::date, ends_on = nullif(p->>'endsOn', '')::date,
      active = coalesce((p->>'active')::boolean, active), note = left(btrim(coalesce(p->>'note', '')), 500),
      approved_by = CASE WHEN owner THEN auth.uid() END, approved_at = CASE WHEN owner THEN now() END, revision = revision + 1
    WHERE cafe_id = c AND id = rid;
  END IF;
  RETURN rid;
EXCEPTION WHEN check_violation THEN RAISE EXCEPTION 'راجع نوع الخصم ونطاقه وقيمته وفترته';
END $function$;
COMMIT;
