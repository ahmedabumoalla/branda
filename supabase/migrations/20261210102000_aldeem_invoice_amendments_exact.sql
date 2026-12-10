-- Aldeem invoice amendments, second step (sales audit 2026-12-10):
-- * the credit of a quantity reduction follows the refund ledger's own rounding, so the approval posts the exact return
-- * a cashier-role approver cannot post a return on another employee's sale; the refund ledger refuses it, now in Arabic first
-- * the till's buyer VAT requests (aldeem_cashier_tax) are approved only by the owner's named approvers, the direct-issue
--   list is set by whoever names approvers and never by oneself, and one invoice never carries both a till and a dashboard request
BEGIN;
SET LOCAL lock_timeout='2s';
SET LOCAL statement_timeout='30s';

CREATE OR REPLACE FUNCTION aldeem_sales_private.amend_lines(c uuid, d uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT coalesce(jsonb_agg(jsonb_build_object('lineId', l.id, 'name', l.name, 'unit', coalesce(l.unit_label, ''), 'quantity', l.quantity,
    'returned', coalesce(r.returned, 0), 'remaining', l.quantity - coalesce(r.returned, 0), 'unitPrice', l.unit_price,
    'unitGross', CASE WHEN l.quantity > 0 THEN (l.net + l.tax) / l.quantity ELSE 0 END,
    'net', l.net, 'tax', l.tax, 'returnedNet', coalesce(r.returned_net, 0), 'returnedTax', coalesce(r.returned_tax, 0)) ORDER BY l.name, l.id), '[]'::jsonb)
  FROM public.bf_document_lines l
  LEFT JOIN LATERAL (SELECT sum(x.quantity) returned, sum(x.net) returned_net, sum(x.tax) returned_tax FROM public.bf_document_lines x JOIN public.bf_documents rd ON rd.cafe_id = x.cafe_id AND rd.id = x.document_id
    WHERE x.cafe_id = c AND x.reference_line_id = l.id AND rd.kind = 'refund') r ON true
  WHERE l.cafe_id = c AND l.document_id = d
$function$;

-- The value a return of back units of a line credits, by the same rounding as the original refund ledger
CREATE OR REPLACE FUNCTION aldeem_sales_private.amend_amount(line jsonb, back numeric)
 RETURNS numeric
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  SELECT round((line->>'net')::numeric * ((line->>'returned')::numeric + back) / (line->>'quantity')::numeric, 2) - (line->>'returnedNet')::numeric
       + round((line->>'tax')::numeric * ((line->>'returned')::numeric + back) / (line->>'quantity')::numeric, 2) - (line->>'returnedTax')::numeric
$function$;
REVOKE ALL ON FUNCTION aldeem_sales_private.amend_amount(jsonb, numeric) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.aldeem_invoice_amendments(p_cafe uuid, p_op text, p_input jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE c uuid := p_cafe; u uuid := auth.uid(); q aldeem_sales_private.amend_requests; d public.bf_documents; lines jsonb; entry jsonb; line jsonb;
  wanted numeric; back numeric; total numeric := 0; picked jsonb := '[]'; buyer jsonb; owner_ok boolean; approver_ok boolean; target uuid; refund_id uuid;
  refund public.bf_documents; credit text; replacement text; result jsonb; number text; manage boolean;
BEGIN
  IF u IS NULL OR NOT EXISTS (SELECT 1 FROM public.cafes WHERE id = c AND slug = 'khayal-aldeem' AND deleted_at IS NULL) THEN RAISE EXCEPTION 'غير متاح لهذا الحساب' USING ERRCODE = '42501'; END IF;
  IF p_op IS NULL OR jsonb_typeof(p_input) IS DISTINCT FROM 'object' OR octet_length(p_input::text) > 40000 THEN RAISE EXCEPTION 'طلب غير صالح' USING ERRCODE = '22023'; END IF;
  owner_ok := aldeem_sales_private.amend_owner(c);
  approver_ok := aldeem_sales_private.amend_approver(c);
  manage := owner_ok OR aldeem_people_private.section_allowed(c, ARRAY['config-sales-invoices'], ARRAY['update']);

  IF p_op = 'me' THEN
    RETURN jsonb_build_object('canRequest', owner_ok OR aldeem_people_private.section_allowed(c, ARRAY['sales-invoices'], ARRAY['update']), 'approver', approver_ok, 'owner', owner_ok,
      'pending', CASE WHEN approver_ok THEN (SELECT count(*) FROM aldeem_sales_private.amend_requests WHERE cafe_id = c AND status = 'pending' AND (requested_by <> u OR owner_ok)) ELSE 0 END,
      'mine', (SELECT count(*) FROM aldeem_sales_private.amend_requests WHERE cafe_id = c AND status = 'pending' AND requested_by = u));
  END IF;

  IF p_op = 'approvers' THEN
    IF NOT (owner_ok OR aldeem_people_private.section_allowed(c, ARRAY['config-sales-invoices'], ARRAY['view', 'update'])) THEN RAISE EXCEPTION 'مسؤولو الاعتماد ليسوا ضمن صلاحياتك' USING ERRCODE = '42501'; END IF;
    RETURN jsonb_build_object('canManage', manage,
      'approvers', coalesce((SELECT jsonb_agg(jsonb_build_object('userId', a.user_id, 'name', aldeem_sales_private.amend_name(c, a.user_id), 'addedAt', a.added_at,
        'active', EXISTS (SELECT 1 FROM public.erp_hr_employees e WHERE e.cafe_id = c AND e.user_id = a.user_id AND e.active)) ORDER BY a.added_at) FROM aldeem_sales_private.amend_approvers a WHERE a.cafe_id = c), '[]'::jsonb),
      'candidates', coalesce((SELECT jsonb_agg(jsonb_build_object('userId', e.user_id, 'name', btrim(concat_ws(' ', e.first_name, e.last_name)), 'code', e.code,
        'self', e.user_id = u, 'opensInvoices', EXISTS (SELECT 1 FROM aldeem_people_private.employee_actions(e.id) t WHERE t.section = 'sales-invoices' AND t.action = 'view'))
        ORDER BY e.code) FROM public.erp_hr_employees e WHERE e.cafe_id = c AND e.active AND e.user_id IS NOT NULL), '[]'::jsonb));
  END IF;

  IF p_op = 'set_approver' THEN
    target := nullif(p_input->>'userId', '')::uuid;
    IF NOT manage THEN RAISE EXCEPTION 'تحديد مسؤولي الاعتماد للمالك أو لمن يملك تعديل إعدادات فواتير المبيعات' USING ERRCODE = '42501'; END IF;
    IF target IS NULL OR jsonb_typeof(p_input->'on') IS DISTINCT FROM 'boolean' THEN RAISE EXCEPTION 'طلب غير صالح' USING ERRCODE = '22023'; END IF;
    IF target = u AND NOT owner_ok THEN RAISE EXCEPTION 'لا يمكنك تعيين نفسك مسؤولًا عن الاعتماد' USING ERRCODE = '42501'; END IF;
    IF (p_input->>'on')::boolean THEN
      IF NOT EXISTS (SELECT 1 FROM public.erp_hr_employees e WHERE e.cafe_id = c AND e.user_id = target AND e.active) THEN RAISE EXCEPTION 'اختر موظفًا نشطًا له دخول' USING ERRCODE = '22023'; END IF;
      INSERT INTO aldeem_sales_private.amend_approvers (cafe_id, user_id, added_by) VALUES (c, target, u) ON CONFLICT DO NOTHING;
    ELSE
      DELETE FROM aldeem_sales_private.amend_approvers WHERE cafe_id = c AND user_id = target;
    END IF;
    INSERT INTO public.audit_logs (actor_id, cafe_id, action, entity_table, entity_id, new_data)
      VALUES (u, c, CASE WHEN (p_input->>'on')::boolean THEN 'aldeem_invoice_approver_added' ELSE 'aldeem_invoice_approver_removed' END, 'erp_hr_employees', target,
        jsonb_build_object('userId', target, 'name', aldeem_sales_private.amend_name(c, target)));
    RETURN '{}'::jsonb;
  END IF;

  IF p_op = 'list' THEN
    IF NOT (approver_ok OR aldeem_people_private.section_allowed(c, ARRAY['sales-invoices'], ARRAY['view'])) THEN RAISE EXCEPTION 'فواتير المبيعات ليست ضمن صلاحياتك' USING ERRCODE = '42501'; END IF;
    target := nullif(p_input->>'documentId', '')::uuid;
    RETURN coalesce((SELECT jsonb_agg(aldeem_sales_private.amend_row(c, x) ORDER BY x.status <> 'pending', x.requested_at DESC) FROM (
      SELECT * FROM aldeem_sales_private.amend_requests r WHERE r.cafe_id = c AND (approver_ok OR r.requested_by = u)
        AND (target IS NULL OR r.document_id = target) AND (coalesce(p_input->>'status', '') = '' OR r.status = p_input->>'status')
      ORDER BY r.status <> 'pending', r.requested_at DESC LIMIT 200) x), '[]'::jsonb);
  END IF;

  IF p_op = 'lines' THEN
    target := nullif(p_input->>'documentId', '')::uuid;
    IF NOT (owner_ok OR aldeem_people_private.section_allowed(c, ARRAY['sales-invoices'], ARRAY['update'])) THEN RAISE EXCEPTION 'تعديل الفواتير ليس ضمن صلاحياتك' USING ERRCODE = '42501'; END IF;
    IF public.brand_finance_invoice_detail(c, target) IS NULL THEN RAISE EXCEPTION 'الفاتورة غير متاحة' USING ERRCODE = '42501'; END IF;
    RETURN aldeem_sales_private.amend_lines(c, target);
  END IF;

  IF p_op = 'request' THEN
    IF NOT (owner_ok OR aldeem_people_private.section_allowed(c, ARRAY['sales-invoices'], ARRAY['update'])) THEN RAISE EXCEPTION 'طلب تعديل الفاتورة يحتاج صلاحية التعديل على فواتير المبيعات' USING ERRCODE = '42501'; END IF;
    target := nullif(p_input->>'documentId', '')::uuid;
    -- The requester must be able to open the invoice himself (branch, warehouse and page scope of the original reader)
    IF target IS NULL OR public.brand_finance_invoice_detail(c, target) IS NULL THEN RAISE EXCEPTION 'الفاتورة غير متاحة' USING ERRCODE = '42501'; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended(c::text || target::text, 70931));
    SELECT * INTO d FROM public.bf_documents WHERE cafe_id = c AND id = target AND kind = 'sale';
    IF d.id IS NULL THEN RAISE EXCEPTION 'تعديل الفواتير متاح لفواتير البيع المؤكدة فقط' USING ERRCODE = '22023'; END IF;
    IF coalesce(length(btrim(p_input->>'reason')), 0) NOT BETWEEN 3 AND 300 THEN RAISE EXCEPTION 'اكتب سبب التعديل' USING ERRCODE = '22023'; END IF;
    IF EXISTS (SELECT 1 FROM aldeem_sales_private.amend_requests WHERE cafe_id = c AND document_id = d.id AND status = 'pending') THEN RAISE EXCEPTION 'يوجد طلب تعديل معلق على هذه الفاتورة' USING ERRCODE = '22023'; END IF;
    IF p_input->>'kind' = 'buyer' THEN
      buyer := jsonb_build_object('vat', btrim(coalesce(p_input#>>'{buyer,vat}', '')), 'name', btrim(coalesce(p_input#>>'{buyer,name}', '')), 'address', btrim(coalesce(p_input#>>'{buyer,address}', '')));
      IF buyer->>'vat' !~ '^3[0-9]{13}3$' OR length(buyer->>'name') NOT BETWEEN 2 AND 150 OR length(buyer->>'address') NOT BETWEEN 3 AND 400 THEN RAISE EXCEPTION 'راجع الرقم الضريبي والاسم القانوني وعنوان المشتري' USING ERRCODE = '22023'; END IF;
      IF EXISTS (SELECT 1 FROM aldeem_pos_private.tax_change t WHERE t.cafe_id = c AND t.doc = d.id AND t.status IN ('pending', 'issued')) THEN RAISE EXCEPTION 'سبق تقديم تصحيح بيانات المشتري لهذه الفاتورة من نقطة البيع' USING ERRCODE = '22023'; END IF;
      IF EXISTS (SELECT 1 FROM public.bf_documents r WHERE r.cafe_id = c AND r.kind = 'refund' AND r.reference_id = d.id) THEN RAISE EXCEPTION 'الفاتورة عليها مرتجع ويصدر تصحيح المشتري قبل أي مرتجع' USING ERRCODE = '22023'; END IF;
      IF coalesce(d.receipt_seller->>'vatNumber', '') !~ '^3[0-9]{13}3$' THEN RAISE EXCEPTION 'الرقم الضريبي للبائع غير مسجل على الفاتورة الأصلية' USING ERRCODE = '22023'; END IF;
      lines := jsonb_build_object('buyer', buyer, 'previous', jsonb_build_object('vat', coalesce((SELECT im.metadata#>>'{customer,tax_number}' FROM public.bf_invoice_management im WHERE im.cafe_id = c AND im.document_id = d.id), ''),
        'name', coalesce((SELECT im.metadata#>>'{customer,name}' FROM public.bf_invoice_management im WHERE im.cafe_id = c AND im.document_id = d.id), '')));
    ELSIF p_input->>'kind' = 'lines' THEN
      IF jsonb_typeof(p_input->'lines') IS DISTINCT FROM 'array' OR jsonb_array_length(p_input->'lines') NOT BETWEEN 1 AND 100 THEN RAISE EXCEPTION 'حدد البنود المعدلة' USING ERRCODE = '22023'; END IF;
      FOR entry IN SELECT value FROM jsonb_array_elements(p_input->'lines') LOOP
        SELECT value INTO line FROM jsonb_array_elements(aldeem_sales_private.amend_lines(c, d.id)) WHERE value->>'lineId' = entry->>'lineId';
        IF line IS NULL THEN RAISE EXCEPTION 'أحد البنود لا ينتمي إلى الفاتورة' USING ERRCODE = '22023'; END IF;
        wanted := (entry->>'quantity')::numeric;
        IF wanted IS NULL OR wanted < 0 OR wanted <> round(wanted, 3) OR wanted > (line->>'remaining')::numeric THEN RAISE EXCEPTION 'الكمية الجديدة لـ % بين صفر والكمية الحالية %', line->>'name', round((line->>'remaining')::numeric, 3) USING ERRCODE = '22023'; END IF;
        back := (line->>'remaining')::numeric - wanted;
        IF back > 0 THEN
          picked := picked || jsonb_build_array(jsonb_build_object('lineId', line->>'lineId', 'name', line->>'name', 'unit', line->>'unit', 'from', (line->>'remaining')::numeric, 'to', wanted, 'returnQuantity', back,
            'amount', aldeem_sales_private.amend_amount(line, back)));
          total := total + aldeem_sales_private.amend_amount(line, back);
        END IF;
      END LOOP;
      IF jsonb_array_length(picked) = 0 THEN RAISE EXCEPTION 'لم تتغير أي كمية في البنود' USING ERRCODE = '22023'; END IF;
      lines := jsonb_build_object('lines', picked, 'total', total);
    ELSE
      RAISE EXCEPTION 'نوع التعديل غير معروف' USING ERRCODE = '22023';
    END IF;
    INSERT INTO aldeem_sales_private.amend_requests (id, cafe_id, document_id, kind, payload, reason, requested_by, requester_name)
      VALUES (coalesce(nullif(p_input->>'requestId', '')::uuid, gen_random_uuid()), c, d.id, p_input->>'kind', lines, btrim(p_input->>'reason'), u, aldeem_sales_private.amend_name(c, u))
      RETURNING * INTO q;
    INSERT INTO public.audit_logs (actor_id, cafe_id, action, entity_table, entity_id, new_data)
      VALUES (u, c, 'aldeem_invoice_amendment_requested', 'bf_documents', d.id, jsonb_build_object('request', q.id, 'kind', q.kind, 'payload', q.payload, 'reason', q.reason));
    RETURN aldeem_sales_private.amend_row(c, q);
  END IF;

  IF p_op IN ('approve', 'reject', 'cancel') THEN
    SELECT * INTO q FROM aldeem_sales_private.amend_requests WHERE cafe_id = c AND id = nullif(p_input->>'id', '')::uuid FOR UPDATE;
    IF q.id IS NULL THEN RAISE EXCEPTION 'الطلب غير موجود' USING ERRCODE = '22023'; END IF;
    IF q.status <> 'pending' THEN RAISE EXCEPTION 'لم يعد الطلب معلقًا' USING ERRCODE = '22023'; END IF;
    IF p_op = 'cancel' THEN
      IF q.requested_by <> u AND NOT owner_ok THEN RAISE EXCEPTION 'يلغي الطلب من قدمه أو مالك الحساب' USING ERRCODE = '42501'; END IF;
      UPDATE aldeem_sales_private.amend_requests SET status = 'cancelled', reviewer = u, reviewer_name = aldeem_sales_private.amend_name(c, u), reviewed_at = clock_timestamp() WHERE id = q.id RETURNING * INTO q;
      INSERT INTO public.audit_logs (actor_id, cafe_id, action, entity_table, entity_id, new_data) VALUES (u, c, 'aldeem_invoice_amendment_cancelled', 'bf_documents', q.document_id, jsonb_build_object('request', q.id));
      RETURN aldeem_sales_private.amend_row(c, q);
    END IF;
    IF NOT approver_ok THEN RAISE EXCEPTION 'اعتماد تعديل الفواتير للمسؤولين الذين حددهم مالك الحساب' USING ERRCODE = '42501'; END IF;
    IF q.requested_by = u AND NOT owner_ok THEN RAISE EXCEPTION 'لا يعتمد مقدم الطلب طلبه بنفسه' USING ERRCODE = '42501'; END IF;
    IF p_op = 'reject' THEN
      IF coalesce(length(btrim(p_input->>'reason')), 0) NOT BETWEEN 3 AND 300 THEN RAISE EXCEPTION 'اكتب سبب الرفض' USING ERRCODE = '22023'; END IF;
      UPDATE aldeem_sales_private.amend_requests SET status = 'rejected', reviewer = u, reviewer_name = aldeem_sales_private.amend_name(c, u), reviewed_at = clock_timestamp(), review_reason = btrim(p_input->>'reason')
        WHERE id = q.id RETURNING * INTO q;
      INSERT INTO public.audit_logs (actor_id, cafe_id, action, entity_table, entity_id, new_data) VALUES (u, c, 'aldeem_invoice_amendment_rejected', 'bf_documents', q.document_id, jsonb_build_object('request', q.id, 'reason', q.review_reason));
      RETURN aldeem_sales_private.amend_row(c, q);
    END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended(c::text, 60412));
    SELECT * INTO d FROM public.bf_documents WHERE cafe_id = c AND id = q.document_id AND kind = 'sale' FOR UPDATE;
    IF d.id IS NULL THEN RAISE EXCEPTION 'الفاتورة الأصلية غير متاحة' USING ERRCODE = '22023'; END IF;
    number := coalesce(aldeem_sales_private.document_number(c, d.id), d.number::text);
    IF q.kind = 'buyer' THEN
      IF EXISTS (SELECT 1 FROM public.bf_documents r WHERE r.cafe_id = c AND r.kind = 'refund' AND r.reference_id = d.id) THEN RAISE EXCEPTION 'الفاتورة عليها مرتجع ويصدر تصحيح المشتري قبل أي مرتجع' USING ERRCODE = '22023'; END IF;
      credit := coalesce(erp_settings_private.allocate_number(c, 'sales_credit_note', md5(q.id::text || ':aldeem-amend-credit')::uuid, clock_timestamp()), 'CN-' || nextval('aldeem_pos_private.tax_document_number'));
      replacement := coalesce(brand_finance_private.invoice_number_allocate(c, 'invoice', brand_finance_private.invoice_settings(c)#>'{advanced,numbering}', NULL), 'TX-' || nextval('aldeem_pos_private.tax_document_number'));
      result := jsonb_build_object('credit', credit, 'replacement', replacement, 'buyer', q.payload->'buyer', 'issuedAt', clock_timestamp(), 'original', number, 'total', d.total, 'tax', d.tax, 'request', q.id);
      INSERT INTO public.bf_invoice_management AS im (cafe_id, document_id, metadata) VALUES (c, d.id, jsonb_build_object('buyerCorrection', result))
        ON CONFLICT ON CONSTRAINT bf_invoice_management_pkey DO UPDATE SET metadata = im.metadata || jsonb_build_object('buyerCorrection', result);
    ELSE
      -- The reduction is a sales return through the original refund ledger: the paid share goes back to the account it came
      -- from and the rest lowers what the customer owes; stock returns to the invoice's warehouse
      IF coalesce(brand_finance_private.role_for(c), '') = 'cashier' AND d.created_by IS DISTINCT FROM u AND NOT owner_ok THEN
        RAISE EXCEPTION 'اعتماد تعديل الكميات يصدر مرتجعًا ويحتاج دورًا ماليًا أعلى من الكاشير' USING ERRCODE = '42501'; END IF;
      refund_id := md5(q.id::text || ':aldeem-amend-refund')::uuid;
      lines := '[]'; total := 0;
      FOR entry IN SELECT value FROM jsonb_array_elements(q.payload->'lines') LOOP
        SELECT value INTO line FROM jsonb_array_elements(aldeem_sales_private.amend_lines(c, d.id)) WHERE value->>'lineId' = entry->>'lineId';
        IF line IS NULL OR (line->>'remaining')::numeric < (entry->>'returnQuantity')::numeric THEN RAISE EXCEPTION 'تغيرت كميات الفاتورة بعد تقديم الطلب ارفضه واطلب تعديلًا جديدًا' USING ERRCODE = '40001'; END IF;
        lines := lines || jsonb_build_array(jsonb_build_object('lineId', entry->>'lineId', 'quantity', (entry->>'returnQuantity')::numeric));
        total := total + aldeem_sales_private.amend_amount(line, (entry->>'returnQuantity')::numeric);
      END LOOP;
      PERFORM brand_finance_private.post_refund(c, jsonb_build_object('documentId', d.id, 'lines', lines, 'expectedTotal', total,
        'accountId', CASE WHEN d.paid > 0 THEN d.account_id END,
        'note', left('تعديل الفاتورة ' || number || ' · ' || q.reason, 240)), refund_id);
      SELECT * INTO refund FROM public.bf_documents WHERE cafe_id = c AND id = refund_id;
      IF refund.id IS NULL THEN RAISE EXCEPTION 'تعذر تسجيل إشعار التعديل' USING ERRCODE = '22023'; END IF;
      result := jsonb_build_object('refundId', refund.id, 'refundNumber', coalesce(erp_settings_private.allocate_number(c, 'sales_return', refund.id, refund.created_at), aldeem_sales_private.document_number(c, refund.id), refund.number::text),
        'refundTotal', refund.total, 'refundPaid', refund.paid, 'original', number, 'request', q.id);
    END IF;
    UPDATE aldeem_sales_private.amend_requests SET status = 'approved', reviewer = u, reviewer_name = aldeem_sales_private.amend_name(c, u), reviewed_at = clock_timestamp(), result = result
      WHERE id = q.id RETURNING * INTO q;
    INSERT INTO public.audit_logs (actor_id, cafe_id, action, entity_table, entity_id, new_data) VALUES (u, c, 'aldeem_invoice_amendment_approved', 'bf_documents', q.document_id, jsonb_build_object('request', q.id, 'kind', q.kind, 'result', result));
    RETURN aldeem_sales_private.amend_row(c, q);
  END IF;
  RAISE EXCEPTION 'طلب غير صالح' USING ERRCODE = '22023';
END $function$;

CREATE OR REPLACE FUNCTION public.aldeem_cashier_tax(p_cafe uuid, p_op text, p_input jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE role_name text; u uuid:=auth.uid(); pid uuid; did uuid; aid uuid;
 sale aldeem_pos_private.requests; pol aldeem_pos_private.tax_policy; stamp aldeem_pos_private.tax_print; req aldeem_pos_private.tax_change;
 buyer jsonb; receipt jsonb; pair jsonb; direct boolean; deadline timestamptz; issue text:=''; undo text; nr bigint; h integer; pt aldeem_pos_private.points;
BEGIN
 BEGIN role_name:=aldeem_pos_private.role_for(p_cafe);
 EXCEPTION WHEN insufficient_privilege THEN
  IF p_op='stamp' AND aldeem_people_private.section_allowed(p_cafe,ARRAY['sales-invoices','sales-returns','customer-balances'],ARRAY['view','create','update']) THEN role_name:=NULL; ELSE RAISE; END IF;
 END;
 IF p_op IS NULL OR jsonb_typeof(p_input) IS DISTINCT FROM 'object' OR octet_length(p_input::text)>6000 THEN RAISE EXCEPTION 'طلب غير صالح';END IF;
 -- The till's buyer VAT requests are approved by the approvers the owner named (aldeem_sales_private.amend_approver); the
 -- direct-issue list follows the same rule as naming approvers and nobody adds himself
 IF p_op='config' OR (p_op IN ('queue','count') AND NOT aldeem_sales_private.amend_approver(p_cafe)) THEN PERFORM aldeem_pos_private.settings_gate(p_cafe,'view');
 ELSIF p_op='policy' THEN PERFORM aldeem_pos_private.settings_gate(p_cafe,'update');
 ELSIF p_op='permission' THEN
  IF NOT (aldeem_sales_private.amend_owner(p_cafe) OR aldeem_people_private.section_allowed(p_cafe,ARRAY['config-sales-invoices'],ARRAY['update'])) OR ((p_input->>'actor')::uuid=u AND NOT aldeem_sales_private.amend_owner(p_cafe)) THEN
   RAISE EXCEPTION 'صلاحية الإصدار المباشر يحددها المالك أو من يملك تعديل إعدادات فواتير المبيعات ولا يمنحها أحد لنفسه' USING ERRCODE='42501';END IF;
 ELSIF p_op IN ('approve','reject') AND NOT aldeem_sales_private.amend_approver(p_cafe) THEN RAISE EXCEPTION 'اعتماد طلبات الرقم الضريبي للمسؤولين الذين حددهم مالك الحساب' USING ERRCODE='42501';
 END IF;
 IF p_op='count' THEN RETURN to_jsonb((SELECT count(*) FROM aldeem_pos_private.tax_change WHERE cafe_id=p_cafe AND status='pending')); END IF;
 IF p_op IN ('config','queue') THEN
  IF p_op='queue' THEN RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id',doc,'number',coalesce(t.source_receipt->>'displayNumber',invoice_no::text),'actor',actor_name,'buyer',t.buyer,'at',submitted) ORDER BY submitted) FROM aldeem_pos_private.tax_change t WHERE cafe_id=p_cafe AND status='pending'),'[]');END IF;
  RETURN jsonb_build_object('points',coalesce((SELECT jsonb_agg(jsonb_build_object('id',p.id,'name',b.name||' · '||p.name,'hours',coalesce(t.hours,0),'revision',coalesce(t.revision,0)) ORDER BY b.name,p.name) FROM aldeem_pos_private.points p JOIN public.branches b ON b.cafe_id=p.cafe_id AND b.id=p.branch_id LEFT JOIN aldeem_pos_private.tax_policy t ON t.cafe_id=p.cafe_id AND t.point_id=p.id WHERE p.cafe_id=p_cafe),'[]'),
   'staff',coalesce((SELECT jsonb_agg(jsonb_build_object('id',s.user_id,'name',s.name,'allowed',d.actor IS NOT NULL) ORDER BY s.name) FROM public.bf_staff s LEFT JOIN aldeem_pos_private.tax_direct d ON d.cafe_id=s.cafe_id AND d.actor=s.user_id WHERE s.cafe_id=p_cafe AND s.active),'[]'));
 END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_cafe::text,60412));
 IF p_op='policy' THEN
  pid:=(p_input->>'point')::uuid;pt:=aldeem_pos_private.settings_point(p_cafe,pid,'update');h:=(p_input->>'hours')::int;
  SELECT * INTO pol FROM aldeem_pos_private.tax_policy WHERE cafe_id=p_cafe AND point_id=pid;
  IF h IS NULL OR h<0 OR (p_input->>'revision')::int IS DISTINCT FROM coalesce(pol.revision,0) THEN RAISE EXCEPTION 'راجع المدة وحدّث بيانات الكاونتر';END IF;
  INSERT INTO aldeem_pos_private.tax_policy VALUES(p_cafe,pid,h,1) ON CONFLICT(cafe_id,point_id) DO UPDATE SET hours=excluded.hours,revision=aldeem_pos_private.tax_policy.revision+1;
  RETURN '{}'::jsonb;
 ELSIF p_op='permission' THEN
  aid:=(p_input->>'actor')::uuid;
  IF NOT EXISTS(SELECT FROM public.bf_staff WHERE cafe_id=p_cafe AND user_id=aid AND active) OR jsonb_typeof(p_input->'allowed') IS DISTINCT FROM 'boolean' THEN RAISE insufficient_privilege;END IF;
  IF (p_input->>'allowed')::boolean THEN INSERT INTO aldeem_pos_private.tax_direct VALUES(p_cafe,aid) ON CONFLICT DO NOTHING;ELSE DELETE FROM aldeem_pos_private.tax_direct WHERE cafe_id=p_cafe AND actor=aid;END IF;
  RETURN '{}'::jsonb;
 END IF;
 IF p_op NOT IN ('inspect','stamp','submit','approve','reject','file') THEN RAISE insufficient_privilege;END IF;
 did:=(p_input->>'doc')::uuid;
 SELECT * INTO sale FROM aldeem_pos_private.requests r WHERE r.cafe_id=p_cafe AND (r.document_id=did OR r.request_id=did) AND r.document_id IS NOT NULL AND r.action='sale';
 IF NOT FOUND THEN IF p_op IN ('stamp','inspect') THEN RETURN 'null'::jsonb;END IF;RAISE insufficient_privilege;END IF;
 did:=sale.document_id;pid:=sale.point_id;IF p_op<>'stamp' THEN pt:=aldeem_pos_private.point(p_cafe,pid); END IF;
 SELECT * INTO pol FROM aldeem_pos_private.tax_policy WHERE cafe_id=p_cafe AND point_id=pid;
 IF p_op='stamp' THEN
  IF sale.created_at>=(SELECT started FROM aldeem_pos_private.tax_tracking_start) THEN
    INSERT INTO aldeem_pos_private.tax_print(cafe_id,doc,point_id,hours) VALUES(p_cafe,did,pid,coalesce(pol.hours,0)) ON CONFLICT DO NOTHING;
  END IF;
  RETURN '{}'::jsonb;
 END IF;
 SELECT * INTO stamp FROM aldeem_pos_private.tax_print WHERE cafe_id=p_cafe AND doc=did;
 SELECT * INTO req FROM aldeem_pos_private.tax_change WHERE cafe_id=p_cafe AND doc=did;
 direct:=role_name='owner' OR EXISTS(SELECT FROM aldeem_pos_private.tax_direct WHERE cafe_id=p_cafe AND actor=u);
 deadline:=stamp.printed+make_interval(hours=>least(stamp.hours,coalesce(pol.hours,0)));
 receipt:=public.aldeem_cashier_receipt(p_cafe,pid,did)-'documentId';
 IF nullif(receipt->>'customerTaxNumber','') IS NOT NULL THEN issue:='يوجد رقم ضريبي على الأصل';
 ELSIF stamp.printed IS NULL THEN issue:='لا يوجد وقت طباعة موثّق لهذه الفاتورة';
 ELSIF coalesce(pol.hours,0)=0 OR stamp.hours=0 THEN issue:='مهلة التصحيح غير مفعلة لهذا البيع';
 ELSIF coalesce(receipt#>>'{receiptSeller,vatNumber}','')!~'^3[0-9]{13}3$' THEN issue:='بيانات التسجيل الضريبي للبائع غير مكتملة في الفاتورة الأصلية';
 ELSIF clock_timestamp()>=deadline THEN issue:='انتهت مهلة إضافة الرقم الضريبي';END IF;
 IF p_op='submit' THEN
  buyer:=jsonb_build_object('vat',btrim(p_input#>>'{buyer,vat}'),'name',btrim(p_input#>>'{buyer,name}'),'address',btrim(p_input#>>'{buyer,address}'));
  IF coalesce(buyer->>'vat','')!~'^3[0-9]{13}3$' OR coalesce(length(buyer->>'name'),0) NOT BETWEEN 2 AND 150 OR coalesce(length(buyer->>'address'),0) NOT BETWEEN 3 AND 400 THEN RAISE EXCEPTION 'راجع الرقم الضريبي والاسم القانوني وعنوان المشتري';END IF;
  IF EXISTS(SELECT 1 FROM aldeem_sales_private.amend_requests a WHERE a.cafe_id=p_cafe AND a.document_id=did AND a.kind='buyer' AND a.status IN ('pending','approved')) THEN RAISE EXCEPTION 'سبق تقديم تصحيح بيانات المشتري لهذه الفاتورة من سجل الفواتير';END IF;
  IF req.status IN ('issued','pending') THEN IF req.buyer<>buyer THEN RAISE EXCEPTION 'سبق تقديم بيانات مختلفة لهذه الفاتورة';END IF;
  ELSE
   IF issue<>'' THEN RAISE EXCEPTION '%',issue;END IF;
   INSERT INTO aldeem_pos_private.tax_change(cafe_id,doc,invoice_no,actor,actor_name,buyer,status,source_receipt)
    VALUES(p_cafe,did,(receipt->>'number')::bigint,u,coalesce((SELECT s.name FROM public.bf_staff s WHERE s.cafe_id=p_cafe AND s.user_id=u),'مالك الحساب'),buyer,'pending',receipt)
    ON CONFLICT(cafe_id,doc) DO UPDATE SET actor=excluded.actor,actor_name=excluded.actor_name,buyer=excluded.buyer,submitted=clock_timestamp(),status='pending',reason='',reviewer=NULL,source_receipt=excluded.source_receipt;
   IF direct THEN p_op:='approve';END IF;
  END IF;
 END IF;
 IF p_op='reject' THEN
  undo:=btrim(p_input->>'reason');IF coalesce(length(undo),0) NOT BETWEEN 1 AND 300 THEN RAISE EXCEPTION 'اكتب سبب الرفض';END IF;
  UPDATE aldeem_pos_private.tax_change SET status='rejected',reason=undo,reviewer=u WHERE cafe_id=p_cafe AND doc=did AND status='pending';
  IF NOT FOUND AND req.status IS DISTINCT FROM 'rejected' THEN RAISE EXCEPTION 'لم يعد الطلب معلقًا';END IF;
 ELSIF p_op='approve' AND req.status IS DISTINCT FROM 'issued' THEN
  IF EXISTS(SELECT FROM public.bf_documents WHERE cafe_id=p_cafe AND reference_id=did AND kind='refund') THEN RAISE EXCEPTION 'الفاتورة مرتبطة بمرتجع وتحتاج مراجعة محاسبية';END IF;
  UPDATE aldeem_pos_private.tax_change SET status='issued',reviewer=u,issued=clock_timestamp(),credit_no=nextval('aldeem_pos_private.tax_document_number'),replacement_no=nextval('aldeem_pos_private.tax_document_number')
   WHERE cafe_id=p_cafe AND doc=did AND status='pending';
  IF NOT FOUND THEN RAISE EXCEPTION 'الطلب غير متاح للاعتماد';END IF;
  UPDATE aldeem_pos_private.tax_change SET credit_display=coalesce(erp_settings_private.allocate_number(p_cafe,'sales_credit_note',md5(did::text||':credit')::uuid,issued),'CN-'||credit_no),
    replacement_display=brand_finance_private.invoice_number_allocate(p_cafe,'invoice',brand_finance_private.invoice_settings(p_cafe)#>'{advanced,numbering}',NULL)
   WHERE cafe_id=p_cafe AND doc=did;
 END IF;
 SELECT * INTO req FROM aldeem_pos_private.tax_change WHERE cafe_id=p_cafe AND doc=did;
 IF req.status='issued' THEN pair:=jsonb_build_object('credit',coalesce(req.credit_display,'CN-'||req.credit_no),'replacement',coalesce(req.replacement_display,'TX-'||req.replacement_no),'buyer',req.buyer,'issued',req.issued);END IF;
 IF p_op='file' THEN
  IF req.status IS DISTINCT FROM 'issued' OR coalesce(p_input->>'kind','') NOT IN ('credit','replacement') THEN RAISE insufficient_privilege;END IF;
  receipt:=req.source_receipt||jsonb_build_object('createdAt',req.issued,'number',CASE WHEN p_input->>'kind'='credit' THEN req.credit_no ELSE req.replacement_no END,'localReference','تصحيح بيانات المشتري · الفاتورة الأصلية '||coalesce(req.source_receipt->>'displayNumber',req.invoice_no::text),'correctionKind',p_input->>'kind','displayNumber',CASE WHEN p_input->>'kind'='credit' THEN coalesce(req.credit_display,'CN-'||req.credit_no) ELSE coalesce(req.replacement_display,'TX-'||req.replacement_no) END);
  IF p_input->>'kind'='replacement' THEN receipt:=receipt||jsonb_build_object('customerName',req.buyer->>'name','customerAddress',req.buyer->>'address','customerTaxNumber',req.buyer->>'vat'); END IF;
  RETURN receipt;
 END IF;
 RETURN jsonb_build_object('documentId',did,'first',stamp.printed,'until',deadline,'allowed',issue='' AND coalesce(req.status,'') NOT IN ('pending','issued'),'reason',issue,'pair',pair,'status',coalesce(req.status,''),'direct',direct,'reviewReason',req.reason);
END $function$;

COMMIT;
