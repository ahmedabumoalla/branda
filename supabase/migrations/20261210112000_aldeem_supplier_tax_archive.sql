BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '30s';

-- Aldeem suppliers: one supplier per VAT number, archive and restore, and delete only a supplier with no documents.
-- The VAT check runs inside the two supplier writers of the purchases system (the purchases screen, the import and the
-- cashier), limited to the Aldeem account; a number already shared by two old records may be kept when it is not changed

CREATE OR REPLACE FUNCTION aldeem_purchase_private.assert_supplier_tax(c uuid, i uuid, tax text) RETURNS void
LANGUAGE plpgsql STABLE SET search_path TO '' AS $$
DECLARE t text := nullif(btrim(coalesce(tax, '')), ''); other public.bf_parties;
BEGIN
  IF c IS DISTINCT FROM aldeem_people_private.cafe() OR t IS NULL THEN RETURN; END IF;
  IF t = (SELECT nullif(btrim(coalesce(tax_number, '')), '') FROM public.bf_parties WHERE cafe_id = c AND id = i) THEN RETURN; END IF;
  SELECT * INTO other FROM public.bf_parties WHERE cafe_id = c AND kind = 'supplier' AND id <> i AND btrim(coalesce(tax_number, '')) = t ORDER BY active DESC, name LIMIT 1;
  IF FOUND THEN
    RAISE EXCEPTION 'الرقم الضريبي % مسجل للمورد «%»%', t, other.name, CASE WHEN coalesce(other.details->>'archived', '') = 'true' THEN ' في الأرشيف استعده بدل إضافة مورد جديد' ELSE ' افتح ملفه بدل إضافة مورد جديد' END
      USING ERRCODE = '23505';
  END IF;
END $$;

-- What stops a supplier from being deleted, in Arabic, or NULL when nothing does
CREATE OR REPLACE FUNCTION aldeem_purchase_private.supplier_blocker(c uuid, s uuid) RETURNS text
LANGUAGE sql STABLE SET search_path TO '' AS $$
  SELECT CASE
    WHEN EXISTS (SELECT 1 FROM public.erp_families f WHERE f.cafe_id = c AND f.supplier_id = s) THEN 'هذا المورد ملف أسرة منتجة ويدار من صفحة حسابات الأسر'
    WHEN EXISTS (SELECT 1 FROM public.bf_documents d WHERE d.cafe_id = c AND d.party_id = s) OR EXISTS (SELECT 1 FROM public.bf_journal j WHERE j.cafe_id = c AND j.party_id = s)
      OR EXISTS (SELECT 1 FROM public.erp_purchase_documents r WHERE r.cafe_id = c AND (r.supplier_id = s OR r.payload->'supplierIds' ? s::text))
      OR EXISTS (SELECT 1 FROM public.erp_purchase_credits x WHERE x.cafe_id = c AND x.supplier_id = s)
      OR EXISTS (SELECT 1 FROM public.erp_inventory_documents x WHERE x.cafe_id = c AND x.party_id = s)
      OR EXISTS (SELECT 1 FROM public.erp_finance_vouchers x WHERE x.cafe_id = c AND x.party_id = s)
      OR EXISTS (SELECT 1 FROM public.erp_cheques x WHERE x.cafe_id = c AND x.party_id = s)
      THEN 'المورد مرتبط بمستندات أو قيود فلا يحذف ويمكن أرشفته'
    WHEN EXISTS (SELECT 1 FROM aldeem_pricing_private.discounts x WHERE x.cafe_id = c AND x.supplier_id = s) THEN 'للمورد خصومات مسجلة احذفها من صفحة الخصومات أولا أو أرشف المورد'
    WHEN EXISTS (SELECT 1 FROM aldeem_franchise_private.records x WHERE x.cafe_id = c AND x.party_id = s) THEN 'المورد مرتبط بسجلات الفرنشايز فلا يحذف ويمكن أرشفته'
  END;
$$;

-- archive / restore need «تعديل» on «الموردون وحساباتهم», delete needs «حذف»; the database checks the same keys the ticks grant
CREATE OR REPLACE FUNCTION public.aldeem_supplier_manage(p_action text, p_id uuid, p_revision integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE c uuid := aldeem_pricing_private.cafe(); v public.bf_parties; rev integer; why text;
BEGIN
  IF auth.uid() IS NULL OR c IS NULL OR p_id IS NULL OR p_action IS NULL OR p_action NOT IN ('archive', 'restore', 'delete') THEN RAISE EXCEPTION 'طلب غير صالح'; END IF;
  IF NOT employee_access_private.allows(c, CASE WHEN p_action = 'delete' THEN 'suppliers.delete' ELSE 'suppliers.update' END, false) THEN
    RAISE EXCEPTION '%', CASE WHEN p_action = 'delete' THEN 'لا تملك صلاحية حذف الموردين' ELSE 'لا تملك صلاحية أرشفة الموردين' END USING ERRCODE = '42501';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(c::text, 60412));
  SELECT * INTO v FROM public.bf_parties WHERE cafe_id = c AND id = p_id AND kind = 'supplier' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'المورد غير موجود'; END IF;
  SELECT revision INTO rev FROM public.erp_purchase_suppliers WHERE cafe_id = c AND id = p_id FOR UPDATE;
  IF coalesce(rev, 0) IS DISTINCT FROM p_revision THEN RAISE EXCEPTION 'تغير ملف المورد أعد فتحه' USING ERRCODE = '40001'; END IF;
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
REVOKE ALL ON FUNCTION public.aldeem_supplier_manage(text, uuid, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.aldeem_supplier_manage(text, uuid, integer) TO authenticated;
REVOKE ALL ON FUNCTION aldeem_purchase_private.assert_supplier_tax(uuid, uuid, text), aldeem_purchase_private.supplier_blocker(uuid, uuid) FROM PUBLIC;

CREATE OR REPLACE FUNCTION erp_purchase_private.supplier(c uuid, p jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$DECLARE i uuid:=(p->>'id')::uuid;old public.erp_purchase_suppliers%ROWTYPE;opening numeric:=(p->>'openingBalance')::numeric;doc uuid;BEGIN
 SELECT * INTO old FROM public.erp_purchase_suppliers WHERE cafe_id=c AND id=i FOR UPDATE;PERFORM erp_purchase_private.authorize(c,CASE WHEN EXISTS(SELECT 1 FROM public.bf_parties WHERE cafe_id=c AND id=i) THEN 'update' ELSE 'create' END);
 IF coalesce(old.revision,0) IS DISTINCT FROM coalesce((p->>'revision')::integer,0) THEN RAISE EXCEPTION 'بيانات المورد تغيرت' USING ERRCODE='40001';END IF;
 IF length(btrim(p->>'name')) NOT BETWEEN 1 AND 160 OR opening IS NULL OR abs(opening)>1e9 OR opening<>round(opening,2) OR jsonb_typeof(p->'contacts') IS DISTINCT FROM 'array' OR jsonb_array_length(p->'contacts')>30 OR jsonb_array_length(p->'addresses')>30 THEN RAISE EXCEPTION 'راجع بيانات المورد';END IF;
 IF old.opening_document_id IS NOT NULL AND(old.payload->>'openingBalance')::numeric IS DISTINCT FROM opening THEN RAISE EXCEPTION 'الرصيد الافتتاحي المحفوظ يصحح بقيد مالي';END IF;
 IF EXISTS(SELECT 1 FROM public.bf_parties WHERE id=i AND(cafe_id<>c OR kind<>'supplier')) THEN RAISE EXCEPTION 'المورد غير متاح' USING ERRCODE='42501';END IF;
 PERFORM aldeem_purchase_private.assert_supplier_tax(c,i,p->>'taxNumber');
 INSERT INTO public.bf_parties(id,cafe_id,kind,name,phone,email,tax_number,active,details) VALUES(i,c,'supplier',btrim(p->>'name'),p->>'phone',p->>'email',p->>'taxNumber',(p->>'active')::boolean,p-'id'-'revision'-'openingBalance') ON CONFLICT(id) DO UPDATE SET name=excluded.name,phone=excluded.phone,email=excluded.email,tax_number=excluded.tax_number,active=excluded.active,details=bf_parties.details||excluded.details WHERE bf_parties.cafe_id=c AND bf_parties.kind='supplier';
 IF old.opening_document_id IS NULL AND opening<>0 THEN
  IF brand_finance_private.role_for(c)<>'owner' THEN RAISE EXCEPTION 'الرصيد الافتتاحي يتطلب صلاحية المالك' USING ERRCODE='42501';END IF;PERFORM erp_purchase_private.period(c,(p->>'openingDate')::date);doc:=gen_random_uuid();INSERT INTO public.bf_documents(id,cafe_id,kind,party_id,note,created_at,created_by,total) VALUES(doc,c,'opening',i,'رصيد افتتاحي للمورد',(p->>'openingDate')::date::timestamp AT TIME ZONE 'Asia/Riyadh',auth.uid(),abs(opening));
  IF opening>0 THEN PERFORM brand_finance_private.line(c,doc,brand_finance_private.account(c,'3000'),opening,0);PERFORM brand_finance_private.line(c,doc,brand_finance_private.account(c,'2000'),0,opening,i);ELSE PERFORM brand_finance_private.line(c,doc,erp_purchase_private.account(c,'1315','دفعات وأرصدة الموردين','receivable'),-opening,0,i);PERFORM brand_finance_private.line(c,doc,brand_finance_private.account(c,'3000'),0,-opening);INSERT INTO public.erp_purchase_credits(id,cafe_id,supplier_id,document_id,amount,kind) VALUES(gen_random_uuid(),c,i,doc,-opening,'opening');END IF;PERFORM erp_purchase_private.balance(c,doc);
 END IF;
 INSERT INTO public.erp_purchase_suppliers(cafe_id,id,payload,opening_document_id) VALUES(c,i,p-'revision',doc) ON CONFLICT(id) DO UPDATE SET payload=excluded.payload,opening_document_id=coalesce(erp_purchase_suppliers.opening_document_id,excluded.opening_document_id),revision=erp_purchase_suppliers.revision+1 WHERE erp_purchase_suppliers.cafe_id=c;RETURN i;
END$function$;

CREATE OR REPLACE FUNCTION erp_purchase_private.pos_supplier(c uuid, p jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$DECLARE i uuid:=(p->>'id')::uuid;old public.erp_purchase_suppliers%ROWTYPE;opening numeric:=(p->>'openingBalance')::numeric;doc uuid;BEGIN
 SELECT * INTO old FROM public.erp_purchase_suppliers WHERE cafe_id=c AND id=i FOR UPDATE;PERFORM erp_purchase_private.pos_assert(c,(p->>'posShiftId')::uuid);
 IF coalesce(old.revision,0) IS DISTINCT FROM coalesce((p->>'revision')::integer,0) THEN RAISE EXCEPTION 'بيانات المورد تغيرت' USING ERRCODE='40001';END IF;
 IF length(btrim(p->>'name')) NOT BETWEEN 1 AND 160 OR opening IS NULL OR abs(opening)>1e9 OR opening<>round(opening,2) OR jsonb_typeof(p->'contacts') IS DISTINCT FROM 'array' OR jsonb_array_length(p->'contacts')>30 OR jsonb_array_length(p->'addresses')>30 THEN RAISE EXCEPTION 'راجع بيانات المورد';END IF;
 IF old.opening_document_id IS NOT NULL AND(old.payload->>'openingBalance')::numeric IS DISTINCT FROM opening THEN RAISE EXCEPTION 'الرصيد الافتتاحي المحفوظ يصحح بقيد مالي';END IF;
 IF EXISTS(SELECT 1 FROM public.bf_parties WHERE id=i AND(cafe_id<>c OR kind<>'supplier')) THEN RAISE EXCEPTION 'المورد غير متاح' USING ERRCODE='42501';END IF;
 PERFORM aldeem_purchase_private.assert_supplier_tax(c,i,p->>'taxNumber');
 INSERT INTO public.bf_parties(id,cafe_id,kind,name,phone,email,tax_number,active,details) VALUES(i,c,'supplier',btrim(p->>'name'),p->>'phone',p->>'email',p->>'taxNumber',(p->>'active')::boolean,p-'id'-'revision'-'openingBalance') ON CONFLICT(id) DO UPDATE SET name=excluded.name,phone=excluded.phone,email=excluded.email,tax_number=excluded.tax_number,active=excluded.active,details=bf_parties.details||excluded.details WHERE bf_parties.cafe_id=c AND bf_parties.kind='supplier';
 IF old.opening_document_id IS NULL AND opening<>0 THEN
  IF brand_finance_private.role_for(c)<>'owner' THEN RAISE EXCEPTION 'الرصيد الافتتاحي يتطلب صلاحية المالك' USING ERRCODE='42501';END IF;PERFORM erp_purchase_private.period(c,(p->>'openingDate')::date);doc:=gen_random_uuid();INSERT INTO public.bf_documents(id,cafe_id,kind,party_id,note,created_at,created_by,total) VALUES(doc,c,'opening',i,'رصيد افتتاحي للمورد',(p->>'openingDate')::date::timestamp AT TIME ZONE 'Asia/Riyadh',auth.uid(),abs(opening));
  IF opening>0 THEN PERFORM brand_finance_private.line(c,doc,brand_finance_private.account(c,'3000'),opening,0);PERFORM brand_finance_private.line(c,doc,brand_finance_private.account(c,'2000'),0,opening,i);ELSE PERFORM brand_finance_private.line(c,doc,erp_purchase_private.account(c,'1315','دفعات وأرصدة الموردين','receivable'),-opening,0,i);PERFORM brand_finance_private.line(c,doc,brand_finance_private.account(c,'3000'),0,-opening);INSERT INTO public.erp_purchase_credits(id,cafe_id,supplier_id,document_id,amount,kind) VALUES(gen_random_uuid(),c,i,doc,-opening,'opening');END IF;PERFORM erp_purchase_private.balance(c,doc);
 END IF;
 INSERT INTO public.erp_purchase_suppliers(cafe_id,id,payload,opening_document_id) VALUES(c,i,p-'revision',doc) ON CONFLICT(id) DO UPDATE SET payload=excluded.payload,opening_document_id=coalesce(erp_purchase_suppliers.opening_document_id,excluded.opening_document_id),revision=erp_purchase_suppliers.revision+1 WHERE erp_purchase_suppliers.cafe_id=c;RETURN i;
END$function$;

CREATE OR REPLACE FUNCTION public.aldeem_suppliers_read(p_mode text, p_id uuid DEFAULT NULL::uuid, p_filter jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE c uuid := aldeem_pricing_private.cafe(); q text := btrim(coalesce(p_filter->>'query', '')); arch boolean := coalesce(p_filter->>'archived', '') = 'true'; v_off int := greatest(0, least(coalesce((p_filter->>'offset')::int, 0), 100000));
  v_s public.bf_parties; prof jsonb;
BEGIN
  IF auth.uid() IS NULL OR NOT employee_access_private.allows(c, 'suppliers.read', false) THEN RAISE EXCEPTION 'لا تملك صلاحية الموردين' USING ERRCODE = '42501'; END IF;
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
COMMIT;
