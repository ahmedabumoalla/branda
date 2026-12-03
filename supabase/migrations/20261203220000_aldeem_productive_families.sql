-- Khayal Aldeem productive families (الأسر المنتجة), outside every Branda plan.
-- A family is a supplier party (bf_parties) with its family record (erp_families) and its own products (erp_family_items).
-- Receiving a family's goods moves stock into an Aldeem warehouse through the Aldeem posting path
-- (aldeem_pack_private.apply_post): Dr stock value 010203002 / Cr supplier payables 2000 with the family as party, on the
-- warehouse's cost center, so the item trail shows «وارد من أسرة منتجة». A return to the family reverses it at cost.
-- The family is paid through settlements: one person approves the amount, another pays it from a cash or bank account
-- (Dr payables with the family / Cr the treasury). Every action is gated by the page ticks of «الأسر المنتجة» and, for stock,
-- by the right on that warehouse. Families sign in with a WhatsApp code to their own page and see only their own records.
BEGIN;

DO $guard$
BEGIN
  IF md5(pg_get_functiondef('phone_otp_delivery_private.claim_admission(text,text)'::regprocedure)) <> 'a8eb7f6505b1ba7c5c53742fdf04f72e' THEN
    RAISE EXCEPTION 'claim_admission changed: review before extending it';
  END IF;
END $guard$;

CREATE SCHEMA aldeem_family_private;
REVOKE ALL ON SCHEMA aldeem_family_private FROM PUBLIC, anon, authenticated, service_role;

CREATE TABLE aldeem_family_private.receipts (
  cafe_id uuid NOT NULL, id uuid NOT NULL DEFAULT gen_random_uuid(), number bigint GENERATED ALWAYS AS IDENTITY,
  family_id uuid NOT NULL REFERENCES public.erp_families(id), branch_id uuid, warehouse_id uuid NOT NULL,
  mode text NOT NULL CHECK (mode IN ('cash', 'after_sale')), note text NOT NULL DEFAULT '' CHECK (length(note) <= 1000),
  total numeric(18,2) NOT NULL DEFAULT 0, created_by uuid NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (cafe_id, id), FOREIGN KEY (cafe_id, warehouse_id) REFERENCES aldeem_pack_private.sites
);
CREATE INDEX ON aldeem_family_private.receipts (cafe_id, family_id, created_at DESC);
CREATE TABLE aldeem_family_private.receipt_lines (
  cafe_id uuid NOT NULL, receipt_id uuid NOT NULL, item_id uuid NOT NULL,
  quantity numeric(16,3) NOT NULL CHECK (quantity > 0 AND quantity <= 1000000), unit_cost numeric(18,4) NOT NULL CHECK (unit_cost >= 0),
  value numeric(18,2) NOT NULL DEFAULT 0, doc_id uuid,
  PRIMARY KEY (cafe_id, receipt_id, item_id), FOREIGN KEY (cafe_id, receipt_id) REFERENCES aldeem_family_private.receipts,
  FOREIGN KEY (cafe_id, item_id) REFERENCES public.bf_items(cafe_id, id)
);
CREATE TABLE aldeem_family_private.returns (
  cafe_id uuid NOT NULL, id uuid NOT NULL DEFAULT gen_random_uuid(), number bigint GENERATED ALWAYS AS IDENTITY,
  family_id uuid NOT NULL REFERENCES public.erp_families(id), warehouse_id uuid NOT NULL,
  reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 2 AND 500), total numeric(18,2) NOT NULL DEFAULT 0,
  created_by uuid NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (cafe_id, id), FOREIGN KEY (cafe_id, warehouse_id) REFERENCES aldeem_pack_private.sites
);
CREATE TABLE aldeem_family_private.return_lines (
  cafe_id uuid NOT NULL, return_id uuid NOT NULL, item_id uuid NOT NULL,
  quantity numeric(16,3) NOT NULL CHECK (quantity > 0 AND quantity <= 1000000), value numeric(18,2) NOT NULL DEFAULT 0, doc_id uuid,
  PRIMARY KEY (cafe_id, return_id, item_id), FOREIGN KEY (cafe_id, return_id) REFERENCES aldeem_family_private.returns,
  FOREIGN KEY (cafe_id, item_id) REFERENCES public.bf_items(cafe_id, id)
);
CREATE TABLE aldeem_family_private.settlements (
  cafe_id uuid NOT NULL, id uuid NOT NULL DEFAULT gen_random_uuid(), number bigint GENERATED ALWAYS AS IDENTITY,
  family_id uuid NOT NULL REFERENCES public.erp_families(id), receipt_id uuid,
  amount numeric(18,2) NOT NULL CHECK (amount > 0), note text NOT NULL DEFAULT '' CHECK (length(note) <= 1000),
  status text NOT NULL CHECK (status IN ('approved', 'paid', 'cancelled')),
  approved_by uuid NOT NULL, approved_at timestamptz NOT NULL DEFAULT now(), paid_by uuid, paid_at timestamptz, account_id uuid, finance_id uuid,
  closed_by uuid, closed_at timestamptz, revision int NOT NULL DEFAULT 1,
  PRIMARY KEY (cafe_id, id)
);
CREATE INDEX ON aldeem_family_private.settlements (cafe_id, family_id, approved_at DESC);
CREATE TABLE aldeem_family_private.requests (
  cafe_id uuid NOT NULL, request_id uuid NOT NULL, actor uuid NOT NULL, command jsonb NOT NULL, result uuid NOT NULL, PRIMARY KEY (cafe_id, request_id)
);

-- The trail names family movements
CREATE OR REPLACE FUNCTION aldeem_trail_private.op_label(op text, purpose text) RETURNS text LANGUAGE sql IMMUTABLE SET search_path TO ''
AS $$ SELECT CASE op WHEN 'opening' THEN 'رصيد افتتاحي' WHEN 'receipt' THEN CASE WHEN purpose = 'family' THEN 'وارد من أسرة منتجة' ELSE 'وارد' END
  WHEN 'issue' THEN CASE WHEN purpose = 'disposal' THEN 'هالك' WHEN purpose = 'family_return' THEN 'مرتجع لأسرة منتجة' ELSE 'صادر' END
  WHEN 'count' THEN 'جرد' WHEN 'transfer_out' THEN 'تحويل صادر' WHEN 'transfer_in' THEN 'تحويل وارد' ELSE NULL END $$;

-- Warehouse rights also open while a family receiving or return page is ticked (a cashier receiving a family's goods)
CREATE OR REPLACE FUNCTION aldeem_pack_private.rights(c uuid, w uuid) RETURNS text[] LANGUAGE plpgsql SET search_path TO ''
AS $fn$
BEGIN
  IF auth.uid() IS NULL OR NOT EXISTS (SELECT FROM public.cafes WHERE id = c AND slug = 'khayal-aldeem' AND deleted_at IS NULL)
    THEN RAISE EXCEPTION 'هذه المساحة خاصة بحساب الديم' USING ERRCODE = '42501'; END IF;
  IF brand_finance_private.role_for(c) = 'owner' THEN RETURN ARRAY['owner','view','receipt','issue','count','approve','report','items','transfer','request']; END IF;
  IF NOT EXISTS (SELECT FROM public.erp_hr_employees e CROSS JOIN LATERAL aldeem_people_private.employee_actions(e.id) t
      WHERE e.cafe_id = c AND e.user_id = auth.uid() AND e.active AND t.action = 'view'
        AND t.section IN ('inventory-warehouses', 'finance-warehouse-report', 'inventory-transfers', 'workshop-product-order', 'workshop-branch-requests', 'workshop-deliveries',
          'producer-receiving', 'producer-returns')) THEN RETURN '{}'; END IF;
  RETURN coalesce((SELECT a.rights FROM aldeem_pack_private.access a JOIN public.erp_hr_employees e ON (e.cafe_id, e.id) = (a.cafe_id, a.employee_id)
    WHERE a.cafe_id = c AND a.warehouse_id = w AND e.active AND e.user_id = auth.uid()), '{}');
END $fn$;
REVOKE ALL ON FUNCTION aldeem_pack_private.rights(uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION aldeem_family_private.ticked(c uuid, p_section text, p_action text) RETURNS boolean LANGUAGE sql STABLE SET search_path TO ''
AS $$ SELECT aldeem_pack_private.ticked(c, p_section, p_action); $$;
CREATE FUNCTION aldeem_family_private.viewer(c uuid) RETURNS boolean LANGUAGE sql STABLE SET search_path TO ''
AS $$ SELECT aldeem_pack_private.ticked(c, 'producer-receiving', 'view') OR aldeem_pack_private.ticked(c, 'producer-sales', 'view')
  OR aldeem_pack_private.ticked(c, 'producer-returns', 'view') OR aldeem_pack_private.ticked(c, 'producer-settlements', 'view')
  OR aldeem_pack_private.ticked(c, 'producer-accounts', 'view'); $$;
CREATE FUNCTION aldeem_family_private.payable(c uuid) RETURNS uuid LANGUAGE sql STABLE SET search_path TO ''
AS $$ SELECT id FROM public.bf_accounts WHERE cafe_id = c AND code = '2000' AND kind = 'payable' AND active AND NOT is_group AND deleted_at IS NULL; $$;
-- What Aldeem owes the family: credits minus debits on supplier payables with the family as party
CREATE FUNCTION aldeem_family_private.owed(c uuid, f uuid) RETURNS numeric LANGUAGE sql STABLE SET search_path TO ''
AS $$ SELECT coalesce(sum(j.credit - j.debit), 0) FROM public.bf_journal j JOIN public.erp_families x ON x.id = f
  WHERE j.cafe_id = c AND j.account_id = aldeem_family_private.payable(c) AND j.party_id = x.supplier_id; $$;
CREATE FUNCTION aldeem_family_private.sold(c uuid, i uuid) RETURNS numeric LANGUAGE sql STABLE SET search_path TO ''
AS $$ SELECT coalesce(sum(CASE d.kind WHEN 'sale' THEN l.quantity WHEN 'refund' THEN -l.quantity ELSE 0 END), 0)
  FROM public.bf_document_lines l JOIN public.bf_documents d ON (d.cafe_id, d.id) = (l.cafe_id, l.document_id)
  WHERE l.cafe_id = c AND coalesce(l.item_id, l.inventory_item_id) = i AND d.kind IN ('sale', 'refund'); $$;

-- One family movement through the Aldeem posting path, with the family as party on the payables line
CREATE FUNCTION aldeem_family_private.post(c uuid, w uuid, i uuid, op text, qty numeric, unit_cost numeric, party uuid, note text, ref jsonb)
RETURNS uuid LANGUAGE plpgsql SET search_path TO ''
AS $$
DECLARE d uuid := gen_random_uuid(); site aldeem_pack_private.sites; pay uuid := aldeem_family_private.payable(c);
BEGIN
  IF pay IS NULL THEN RAISE EXCEPTION 'حساب ذمم الموردين 2000 غير متاح'; END IF;
  SELECT * INTO STRICT site FROM aldeem_pack_private.sites WHERE cafe_id = c AND warehouse_id = w;
  IF site.center_id IS NULL THEN RAISE EXCEPTION 'حدد مركز التكلفة لمستودع % من إعداداته', (SELECT name FROM public.bf_warehouses WHERE cafe_id = c AND id = w); END IF;
  INSERT INTO aldeem_pack_private.products (cafe_id, warehouse_id, item_id, minimum, supplier_id) VALUES (c, w, i, 0, party) ON CONFLICT DO NOTHING;
  INSERT INTO public.erp_inventory_documents (id, cafe_id, code, kind, status, warehouse_id, party_id, effective_on, payload, created_by)
    VALUES (d, c, 'FM-' || d::text, CASE WHEN op = 'issue' THEN 'issue' ELSE 'receipt' END, 'draft', w, party, (now() AT TIME ZONE 'Asia/Riyadh')::date,
      jsonb_build_object('note', note, 'accountId', pay, 'packaging', op, 'costCenterId', site.center_id, 'purpose', CASE WHEN op = 'issue' THEN 'family_return' ELSE 'family' END) || ref, auth.uid());
  INSERT INTO public.erp_inventory_lines (cafe_id, document_id, item_id, quantity, unit_name, unit_cost, position)
    SELECT c, d, i, qty, unit, coalesce(unit_cost, 0), 1 FROM public.bf_items WHERE cafe_id = c AND id = i;
  IF NOT FOUND THEN RAISE EXCEPTION 'الصنف غير متاح'; END IF;
  INSERT INTO aldeem_pack_private.postings (cafe_id, doc_id, warehouse_id, item_id, operation, center_id, offset_id) VALUES (c, d, w, i, op, site.center_id, pay);
  PERFORM aldeem_pack_private.apply_post(c, d);
  RETURN d;
END $$;

CREATE FUNCTION public.aldeem_family_write(p_cafe uuid, p_request uuid, p_action text, p jsonb) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $$
#variable_conflict use_variable
DECLARE
  c uuid := p_cafe; owner boolean; done aldeem_family_private.requests; f public.erp_families; r aldeem_family_private.receipts; t aldeem_family_private.returns;
  st aldeem_family_private.settlements; x jsonb; item uuid; qty numeric; cost numeric; d uuid; total numeric := 0; v numeric; result uuid;
  w uuid := nullif(p->>'warehouse', '')::uuid; key text; profile jsonb; party uuid; acct uuid; fid uuid; site aldeem_pack_private.sites;
  note text := btrim(coalesce(p->>'note', '')); available numeric;
BEGIN
  IF p_request IS NULL OR p_action NOT IN ('family', 'item', 'unlink', 'receive', 'return', 'settle', 'pay', 'cancel_settlement')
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
END $$;

-- One family as everyone authorised sees it (staff) or as the family itself sees it (portal)
CREATE FUNCTION aldeem_family_private.family_json(c uuid, f uuid, p_staff boolean) RETURNS jsonb LANGUAGE sql STABLE SET search_path TO ''
AS $$
  SELECT jsonb_build_object(
    'id', x.id, 'number', x.number, 'revision', x.revision, 'active', x.active, 'name', p.name, 'phone', p.phone,
    'profile', CASE WHEN p_staff THEN x.payload ELSE x.payload - 'nationalId' - 'iban' END,
    'owed', aldeem_family_private.owed(c, x.id),
    'approvedUnpaid', coalesce((SELECT sum(amount) FROM aldeem_family_private.settlements s WHERE s.cafe_id = c AND s.family_id = x.id AND s.status = 'approved'), 0),
    'items', coalesce((SELECT jsonb_agg(jsonb_build_object('id', i.id, 'name', i.name, 'sku', i.sku, 'barcode', i.barcode, 'unit', i.unit, 'active', i.active,
        'flavor', e.payload->>'flavor', 'cost', (e.payload->>'buyPrice')::numeric, 'price', (e.payload->>'salePrice')::numeric,
        'received', coalesce((SELECT sum(l.quantity) FROM aldeem_family_private.receipt_lines l JOIN aldeem_family_private.receipts r ON (r.cafe_id, r.id) = (l.cafe_id, l.receipt_id) WHERE l.cafe_id = c AND l.item_id = i.id AND r.family_id = x.id), 0),
        'returned', coalesce((SELECT sum(l.quantity) FROM aldeem_family_private.return_lines l JOIN aldeem_family_private.returns r ON (r.cafe_id, r.id) = (l.cafe_id, l.return_id) WHERE l.cafe_id = c AND l.item_id = i.id AND r.family_id = x.id), 0),
        'sold', aldeem_family_private.sold(c, i.id),
        'stock', coalesce((SELECT jsonb_agg(jsonb_build_object('warehouse', b.name, 'quantity', s.quantity) ORDER BY b.name) FROM public.bf_stock s JOIN public.bf_warehouses b ON (b.cafe_id, b.id) = (s.cafe_id, s.warehouse_id) WHERE s.cafe_id = c AND s.item_id = i.id AND s.quantity <> 0), '[]'::jsonb))
      ORDER BY i.name) FROM public.erp_family_items fi JOIN public.bf_items i ON (i.cafe_id, i.id) = (fi.cafe_id, fi.item_id) LEFT JOIN public.erp_inventory_items e ON (e.cafe_id, e.item_id) = (i.cafe_id, i.id)
      WHERE fi.cafe_id = c AND fi.family_id = x.id), '[]'::jsonb),
    'receipts', coalesce((SELECT jsonb_agg(jsonb_build_object('id', r.id, 'number', r.number, 'at', r.created_at, 'mode', r.mode, 'total', r.total, 'note', r.note,
        'warehouse', b.name, 'branch', br.name, 'by', aldeem_pack_private.person(c, r.created_by),
        'lines', (SELECT jsonb_agg(jsonb_build_object('item', l.item_id, 'name', i.name, 'unit', i.unit, 'quantity', l.quantity, 'cost', l.unit_cost, 'value', l.value, 'doc', l.doc_id) ORDER BY i.name)
          FROM aldeem_family_private.receipt_lines l JOIN public.bf_items i ON (i.cafe_id, i.id) = (l.cafe_id, l.item_id) WHERE l.cafe_id = c AND l.receipt_id = r.id)) ORDER BY r.created_at DESC)
      FROM aldeem_family_private.receipts r JOIN public.bf_warehouses b ON (b.cafe_id, b.id) = (r.cafe_id, r.warehouse_id) LEFT JOIN public.branches br ON br.id = r.branch_id
      WHERE r.cafe_id = c AND r.family_id = x.id), '[]'::jsonb),
    'returns', coalesce((SELECT jsonb_agg(jsonb_build_object('id', r.id, 'number', r.number, 'at', r.created_at, 'total', r.total, 'reason', r.reason, 'warehouse', b.name, 'by', aldeem_pack_private.person(c, r.created_by),
        'lines', (SELECT jsonb_agg(jsonb_build_object('item', l.item_id, 'name', i.name, 'unit', i.unit, 'quantity', l.quantity, 'value', l.value, 'doc', l.doc_id) ORDER BY i.name)
          FROM aldeem_family_private.return_lines l JOIN public.bf_items i ON (i.cafe_id, i.id) = (l.cafe_id, l.item_id) WHERE l.cafe_id = c AND l.return_id = r.id)) ORDER BY r.created_at DESC)
      FROM aldeem_family_private.returns r JOIN public.bf_warehouses b ON (b.cafe_id, b.id) = (r.cafe_id, r.warehouse_id) WHERE r.cafe_id = c AND r.family_id = x.id), '[]'::jsonb),
    'settlements', coalesce((SELECT jsonb_agg(jsonb_build_object('id', s.id, 'number', s.number, 'amount', s.amount, 'status', s.status, 'note', s.note, 'revision', s.revision,
        'approvedAt', s.approved_at, 'approvedBy', aldeem_pack_private.person(c, s.approved_by), 'paidAt', s.paid_at, 'paidBy', aldeem_pack_private.person(c, s.paid_by),
        'account', (SELECT name FROM public.bf_accounts WHERE cafe_id = c AND id = s.account_id), 'financeId', s.finance_id,
        'receipt', (SELECT number FROM aldeem_family_private.receipts WHERE cafe_id = c AND id = s.receipt_id)) ORDER BY s.approved_at DESC)
      FROM aldeem_family_private.settlements s WHERE s.cafe_id = c AND s.family_id = x.id), '[]'::jsonb),
    'statement', coalesce((SELECT jsonb_agg(row ORDER BY at, jid) FROM (
        SELECT j.created_at at, j.id jid, jsonb_build_object('at', j.created_at, 'document', d.id, 'number', d.number, 'kind', d.kind, 'note', coalesce(nullif(j.memo, ''), d.note),
          'debit', j.debit, 'credit', j.credit,
          'balance', sum(j.credit - j.debit) OVER (ORDER BY j.created_at, j.id)) row
        FROM public.bf_journal j JOIN public.bf_documents d ON (d.cafe_id, d.id) = (j.cafe_id, j.document_id)
        WHERE j.cafe_id = c AND j.account_id = aldeem_family_private.payable(c) AND j.party_id = x.supplier_id) q), '[]'::jsonb))
  FROM public.erp_families x JOIN public.bf_parties p ON (p.cafe_id, p.id) = (x.cafe_id, x.supplier_id)
  WHERE x.cafe_id = c AND x.id = f;
$$;

-- Sales of a family's products by branch for a period (sales minus refunds, at selling value before VAT)
CREATE FUNCTION aldeem_family_private.sales(c uuid, f uuid, p_from date, p_to date) RETURNS jsonb LANGUAGE sql STABLE SET search_path TO ''
AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('branch', coalesce(branch, 'غير محدد'), 'item', item, 'quantity', qty, 'value', val) ORDER BY branch, item), '[]'::jsonb) FROM (
    SELECT coalesce(br.name, br2.name) branch, i.name item,
      sum(CASE d.kind WHEN 'sale' THEN l.quantity ELSE -l.quantity END) qty, sum(CASE d.kind WHEN 'sale' THEN l.net ELSE -l.net END) val
    FROM public.bf_document_lines l JOIN public.bf_documents d ON (d.cafe_id, d.id) = (l.cafe_id, l.document_id)
    JOIN public.erp_family_items fi ON fi.cafe_id = l.cafe_id AND fi.item_id = coalesce(l.item_id, l.inventory_item_id) AND fi.family_id = f
    JOIN public.bf_items i ON (i.cafe_id, i.id) = (fi.cafe_id, fi.item_id)
    LEFT JOIN aldeem_pack_private.sites s ON (s.cafe_id, s.warehouse_id) = (d.cafe_id, d.warehouse_id) LEFT JOIN public.branches br ON br.id = s.branch_id
    LEFT JOIN public.erp_branch_documents bd ON bd.cafe_id = d.cafe_id AND bd.document_id = d.id LEFT JOIN public.branches br2 ON br2.id = bd.branch_id
    WHERE l.cafe_id = c AND d.kind IN ('sale', 'refund') AND (d.created_at AT TIME ZONE 'Asia/Riyadh')::date BETWEEN p_from AND p_to
    GROUP BY 1, 2) q;
$$;

CREATE FUNCTION public.aldeem_family_read(p_cafe uuid, p_mode text, p_id uuid DEFAULT NULL, p_filter jsonb DEFAULT '{}'::jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO ''
AS $$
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
        'create', aldeem_family_private.ticked(c, 'producer-accounts', 'create'), 'update', aldeem_family_private.ticked(c, 'producer-accounts', 'update'), 'owner', owner));
  ELSIF p_mode = 'receipts' THEN
    RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', r.id, 'number', r.number, 'at', r.created_at, 'family', p.name, 'familyId', x.id, 'warehouse', b.name, 'branch', br.name,
        'mode', r.mode, 'total', r.total, 'by', aldeem_pack_private.person(c, r.created_by),
        'lines', (SELECT count(*) FROM aldeem_family_private.receipt_lines l WHERE l.cafe_id = c AND l.receipt_id = r.id)) ORDER BY r.created_at DESC)
      FROM (SELECT * FROM aldeem_family_private.receipts WHERE cafe_id = c ORDER BY created_at DESC LIMIT 300) r
      JOIN public.erp_families x ON x.id = r.family_id JOIN public.bf_parties p ON (p.cafe_id, p.id) = (x.cafe_id, x.supplier_id)
      JOIN public.bf_warehouses b ON (b.cafe_id, b.id) = (r.cafe_id, r.warehouse_id) LEFT JOIN public.branches br ON br.id = r.branch_id), '[]'::jsonb);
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
END $$;

-- ── Family portal: a WhatsApp code to the family's registered phone ─────────────────────────────────────────
ALTER TABLE public.customer_phone_otp_requests DROP CONSTRAINT customer_phone_otp_requests_purpose_check;
ALTER TABLE public.customer_phone_otp_requests ADD CONSTRAINT customer_phone_otp_requests_purpose_check
  CHECK (purpose = ANY (ARRAY['customer_signup'::text, 'customer_login'::text, 'finance_cashier_login'::text, 'aldeem_employee_login'::text, 'aldeem_customer_login'::text, 'aldeem_family_login'::text]));
ALTER TABLE public.customer_phone_otp_requests ADD CONSTRAINT customer_phone_otp_requests_aldeem_family_ip_check
  CHECK (purpose <> 'aldeem_family_login' OR (finance_ip_hash IS NOT NULL AND finance_ip_hash ~ '^[a-f0-9]{64}$'));

CREATE FUNCTION public.aldeem_family_phone_enabled(p_phone text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO ''
AS $$
  SELECT coalesce(brand_phone_private.valid_mobile(p_phone), false)
    AND EXISTS (SELECT 1 FROM public.cafes x WHERE x.id = aldeem_people_private.cafe() AND x.deleted_at IS NULL AND x.status IN ('active', 'published'))
    AND EXISTS (SELECT 1 FROM public.erp_families f WHERE f.cafe_id = aldeem_people_private.cafe() AND f.active
      AND f.phone_key = brand_phone_private.normalize(aldeem_people_private.cafe(), p_phone));
$$;

CREATE FUNCTION public.begin_aldeem_family_otp_request(p_phone_normalized text, p_provider_instance text, p_ip_hash text, p_global_daily_limit integer DEFAULT 20)
RETURNS TABLE(request_id uuid, result text, retry_after_seconds integer) LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $$
DECLARE c uuid := aldeem_people_private.cafe(); v_request uuid; v_latest timestamptz; v_count integer; v_seen boolean;
BEGIN
  IF p_phone_normalized IS NULL OR NOT brand_phone_private.valid_mobile(p_phone_normalized)
     OR p_provider_instance IS NULL OR length(p_provider_instance) NOT BETWEEN 1 AND 200
     OR p_ip_hash IS NULL OR p_ip_hash !~ '^[a-f0-9]{64}$' OR p_global_daily_limit IS NULL OR p_global_daily_limit < 1
     OR NOT public.aldeem_family_phone_enabled(p_phone_normalized) THEN
    RETURN QUERY SELECT NULL::uuid, 'unavailable'::text, NULL::integer; RETURN;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('aldeem-family-otp-phone:' || p_phone_normalized, 0));
  PERFORM pg_advisory_xact_lock(hashtextextended('aldeem-family-otp-ip:' || p_ip_hash, 0));
  PERFORM pg_advisory_xact_lock(hashtextextended('customer-phone-otp-global:' || p_provider_instance, 0));
  SELECT max(r.created_at) INTO v_latest FROM public.customer_phone_otp_requests r WHERE r.purpose = 'aldeem_family_login' AND r.phone_normalized = p_phone_normalized;
  IF v_latest > now() - interval '60 seconds' THEN
    RETURN QUERY SELECT NULL::uuid, 'cooldown'::text, greatest(1, ceil(extract(epoch FROM v_latest + interval '60 seconds' - now()))::integer); RETURN;
  END IF;
  SELECT count(*) INTO v_count FROM public.customer_phone_otp_requests r WHERE r.purpose = 'aldeem_family_login' AND r.phone_normalized = p_phone_normalized AND r.created_at >= now() - interval '1 hour';
  IF v_count >= 3 THEN RETURN QUERY SELECT NULL::uuid, 'hourly_limit'::text, NULL::integer; RETURN; END IF;
  SELECT count(*) INTO v_count FROM public.customer_phone_otp_requests r WHERE r.purpose = 'aldeem_family_login' AND r.finance_ip_hash = p_ip_hash AND r.created_at >= now() - interval '1 hour';
  IF v_count >= 20 THEN RETURN QUERY SELECT NULL::uuid, 'hourly_limit'::text, NULL::integer; RETURN; END IF;
  SELECT count(*) INTO v_count FROM public.customer_phone_otp_requests r WHERE r.purpose = 'aldeem_family_login' AND r.phone_normalized = p_phone_normalized AND r.created_at >= now() - interval '24 hours';
  IF v_count >= 6 THEN RETURN QUERY SELECT NULL::uuid, 'daily_limit'::text, NULL::integer; RETURN; END IF;
  SELECT EXISTS (SELECT 1 FROM public.customer_phone_otp_requests r WHERE r.provider_instance = p_provider_instance AND r.phone_normalized = p_phone_normalized
    AND r.status IN ('pending', 'accepted') AND r.created_at >= date_trunc('day', now())) INTO v_seen;
  SELECT count(DISTINCT r.phone_normalized) INTO v_count FROM public.customer_phone_otp_requests r
  WHERE r.provider_instance = p_provider_instance AND r.status IN ('pending', 'accepted') AND r.created_at >= date_trunc('day', now());
  IF NOT v_seen AND v_count >= p_global_daily_limit THEN RETURN QUERY SELECT NULL::uuid, 'global_limit'::text, NULL::integer; RETURN; END IF;
  IF EXISTS (SELECT 1 FROM public.customer_phone_otp_requests r WHERE r.phone_normalized = p_phone_normalized AND r.provider_instance = p_provider_instance
    AND r.status = 'pending' AND r.provider_dispatched_at IS NULL AND r.created_at > now() - interval '2 minutes') THEN
    RETURN QUERY SELECT NULL::uuid, 'cooldown'::text, 60; RETURN;
  END IF;
  INSERT INTO public.customer_phone_otp_requests (cafe_id, phone_normalized, purpose, provider_instance, finance_ip_hash)
  VALUES (c, p_phone_normalized, 'aldeem_family_login', p_provider_instance, p_ip_hash) RETURNING id INTO v_request;
  RETURN QUERY SELECT v_request, 'created'::text, 60;
END $$;

CREATE FUNCTION public.complete_aldeem_family_otp_request(p_request_id uuid, p_accepted boolean) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $$
BEGIN
  UPDATE public.customer_phone_otp_requests
  SET status = CASE WHEN p_accepted OR provider_dispatched_at IS NOT NULL THEN 'accepted' ELSE 'failed' END, completed_at = now()
  WHERE id = p_request_id AND purpose = 'aldeem_family_login' AND status = 'pending';
END $$;

DO $claim$
DECLARE src text := pg_get_functiondef('phone_otp_delivery_private.claim_admission(text,text)'::regprocedure);
  a text := E'AND public.aldeem_customer_phone_enabled(p_phone_normalized))';
BEGIN
  IF (length(src) - length(replace(src, a, ''))) / length(a) <> 1 THEN RAISE EXCEPTION 'claim_admission anchor not found'; END IF;
  src := replace(src, a, a || E'\n   OR\n   (r.purpose=''aldeem_family_login'' AND r.finance_ip_hash IS NOT NULL AND c.id=aldeem_people_private.cafe() AND c.status IN(''active'',''published'')\n    AND public.aldeem_family_phone_enabled(p_phone_normalized))');
  EXECUTE src;
END $claim$;

-- The signed-in family: only the verified phone of the account, marked as an Aldeem family after the code
CREATE FUNCTION aldeem_family_private.me() RETURNS uuid LANGUAGE plpgsql STABLE SET search_path TO ''
AS $$
DECLARE u auth.users%ROWTYPE; f uuid; c uuid := aldeem_people_private.cafe();
BEGIN
  SELECT * INTO u FROM auth.users WHERE id = auth.uid();
  IF NOT FOUND OR u.phone IS NULL OR u.phone_confirmed_at IS NULL OR u.deleted_at IS NOT NULL
     OR coalesce(u.raw_app_meta_data->'aldeem_family', 'false'::jsonb) <> 'true'::jsonb THEN
    RAISE EXCEPTION 'سجّل دخولك برقم جوال الأسرة أولًا' USING ERRCODE = '42501';
  END IF;
  SELECT id INTO f FROM public.erp_families WHERE cafe_id = c AND active AND phone_key = brand_phone_private.normalize(c, u.phone);
  IF f IS NULL THEN RAISE EXCEPTION 'لا توجد أسرة منتجة فعالة بهذا الرقم في الديم' USING ERRCODE = '42501'; END IF;
  RETURN f;
END $$;

CREATE FUNCTION public.aldeem_family_portal(p_from date DEFAULT NULL, p_to date DEFAULT NULL) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO ''
AS $$
DECLARE c uuid := aldeem_people_private.cafe(); f uuid := aldeem_family_private.me();
  from_d date := coalesce(p_from, (now() AT TIME ZONE 'Asia/Riyadh')::date - 30); to_d date := coalesce(p_to, (now() AT TIME ZONE 'Asia/Riyadh')::date);
BEGIN
  IF to_d - from_d > 400 OR to_d < from_d THEN RAISE EXCEPTION 'اختر فترة لا تزيد عن سنة'; END IF;
  RETURN aldeem_family_private.family_json(c, f, false)
    || jsonb_build_object('sales', aldeem_family_private.sales(c, f, from_d, to_d), 'from', from_d, 'to', to_d,
      'brand', (SELECT jsonb_build_object('name', name, 'slug', slug) FROM public.cafes WHERE id = c));
END $$;

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA aldeem_family_private FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON ALL TABLES IN SCHEMA aldeem_family_private FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION aldeem_trail_private.op_label(text, text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.aldeem_family_phone_enabled(text), public.begin_aldeem_family_otp_request(text, text, text, integer),
  public.complete_aldeem_family_otp_request(uuid, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.aldeem_family_phone_enabled(text), public.begin_aldeem_family_otp_request(text, text, text, integer),
  public.complete_aldeem_family_otp_request(uuid, boolean) TO service_role;
REVOKE ALL ON FUNCTION public.aldeem_family_write(uuid, uuid, text, jsonb), public.aldeem_family_read(uuid, text, uuid, jsonb), public.aldeem_family_portal(date, date) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.aldeem_family_write(uuid, uuid, text, jsonb), public.aldeem_family_read(uuid, text, uuid, jsonb), public.aldeem_family_portal(date, date) TO authenticated;
COMMIT;
