-- Khayal Aldeem suppliers, purchases for staff and the discounts engine.
-- 1) Aldeem purchase screens open to employees by their action keys (purchases.read and the rest stay enforced by the original
--    erp_purchases_write guards); the owner path is unchanged.
-- 2) Supplier directory reads: lean list with balance, profile, account statement, documents, products, discounts.
-- 3) Supplier products: a supplier's items with their own code and last price.
-- 4) Discounts: supplier and branch-supplier discounts on purchases, branch and branch-staff discounts on Aldeem cashier sales,
--    each scoped to all items, a flavor, a weight or chosen items, working only after approval by someone other than its creator
--    (the owner's own discounts are approved at once). A cashier sale recomputes the discount on the server, refuses a stale one,
--    and records which discount gave how much.
BEGIN;

-- 1) Purchases for staff by their keys
DO $lookup$
DECLARE d text := pg_get_functiondef('public.aldeem_purchases_lookup(uuid,text,text,text,integer,uuid,uuid[])'::regprocedure);
  a text := $x$IF auth.uid() IS NULL OR brand_finance_private.role_for(c) IS DISTINCT FROM 'owner'$x$;
BEGIN
  IF (length(d) - length(replace(d, a, ''))) / length(a) <> 1 THEN RAISE EXCEPTION 'aldeem_purchases_lookup changed, review the anchor'; END IF;
  EXECUTE replace(d, a, $x$IF auth.uid() IS NULL OR NOT employee_access_private.allows(c, 'purchases.read', false)$x$);
END $lookup$;

CREATE SCHEMA IF NOT EXISTS aldeem_purchase_private;
REVOKE ALL ON SCHEMA aldeem_purchase_private FROM PUBLIC, anon, authenticated, service_role;
CREATE SCHEMA IF NOT EXISTS aldeem_pricing_private;
REVOKE ALL ON SCHEMA aldeem_pricing_private FROM PUBLIC, anon, authenticated, service_role;

-- 3) Supplier products
CREATE TABLE aldeem_purchase_private.supplier_items (
  cafe_id uuid NOT NULL, supplier_id uuid NOT NULL, item_id uuid NOT NULL,
  supplier_sku text NOT NULL DEFAULT '' CHECK (length(supplier_sku) <= 80),
  last_price numeric(16,4) CHECK (last_price IS NULL OR last_price BETWEEN 0 AND 100000000),
  is_default boolean NOT NULL DEFAULT false, note text NOT NULL DEFAULT '' CHECK (length(note) <= 300),
  updated_by uuid, updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (cafe_id, supplier_id, item_id),
  FOREIGN KEY (cafe_id, supplier_id) REFERENCES public.bf_parties(cafe_id, id),
  FOREIGN KEY (cafe_id, item_id) REFERENCES public.bf_items(cafe_id, id)
);
CREATE UNIQUE INDEX supplier_items_one_default ON aldeem_purchase_private.supplier_items (cafe_id, item_id) WHERE is_default;

-- 4) Discounts
CREATE TABLE aldeem_pricing_private.discounts (
  cafe_id uuid NOT NULL, id uuid NOT NULL DEFAULT gen_random_uuid(), number bigint GENERATED ALWAYS AS IDENTITY,
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 120),
  kind text NOT NULL CHECK (kind IN ('supplier', 'branch', 'branch_staff', 'branch_supplier')),
  supplier_id uuid, branch_id uuid,
  scope text NOT NULL DEFAULT 'all' CHECK (scope IN ('all', 'flavor', 'weight', 'items')),
  scope_value text NOT NULL DEFAULT '' CHECK (length(scope_value) <= 120), item_ids uuid[] NOT NULL DEFAULT '{}' CHECK (cardinality(item_ids) <= 500),
  mode text NOT NULL CHECK (mode IN ('percent', 'amount')), value numeric(16,2) NOT NULL CHECK (value > 0 AND value <= 100000000),
  starts_on date, ends_on date, active boolean NOT NULL DEFAULT true, note text NOT NULL DEFAULT '' CHECK (length(note) <= 500),
  created_by uuid NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), approved_by uuid, approved_at timestamptz,
  revision int NOT NULL DEFAULT 1,
  PRIMARY KEY (cafe_id, id),
  CHECK (mode <> 'percent' OR value <= 100),
  CHECK (starts_on IS NULL OR ends_on IS NULL OR starts_on <= ends_on),
  CHECK ((kind = 'supplier' AND supplier_id IS NOT NULL AND branch_id IS NULL) OR (kind IN ('branch', 'branch_staff') AND branch_id IS NOT NULL AND supplier_id IS NULL)
    OR (kind = 'branch_supplier' AND branch_id IS NOT NULL)),
  CHECK ((scope IN ('flavor', 'weight')) = (scope_value <> '') AND (scope = 'items') = (cardinality(item_ids) > 0)),
  FOREIGN KEY (cafe_id, supplier_id) REFERENCES public.bf_parties(cafe_id, id),
  FOREIGN KEY (branch_id, cafe_id) REFERENCES public.branches(id, cafe_id)
);
CREATE TABLE aldeem_pricing_private.applications (
  cafe_id uuid NOT NULL, document_id uuid NOT NULL, discount_id uuid NOT NULL, amount numeric(16,2) NOT NULL, detail jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (cafe_id, document_id, discount_id),
  FOREIGN KEY (cafe_id, document_id) REFERENCES public.bf_documents(cafe_id, id),
  FOREIGN KEY (cafe_id, discount_id) REFERENCES aldeem_pricing_private.discounts(cafe_id, id)
);

CREATE FUNCTION aldeem_pricing_private.cafe() RETURNS uuid LANGUAGE sql STABLE SET search_path TO ''
AS $$ SELECT id FROM public.cafes WHERE slug = 'khayal-aldeem' AND deleted_at IS NULL $$;
CREATE FUNCTION aldeem_pricing_private.owner(c uuid) RETURNS boolean LANGUAGE sql STABLE SET search_path TO ''
AS $$ SELECT EXISTS (SELECT 1 FROM public.cafes WHERE id = c AND owner_user_id = auth.uid()) $$;

-- Whether an item falls in a discount's scope; flavor and weight come from the item card (erp_inventory_items.payload)
CREATE FUNCTION aldeem_pricing_private.in_scope(c uuid, d aldeem_pricing_private.discounts, p_item uuid) RETURNS boolean LANGUAGE sql STABLE SET search_path TO ''
AS $$
  SELECT CASE d.scope
    WHEN 'all' THEN true
    WHEN 'items' THEN p_item = ANY (d.item_ids)
    ELSE EXISTS (SELECT 1 FROM public.erp_inventory_items i WHERE i.cafe_id = c AND i.item_id = p_item
      AND btrim(coalesce(i.payload->>d.scope, '')) = d.scope_value) END;
$$;
CREATE FUNCTION aldeem_pricing_private.live(d aldeem_pricing_private.discounts) RETURNS boolean LANGUAGE sql STABLE SET search_path TO ''
AS $$
  SELECT d.active AND d.approved_at IS NOT NULL
    AND (d.starts_on IS NULL OR d.starts_on <= (now() AT TIME ZONE 'Asia/Riyadh')::date)
    AND (d.ends_on IS NULL OR d.ends_on >= (now() AT TIME ZONE 'Asia/Riyadh')::date);
$$;

-- The best live branch discount for a cashier sale: one discount, never stacked, staff discounts only for that branch's staff
CREATE FUNCTION aldeem_pricing_private.sales_quote(c uuid, p_point uuid, payload jsonb) RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path TO ''
AS $$
DECLARE p aldeem_pos_private.points; line jsonb; item uuid; qty numeric; gross jsonb := '{}'::jsonb; staff boolean := false; v_phone text;
  d aldeem_pricing_private.discounts; base numeric; amount numeric; best numeric := 0; chosen aldeem_pricing_private.discounts; alloc jsonb; k text;
BEGIN
  p := aldeem_pos_private.point(c, p_point);
  IF NOT EXISTS (SELECT 1 FROM aldeem_pricing_private.discounts x WHERE x.cafe_id = c AND x.kind IN ('branch', 'branch_staff') AND x.branch_id = p.branch_id AND aldeem_pricing_private.live(x))
    THEN RETURN jsonb_build_object('discount', 0, 'signature', ''); END IF;
  IF jsonb_typeof(payload->'lines') IS DISTINCT FROM 'array' OR jsonb_array_length(payload->'lines') NOT BETWEEN 1 AND 100 THEN RAISE EXCEPTION 'راجع أصناف الفاتورة'; END IF;
  FOR line IN SELECT value FROM jsonb_array_elements(payload->'lines') LOOP
    item := (line->>'productId')::uuid; qty := (line->>'quantity')::numeric;
    IF qty IS NULL OR qty NOT BETWEEN 0.001 AND 1000 THEN RAISE EXCEPTION 'راجع كمية الصنف'; END IF;
    gross := jsonb_set(gross, ARRAY[item::text], to_jsonb(coalesce((gross->>item::text)::numeric, 0) + round(qty * (aldeem_pos_private.stock_product(c, p.id, item)->>'price')::numeric, 2)));
  END LOOP;
  SELECT public.normalize_customer_phone(bp.phone) INTO v_phone FROM public.bf_parties bp WHERE bp.cafe_id = c AND bp.id = nullif(payload->>'partyId', '')::uuid AND bp.kind = 'customer';
  IF v_phone IS NOT NULL THEN
    staff := EXISTS (SELECT 1 FROM public.erp_hr_employees e WHERE e.cafe_id = c AND e.active AND e.branch_id = p.branch_id
      AND public.normalize_customer_phone(coalesce(e.payload->>'mobile', '')) = v_phone);
  END IF;
  FOR d IN SELECT * FROM aldeem_pricing_private.discounts x WHERE x.cafe_id = c AND x.branch_id = p.branch_id AND x.kind IN ('branch', 'branch_staff')
      AND aldeem_pricing_private.live(x) AND (x.kind = 'branch' OR staff) ORDER BY x.number LOOP
    SELECT coalesce(sum(v::numeric), 0) INTO base FROM jsonb_each_text(gross) g(k, v) WHERE aldeem_pricing_private.in_scope(c, d, g.k::uuid);
    amount := round(least(base, CASE WHEN d.mode = 'percent' THEN base * d.value / 100 ELSE d.value END), 2);
    IF amount > best THEN best := amount; chosen := d; END IF;
  END LOOP;
  IF best = 0 THEN RETURN jsonb_build_object('discount', 0, 'signature', ''); END IF;
  -- Spread the discount over the lines it covers so a later return can be read line by line
  SELECT coalesce(sum(v::numeric), 0) INTO base FROM jsonb_each_text(gross) g(k, v) WHERE aldeem_pricing_private.in_scope(c, chosen, g.k::uuid);
  alloc := '{}'::jsonb;
  FOR k IN SELECT g.k FROM jsonb_each_text(gross) g(k, v) WHERE aldeem_pricing_private.in_scope(c, chosen, g.k::uuid) LOOP
    alloc := alloc || jsonb_build_object(k, round(best * (gross->>k)::numeric / nullif(base, 0), 2));
  END LOOP;
  RETURN jsonb_build_object('discount', best, 'discountId', chosen.id, 'name', chosen.name, 'kind', chosen.kind, 'allocation', alloc,
    'label', chosen.name || CASE WHEN chosen.kind = 'branch_staff' THEN ' · خصم موظفي الفرع' ELSE '' END,
    'signature', md5(concat_ws('|', p.id, chosen.id, chosen.revision, best, gross::text, coalesce(v_phone, ''))));
END $$;

CREATE FUNCTION public.aldeem_pos_discount_quote(p_cafe uuid, p_point uuid, p_payload jsonb) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO ''
AS $$
BEGIN
  IF jsonb_typeof(p_payload) IS DISTINCT FROM 'object' OR octet_length(p_payload::text) > 100000 THEN RAISE EXCEPTION 'طلب غير صالح'; END IF;
  RETURN aldeem_pricing_private.sales_quote(p_cafe, p_point, p_payload) - 'allocation';
END $$;

-- The cashier sale recomputes the discount, refuses one that changed since it was shown, and records it
DO $sale$
DECLARE d text := pg_get_functiondef('public.aldeem_pos_execute(uuid,text,jsonb,uuid)'::regprocedure); a text; i int;
  anchors text[] := ARRAY[
    $x$DECLARE c uuid:=p_cafe;$x$,
    $x$IF pts>0 AND public.normalize_customer_phone(customer.phone) IS NULL THEN RAISE EXCEPTION 'اختر عميلًا برقم جوال صحيح لاستبدال النقاط';END IF;$x$,
    $x$UPDATE aldeem_pos_private.requests SET result=result,document_id=(result->>'id')::uuid WHERE cafe_id=c AND request_id=p_request;$x$];
  replacements text[] := ARRAY[
    $x$DECLARE pricing jsonb; c uuid:=p_cafe;$x$,
    $x$IF pts>0 AND public.normalize_customer_phone(customer.phone) IS NULL THEN RAISE EXCEPTION 'اختر عميلًا برقم جوال صحيح لاستبدال النقاط';END IF;
   pricing:=aldeem_pricing_private.sales_quote(c,p.id,p_payload);
   IF coalesce(p_payload->>'discountSignature','') IS DISTINCT FROM coalesce(pricing->>'signature','') THEN RAISE EXCEPTION 'تغير خصم الفاتورة راجع الإجمالي ثم أعد الدفع' USING ERRCODE='40001';END IF;
   discount:=discount+coalesce((pricing->>'discount')::numeric,0);$x$,
    $x$UPDATE aldeem_pos_private.requests SET result=result,document_id=(result->>'id')::uuid WHERE cafe_id=c AND request_id=p_request;
   IF coalesce((pricing->>'discount')::numeric,0)>0 THEN
    INSERT INTO aldeem_pricing_private.applications(cafe_id,document_id,discount_id,amount,detail)
     VALUES(c,(result->>'id')::uuid,(pricing->>'discountId')::uuid,(pricing->>'discount')::numeric,pricing-'signature');
    result:=result||jsonb_build_object('pricing',pricing-'signature'-'allocation');
   END IF;$x$];
BEGIN
  FOR i IN 1 .. array_length(anchors, 1) LOOP
    a := anchors[i];
    IF (length(d) - length(replace(d, a, ''))) / length(a) <> 1 THEN RAISE EXCEPTION 'aldeem_pos_execute anchor % changed', i; END IF;
    d := replace(d, a, replacements[i]);
  END LOOP;
  EXECUTE d;
END $sale$;

-- The best live supplier or branch-supplier discount per purchase line
CREATE FUNCTION public.aldeem_purchase_discount_quote(p_supplier uuid, p_branch uuid, p_items uuid[]) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO ''
AS $$
DECLARE c uuid := aldeem_pricing_private.cafe(); item uuid; d aldeem_pricing_private.discounts; v_out jsonb := '[]'::jsonb; best aldeem_pricing_private.discounts; best_id uuid;
BEGIN
  IF auth.uid() IS NULL OR NOT employee_access_private.allows(c, 'purchases.read', false) THEN RAISE EXCEPTION 'لا تملك صلاحية المشتريات' USING ERRCODE = '42501'; END IF;
  IF cardinality(coalesce(p_items, '{}')) > 100 THEN RAISE EXCEPTION 'طلب غير صالح'; END IF;
  FOREACH item IN ARRAY coalesce(p_items, '{}') LOOP
    best := NULL; best_id := NULL;
    FOR d IN SELECT * FROM aldeem_pricing_private.discounts x WHERE x.cafe_id = c AND aldeem_pricing_private.live(x)
        AND ((x.kind = 'supplier' AND x.supplier_id = p_supplier) OR (x.kind = 'branch_supplier' AND x.branch_id = p_branch AND (x.supplier_id IS NULL OR x.supplier_id = p_supplier)))
      ORDER BY x.number LOOP
      IF aldeem_pricing_private.in_scope(c, d, item) AND (best_id IS NULL OR (d.mode = 'percent' AND best.mode = 'percent' AND d.value > best.value) OR (d.mode = best.mode AND d.mode = 'amount' AND d.value > best.value) OR (best.mode = 'amount' AND d.mode = 'percent')) THEN best := d; best_id := d.id; END IF;
    END LOOP;
    IF best_id IS NOT NULL THEN
      v_out := v_out || jsonb_build_array(jsonb_build_object('item', item, 'discountId', best.id, 'name', best.name, 'mode', best.mode, 'value', best.value, 'kind', best.kind));
    END IF;
  END LOOP;
  RETURN v_out;
END $$;

-- 2) Supplier directory
CREATE FUNCTION aldeem_purchase_private.balance(c uuid, s uuid) RETURNS numeric LANGUAGE sql STABLE SET search_path TO ''
AS $$
  SELECT coalesce(sum(j.credit - j.debit), 0) FROM public.bf_journal j JOIN public.bf_accounts a ON a.cafe_id = j.cafe_id AND a.id = j.account_id
  WHERE j.cafe_id = c AND j.party_id = s AND a.kind = 'payable';
$$;

CREATE FUNCTION public.aldeem_suppliers_read(p_mode text, p_id uuid DEFAULT NULL, p_filter jsonb DEFAULT '{}'::jsonb) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO ''
AS $$
DECLARE c uuid := aldeem_pricing_private.cafe(); q text := btrim(coalesce(p_filter->>'query', '')); v_off int := greatest(0, least(coalesce((p_filter->>'offset')::int, 0), 100000));
  v_s public.bf_parties; prof jsonb;
BEGIN
  IF auth.uid() IS NULL OR NOT employee_access_private.allows(c, 'suppliers.read', false) THEN RAISE EXCEPTION 'لا تملك صلاحية الموردين' USING ERRCODE = '42501'; END IF;
  IF length(q) > 100 THEN RAISE EXCEPTION 'البحث طويل جدًا'; END IF;
  IF p_mode = 'list' THEN
    RETURN jsonb_build_object(
      'rows', coalesce((SELECT jsonb_agg(r ORDER BY r->>'name') FROM (
        SELECT jsonb_build_object('id', s.id, 'name', s.name, 'phone', s.phone, 'taxNumber', s.tax_number, 'active', s.active,
          'balance', aldeem_purchase_private.balance(c, s.id),
          'lastPurchase', (SELECT max(d.created_at) FROM public.bf_documents d WHERE d.cafe_id = c AND d.party_id = s.id AND d.kind = 'purchase')) r
        FROM public.bf_parties s WHERE s.cafe_id = c AND s.kind = 'supplier'
          AND (q = '' OR position(lower(q) IN lower(s.name)) > 0 OR position(q IN coalesce(s.phone, '')) > 0 OR position(q IN coalesce(s.tax_number, '')) > 0)
        ORDER BY s.name LIMIT 60 OFFSET v_off) x), '[]'::jsonb),
      'total', (SELECT count(*) FROM public.bf_parties s WHERE s.cafe_id = c AND s.kind = 'supplier'),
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
      'balance', aldeem_purchase_private.balance(c, v_s.id),
      'purchases', (SELECT jsonb_build_object('count', count(*), 'total', coalesce(sum(total), 0), 'last', max(created_at)) FROM public.bf_documents WHERE cafe_id = c AND party_id = v_s.id AND kind = 'purchase'),
      'returns', (SELECT jsonb_build_object('count', count(*), 'total', coalesce(sum(total), 0)) FROM public.bf_documents d WHERE d.cafe_id = c AND d.party_id = v_s.id AND d.kind = 'refund'
        AND EXISTS (SELECT 1 FROM public.bf_documents o WHERE o.cafe_id = c AND o.id = d.reference_id AND o.kind = 'purchase')));
  ELSIF p_mode = 'statement' THEN
    RETURN coalesce((SELECT jsonb_agg(x ORDER BY x->>'at', x->>'id') FROM (
      SELECT jsonb_build_object('id', j.id, 'at', j.created_at, 'document', d.id, 'number', d.number, 'kind', d.kind, 'account', a.code || ' · ' || a.name,
        'memo', coalesce(nullif(j.memo, ''), d.note, ''), 'debit', j.debit, 'credit', j.credit,
        'balance', sum(j.credit - j.debit) OVER (ORDER BY j.created_at, j.id)) x
      FROM public.bf_journal j JOIN public.bf_accounts a ON a.cafe_id = j.cafe_id AND a.id = j.account_id
      LEFT JOIN public.bf_documents d ON d.cafe_id = j.cafe_id AND d.id = j.document_id
      WHERE j.cafe_id = c AND j.party_id = v_s.id AND a.kind = 'payable' ORDER BY j.created_at DESC, j.id DESC LIMIT 300 OFFSET v_off) y), '[]'::jsonb);
  ELSIF p_mode = 'documents' THEN
    RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', d.id, 'kind', d.kind, 'number', d.number, 'at', d.created_at, 'total', d.total, 'paid', d.paid, 'tax', d.tax) ORDER BY d.created_at DESC)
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
END $$;

CREATE FUNCTION public.aldeem_supplier_items_write(p_action text, p jsonb) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $$
DECLARE c uuid := aldeem_pricing_private.cafe(); s uuid := nullif(p->>'supplier', '')::uuid; i uuid := nullif(p->>'item', '')::uuid;
BEGIN
  IF auth.uid() IS NULL OR NOT employee_access_private.allows(c, 'suppliers.update', false) THEN RAISE EXCEPTION 'لا تملك صلاحية تعديل الموردين' USING ERRCODE = '42501'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.bf_parties WHERE cafe_id = c AND id = s AND kind = 'supplier') OR NOT EXISTS (SELECT 1 FROM public.bf_items WHERE cafe_id = c AND id = i)
    THEN RAISE EXCEPTION 'اختر المورد والصنف'; END IF;
  IF p_action = 'delete' THEN
    DELETE FROM aldeem_purchase_private.supplier_items WHERE cafe_id = c AND supplier_id = s AND item_id = i; RETURN;
  ELSIF p_action <> 'save' THEN RAISE EXCEPTION 'طلب غير صالح'; END IF;
  IF coalesce((p->>'isDefault')::boolean, false) THEN
    UPDATE aldeem_purchase_private.supplier_items SET is_default = false WHERE cafe_id = c AND item_id = i AND supplier_id <> s AND is_default;
  END IF;
  INSERT INTO aldeem_purchase_private.supplier_items (cafe_id, supplier_id, item_id, supplier_sku, last_price, is_default, note, updated_by)
    VALUES (c, s, i, left(btrim(coalesce(p->>'supplierSku', '')), 80), nullif(p->>'lastPrice', '')::numeric, coalesce((p->>'isDefault')::boolean, false), left(btrim(coalesce(p->>'note', '')), 300), auth.uid())
  ON CONFLICT (cafe_id, supplier_id, item_id) DO UPDATE SET supplier_sku = excluded.supplier_sku, last_price = excluded.last_price, is_default = excluded.is_default,
    note = excluded.note, updated_by = excluded.updated_by, updated_at = now();
END $$;

-- 4) Discounts read and write
CREATE FUNCTION public.aldeem_discounts_read(p_mode text, p_filter jsonb DEFAULT '{}'::jsonb) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO ''
AS $$
DECLARE c uuid := aldeem_pricing_private.cafe(); q text := btrim(coalesce(p_filter->>'query', ''));
BEGIN
  IF auth.uid() IS NULL OR NOT aldeem_pack_private.ticked(c, 'discounts-management', 'view') THEN RAISE EXCEPTION 'لا تملك صلاحية الخصومات' USING ERRCODE = '42501'; END IF;
  IF length(q) > 100 THEN RAISE EXCEPTION 'البحث طويل جدًا'; END IF;
  IF p_mode = 'list' THEN
    RETURN jsonb_build_object(
      'rows', coalesce((SELECT jsonb_agg(jsonb_build_object('id', d.id, 'number', d.number, 'name', d.name, 'kind', d.kind, 'supplierId', d.supplier_id, 'supplier', s.name,
          'branchId', d.branch_id, 'branch', b.name, 'scope', d.scope, 'scopeValue', d.scope_value, 'itemIds', to_jsonb(d.item_ids),
          'itemNames', (SELECT coalesce(jsonb_agg(i.name ORDER BY i.name), '[]'::jsonb) FROM public.bf_items i WHERE i.cafe_id = c AND i.id = ANY (d.item_ids)),
          'mode', d.mode, 'value', d.value, 'startsOn', d.starts_on, 'endsOn', d.ends_on, 'active', d.active, 'note', d.note, 'revision', d.revision,
          'createdBy', aldeem_pack_private.person(c, d.created_by), 'mine', d.created_by = auth.uid(), 'approved', d.approved_at IS NOT NULL,
          'approvedBy', aldeem_pack_private.person(c, d.approved_by), 'approvedAt', d.approved_at, 'live', aldeem_pricing_private.live(d),
          'used', (SELECT jsonb_build_object('count', count(*), 'amount', coalesce(sum(amount), 0)) FROM aldeem_pricing_private.applications a WHERE a.cafe_id = c AND a.discount_id = d.id))
        ORDER BY d.number DESC)
        FROM aldeem_pricing_private.discounts d LEFT JOIN public.bf_parties s ON s.cafe_id = d.cafe_id AND s.id = d.supplier_id
        LEFT JOIN public.branches b ON b.id = d.branch_id AND b.cafe_id = d.cafe_id WHERE d.cafe_id = c), '[]'::jsonb),
      'can', jsonb_build_object('create', aldeem_pack_private.ticked(c, 'discounts-management', 'create'), 'update', aldeem_pack_private.ticked(c, 'discounts-management', 'update'),
        'delete', aldeem_pack_private.ticked(c, 'discounts-management', 'delete'), 'approve', aldeem_pack_private.ticked(c, 'discounts-management', 'approve'),
        'owner', aldeem_pricing_private.owner(c)));
  ELSIF p_mode = 'options' THEN
    RETURN jsonb_build_object(
      'suppliers', coalesce((SELECT jsonb_agg(jsonb_build_object('id', id, 'name', name) ORDER BY name) FROM public.bf_parties WHERE cafe_id = c AND kind = 'supplier' AND active), '[]'::jsonb),
      'branches', coalesce((SELECT jsonb_agg(jsonb_build_object('id', id, 'name', name) ORDER BY name) FROM public.branches WHERE cafe_id = c AND deleted_at IS NULL AND active), '[]'::jsonb),
      'flavors', coalesce((SELECT jsonb_agg(v ORDER BY v) FROM (SELECT DISTINCT btrim(payload->>'flavor') v FROM public.erp_inventory_items WHERE cafe_id = c AND coalesce(btrim(payload->>'flavor'), '') <> '') x), '[]'::jsonb),
      'weights', coalesce((SELECT jsonb_agg(v ORDER BY v) FROM (SELECT DISTINCT btrim(payload->>'weight') v FROM public.erp_inventory_items WHERE cafe_id = c AND coalesce(btrim(payload->>'weight'), '') <> '') x), '[]'::jsonb));
  ELSIF p_mode = 'items' THEN
    RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', i.id, 'name', i.name, 'sku', i.sku, 'barcode', i.barcode) ORDER BY i.name) FROM (
      SELECT * FROM public.bf_items WHERE cafe_id = c AND active AND (q = '' OR position(lower(q) IN lower(name)) > 0 OR sku = q OR barcode = q) ORDER BY name LIMIT 30) i), '[]'::jsonb);
  END IF;
  RAISE EXCEPTION 'عرض غير صالح';
END $$;

CREATE FUNCTION public.aldeem_discount_write(p_action text, p jsonb) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $$
DECLARE c uuid := aldeem_pricing_private.cafe(); rid uuid := nullif(p->>'id', '')::uuid; old aldeem_pricing_private.discounts; owner boolean := aldeem_pricing_private.owner(c);
  v_kind text := p->>'kind'; v_scope text := coalesce(nullif(p->>'scope', ''), 'all'); ids uuid[];
BEGIN
  IF auth.uid() IS NULL OR jsonb_typeof(p) IS DISTINCT FROM 'object' OR octet_length(p::text) > 30000
    OR p_action NOT IN ('save', 'approve', 'toggle', 'delete') THEN RAISE EXCEPTION 'طلب غير صالح'; END IF;
  IF rid IS NOT NULL THEN
    SELECT * INTO old FROM aldeem_pricing_private.discounts WHERE cafe_id = c AND id = rid FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'الخصم غير موجود'; END IF;
    IF old.revision IS DISTINCT FROM (p->>'revision')::int THEN RAISE EXCEPTION 'تغير الخصم أعد فتحه' USING ERRCODE = '40001'; END IF;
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
END $$;

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA aldeem_pricing_private FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON ALL TABLES IN SCHEMA aldeem_pricing_private FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA aldeem_purchase_private FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON ALL TABLES IN SCHEMA aldeem_purchase_private FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.aldeem_pos_discount_quote(uuid, uuid, jsonb), public.aldeem_purchase_discount_quote(uuid, uuid, uuid[]), public.aldeem_suppliers_read(text, uuid, jsonb),
  public.aldeem_supplier_items_write(text, jsonb), public.aldeem_discounts_read(text, jsonb), public.aldeem_discount_write(text, jsonb) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.aldeem_pos_discount_quote(uuid, uuid, jsonb), public.aldeem_purchase_discount_quote(uuid, uuid, uuid[]), public.aldeem_suppliers_read(text, uuid, jsonb),
  public.aldeem_supplier_items_write(text, jsonb), public.aldeem_discounts_read(text, jsonb), public.aldeem_discount_write(text, jsonb) TO authenticated;
COMMIT;
