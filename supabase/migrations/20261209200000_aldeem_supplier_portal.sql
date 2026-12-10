BEGIN;
SET LOCAL lock_timeout='2s'; SET LOCAL statement_timeout='30s';

-- Aldeem supplier portal («مورد»): the owner, or an employee holding «تعديل» on «الموردون وحساباتهم» (suppliers.update),
-- gives a supplier an email and a password. The supplier signs in at /aldeem/supplier/login and reads only its own record.
-- The supplier is never taken from the client: every read resolves it from auth.uid() through the link below.
-- Nothing here sends a message. No foreign keys to auth.users or bf_parties so no lock is taken on those shared tables;
-- the functions check both on every call.

CREATE TABLE aldeem_purchase_private.supplier_portal_logins (
  cafe_id uuid NOT NULL,
  supplier_id uuid NOT NULL,
  user_id uuid NOT NULL,
  email text NOT NULL CHECK (length(email) BETWEEN 3 AND 160),
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid,
  PRIMARY KEY (cafe_id, supplier_id),
  UNIQUE (user_id)
);
ALTER TABLE aldeem_purchase_private.supplier_portal_logins ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON aldeem_purchase_private.supplier_portal_logins FROM PUBLIC, anon, authenticated;

-- The supplier the signed-in user may read, or NULL: an active link to an active supplier of Aldeem
CREATE FUNCTION aldeem_purchase_private.portal_supplier()
RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT l.supplier_id FROM aldeem_purchase_private.supplier_portal_logins l
  JOIN public.bf_parties s ON s.cafe_id = l.cafe_id AND s.id = l.supplier_id AND s.kind = 'supplier' AND s.active
  WHERE auth.uid() IS NOT NULL AND l.cafe_id = aldeem_pricing_private.cafe() AND l.user_id = auth.uid() AND l.active
$$;
REVOKE ALL ON FUNCTION aldeem_purchase_private.portal_supplier() FROM PUBLIC, anon, authenticated;

-- The supplier's own page. Parts: summary (profile, balance, invoices, returns, payments, purchase orders, products,
-- agreed discounts), statement (its payable ledger lines), invoice (one purchase invoice or return of its own), order
-- (one issued purchase order of its own). Internal notes, cost centres, warehouses and staff names are never returned
CREATE FUNCTION public.aldeem_supplier_portal(p_part text DEFAULT 'summary', p_id uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE c uuid := aldeem_pricing_private.cafe(); s uuid := aldeem_purchase_private.portal_supplier(); v public.bf_parties; doc jsonb;
BEGIN
  IF auth.uid() IS NULL OR c IS NULL OR s IS NULL THEN
    IF p_part = 'summary' THEN RETURN NULL; END IF;
    RAISE EXCEPTION 'دخول المورد غير مفعل' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO STRICT v FROM public.bf_parties WHERE cafe_id = c AND id = s;
  IF p_part = 'summary' THEN
    RETURN jsonb_build_object(
      'brand', (SELECT jsonb_build_object('name', name, 'slug', slug) FROM public.cafes WHERE id = c),
      'supplier', jsonb_build_object('name', v.name, 'taxNumber', coalesce(v.tax_number, ''), 'phone', coalesce(v.phone, ''), 'email', coalesce(v.email, ''),
        'commercialRegistration', coalesce((SELECT payload->>'commercialRegistration' FROM public.erp_purchase_suppliers WHERE cafe_id = c AND id = s), '')),
      'balance', aldeem_purchase_private.balance(c, s),
      'invoices', coalesce((SELECT jsonb_agg(jsonb_build_object('id', d.id, 'number', coalesce(aldeem_sales_private.document_number(c, d.id), d.number::text), 'at', d.created_at,
          'subtotal', d.subtotal, 'discount', d.discount, 'tax', d.tax, 'total', d.total, 'paid', d.paid) ORDER BY d.created_at DESC)
        FROM (SELECT * FROM public.bf_documents WHERE cafe_id = c AND party_id = s AND kind = 'purchase' ORDER BY created_at DESC LIMIT 200) d), '[]'::jsonb),
      'returns', coalesce((SELECT jsonb_agg(jsonb_build_object('id', d.id, 'number', coalesce(aldeem_sales_private.document_number(c, d.id), d.number::text), 'at', d.created_at,
          'tax', d.tax, 'total', d.total, 'invoice', coalesce(aldeem_sales_private.document_number(c, d.reference_id), (SELECT o.number::text FROM public.bf_documents o WHERE o.cafe_id = c AND o.id = d.reference_id))) ORDER BY d.created_at DESC)
        FROM (SELECT x.* FROM public.bf_documents x WHERE x.cafe_id = c AND x.party_id = s AND x.kind = 'refund'
          AND EXISTS (SELECT 1 FROM public.bf_documents o WHERE o.cafe_id = c AND o.id = x.reference_id AND o.kind = 'purchase') ORDER BY x.created_at DESC LIMIT 200) d), '[]'::jsonb),
      'payments', coalesce((SELECT jsonb_agg(jsonb_build_object('id', d.id, 'number', coalesce(aldeem_sales_private.document_number(c, d.id), d.number::text), 'at', d.created_at,
          'kind', d.kind, 'total', d.total) ORDER BY d.created_at DESC)
        FROM (SELECT * FROM public.bf_documents WHERE cafe_id = c AND party_id = s AND kind IN ('settlement', 'expense') ORDER BY created_at DESC LIMIT 200) d), '[]'::jsonb),
      'orders', coalesce((SELECT jsonb_agg(jsonb_build_object('id', r.id, 'number', r.number, 'date', coalesce(r.payload->>'date', (r.created_at AT TIME ZONE 'Asia/Riyadh')::date::text),
          'dueDate', r.payload->>'dueDate', 'status', r.status, 'lines', jsonb_array_length(CASE WHEN jsonb_typeof(r.payload->'lines') = 'array' THEN r.payload->'lines' ELSE '[]'::jsonb END),
          'total', (r.payload#>>'{postedTotals,total}')::numeric, 'totals', aldeem_purchase_private.portal_order_totals(r.payload)) ORDER BY r.created_at DESC)
        FROM (SELECT * FROM public.erp_purchase_documents WHERE cafe_id = c AND supplier_id = s AND kind = 'order' AND status IN ('approved', 'converted', 'posted')
          ORDER BY created_at DESC LIMIT 200) r), '[]'::jsonb),
      'items', coalesce((SELECT jsonb_agg(jsonb_build_object('name', i.name, 'sku', i.sku, 'unit', i.unit, 'supplierSku', x.supplier_sku, 'lastPrice', x.last_price) ORDER BY i.name)
        FROM aldeem_purchase_private.supplier_items x JOIN public.bf_items i ON i.cafe_id = x.cafe_id AND i.id = x.item_id
        WHERE x.cafe_id = c AND x.supplier_id = s), '[]'::jsonb),
      'discounts', coalesce((SELECT jsonb_agg(jsonb_build_object('number', d.number, 'name', d.name, 'kind', d.kind, 'branch', b.name, 'scope', d.scope, 'scopeValue', d.scope_value,
          'items', cardinality(d.item_ids), 'mode', d.mode, 'value', d.value, 'startsOn', d.starts_on, 'endsOn', d.ends_on, 'live', aldeem_pricing_private.live(d)) ORDER BY d.number DESC)
        FROM aldeem_pricing_private.discounts d LEFT JOIN public.branches b ON b.id = d.branch_id
        WHERE d.cafe_id = c AND d.supplier_id = s AND d.active AND d.approved_at IS NOT NULL AND (d.ends_on IS NULL OR d.ends_on >= (now() AT TIME ZONE 'Asia/Riyadh')::date)), '[]'::jsonb));
  ELSIF p_part = 'statement' THEN
    RETURN coalesce((SELECT jsonb_agg(x ORDER BY x->>'at', x->>'id') FROM (
      SELECT jsonb_build_object('id', j.id, 'at', j.created_at, 'kind', d.kind,
        'number', CASE WHEN d.id IS NULL THEN NULL ELSE coalesce(aldeem_sales_private.document_number(c, d.id), d.number::text) END,
        'debit', j.debit, 'credit', j.credit, 'balance', sum(j.credit - j.debit) OVER (ORDER BY j.created_at, j.id)) x
      FROM public.bf_journal j JOIN public.bf_accounts a ON a.cafe_id = j.cafe_id AND a.id = j.account_id
      LEFT JOIN public.bf_documents d ON d.cafe_id = j.cafe_id AND d.id = j.document_id
      WHERE j.cafe_id = c AND j.party_id = s AND a.kind = 'payable' ORDER BY j.created_at DESC, j.id DESC LIMIT 500) y), '[]'::jsonb);
  ELSIF p_part = 'invoice' THEN
    SELECT jsonb_build_object('id', d.id, 'kind', d.kind, 'number', coalesce(aldeem_sales_private.document_number(c, d.id), d.number::text), 'at', d.created_at,
        'subtotal', d.subtotal, 'discount', d.discount, 'tax', d.tax, 'total', d.total, 'paid', d.paid,
        'lines', coalesce((SELECT jsonb_agg(jsonb_build_object('name', l.name, 'quantity', l.quantity, 'unit', coalesce(nullif(l.unit_label, ''), i.unit), 'price', l.unit_price, 'net', l.net, 'tax', l.tax) ORDER BY l.id)
          FROM public.bf_document_lines l LEFT JOIN public.bf_items i ON i.cafe_id = l.cafe_id AND i.id = l.item_id WHERE l.cafe_id = c AND l.document_id = d.id), '[]'::jsonb))
      INTO doc FROM public.bf_documents d
      WHERE d.cafe_id = c AND d.id = p_id AND d.party_id = s
        AND (d.kind = 'purchase' OR (d.kind = 'refund' AND EXISTS (SELECT 1 FROM public.bf_documents o WHERE o.cafe_id = c AND o.id = d.reference_id AND o.kind = 'purchase')));
    IF doc IS NULL THEN RAISE EXCEPTION 'المستند غير متاح' USING ERRCODE = '42501'; END IF;
    RETURN doc;
  ELSIF p_part = 'order' THEN
    SELECT jsonb_build_object('id', r.id, 'number', r.number, 'date', coalesce(r.payload->>'date', (r.created_at AT TIME ZONE 'Asia/Riyadh')::date::text), 'dueDate', r.payload->>'dueDate',
        'status', r.status, 'terms', left(coalesce(r.payload->>'terms', ''), 2000), 'total', (r.payload#>>'{postedTotals,total}')::numeric,
        'totals', aldeem_purchase_private.portal_order_totals(r.payload),
        'lines', coalesce((SELECT jsonb_agg(jsonb_build_object('name', coalesce(i.name, nullif(l->>'description', ''), 'صنف'), 'unit', coalesce(nullif(l->>'unit', ''), i.unit, ''),
            'quantity', (l->>'quantity')::numeric, 'price', (l->>'price')::numeric, 'discount', coalesce((l->>'discount')::numeric, 0),
            'discountType', coalesce(l->>'discountType', 'amount'), 'taxRate', coalesce((l->>'taxRate')::numeric, 0)) ORDER BY n)
          FROM jsonb_array_elements(CASE WHEN jsonb_typeof(r.payload->'lines') = 'array' THEN r.payload->'lines' ELSE '[]'::jsonb END) WITH ORDINALITY e(l, n)
          LEFT JOIN public.bf_items i ON i.cafe_id = c AND i.id::text = l->>'itemId'), '[]'::jsonb))
      INTO doc FROM public.erp_purchase_documents r
      WHERE r.cafe_id = c AND r.id = p_id AND r.supplier_id = s AND r.kind = 'order' AND r.status IN ('approved', 'converted', 'posted');
    IF doc IS NULL THEN RAISE EXCEPTION 'أمر الشراء غير متاح' USING ERRCODE = '42501'; END IF;
    RETURN doc;
  END IF;
  RAISE EXCEPTION 'عرض غير صالح';
END $$;

-- The figures an order's total is computed from, without its notes, cost centres or accounts
CREATE FUNCTION aldeem_purchase_private.portal_order_totals(p jsonb)
RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT jsonb_build_object('taxInclusive', coalesce((p->>'taxInclusive')::boolean, true), 'exchangeRate', coalesce((p->>'exchangeRate')::numeric, 1),
    'discount', coalesce((p->>'discount')::numeric, 0), 'discountType', coalesce(p->>'discountType', 'amount'),
    'shipping', coalesce((p->>'shipping')::numeric, 0), 'adjustment', coalesce((p->>'adjustment')::numeric, 0),
    'lines', coalesce((SELECT jsonb_agg(jsonb_build_object('quantity', coalesce((l->>'quantity')::numeric, 0), 'price', coalesce((l->>'price')::numeric, 0),
        'discount', coalesce((l->>'discount')::numeric, 0), 'discountType', coalesce(l->>'discountType', 'amount'), 'taxRate', coalesce((l->>'taxRate')::numeric, 0)) ORDER BY n)
      FROM jsonb_array_elements(CASE WHEN jsonb_typeof(p->'lines') = 'array' THEN p->'lines' ELSE '[]'::jsonb END) WITH ORDINALITY e(l, n)), '[]'::jsonb))
$$;
REVOKE ALL ON FUNCTION aldeem_purchase_private.portal_order_totals(jsonb) FROM PUBLIC, anon, authenticated;

-- Managing a supplier's sign-in from its record. read: suppliers.read; check, grant and revoke: suppliers.update.
-- check answers the user already linked so the server keeps one sign-in per supplier; grant links only a user the server
-- created as this supplier's portal account (app metadata aldeem_supplier = the supplier) that is no owner, staff or
-- administrator, and that no other supplier holds
CREATE FUNCTION public.aldeem_supplier_portal_admin(p_action text, p_supplier uuid, p_user uuid DEFAULT NULL, p_email text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE c uuid := aldeem_pricing_private.cafe(); v public.bf_parties; l aldeem_purchase_private.supplier_portal_logins; mail text := lower(btrim(coalesce(p_email, '')));
BEGIN
  IF auth.uid() IS NULL OR c IS NULL OR p_supplier IS NULL OR p_action IS NULL OR p_action NOT IN ('read', 'check', 'grant', 'revoke') THEN RAISE EXCEPTION 'طلب غير صالح'; END IF;
  IF NOT employee_access_private.allows(c, CASE WHEN p_action = 'read' THEN 'suppliers.read' ELSE 'suppliers.update' END, false) THEN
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
END $$;

REVOKE ALL ON FUNCTION public.aldeem_supplier_portal(text, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.aldeem_supplier_portal_admin(text, uuid, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.aldeem_supplier_portal(text, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.aldeem_supplier_portal_admin(text, uuid, uuid, text) TO authenticated;

COMMIT;
