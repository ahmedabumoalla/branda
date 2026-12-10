-- Aldeem invoice amendments, third step: the approval's outcome variable no longer shares the name of the request's result
-- column, which made every approval stop with "column reference result is ambiguous"
BEGIN;
SET LOCAL lock_timeout='2s';
SET LOCAL statement_timeout='30s';

CREATE OR REPLACE FUNCTION public.aldeem_invoice_amendments(p_cafe uuid, p_op text, p_input jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE c uuid := p_cafe; u uuid := auth.uid(); q aldeem_sales_private.amend_requests; d public.bf_documents; lines jsonb; entry jsonb; line jsonb;
  wanted numeric; back numeric; total numeric := 0; picked jsonb := '[]'; buyer jsonb; owner_ok boolean; approver_ok boolean; target uuid; refund_id uuid;
  refund public.bf_documents; credit text; replacement text; outcome jsonb; number text; manage boolean;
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
      outcome := jsonb_build_object('credit', credit, 'replacement', replacement, 'buyer', q.payload->'buyer', 'issuedAt', clock_timestamp(), 'original', number, 'total', d.total, 'tax', d.tax, 'request', q.id);
      INSERT INTO public.bf_invoice_management AS im (cafe_id, document_id, metadata) VALUES (c, d.id, jsonb_build_object('buyerCorrection', outcome))
        ON CONFLICT ON CONSTRAINT bf_invoice_management_pkey DO UPDATE SET metadata = im.metadata || jsonb_build_object('buyerCorrection', outcome);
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
      outcome := jsonb_build_object('refundId', refund.id, 'refundNumber', coalesce(erp_settings_private.allocate_number(c, 'sales_return', refund.id, refund.created_at), aldeem_sales_private.document_number(c, refund.id), refund.number::text),
        'refundTotal', refund.total, 'refundPaid', refund.paid, 'original', number, 'request', q.id);
    END IF;
    UPDATE aldeem_sales_private.amend_requests SET status = 'approved', reviewer = u, reviewer_name = aldeem_sales_private.amend_name(c, u), reviewed_at = clock_timestamp(), result = outcome
      WHERE id = q.id RETURNING * INTO q;
    INSERT INTO public.audit_logs (actor_id, cafe_id, action, entity_table, entity_id, new_data) VALUES (u, c, 'aldeem_invoice_amendment_approved', 'bf_documents', q.document_id, jsonb_build_object('request', q.id, 'kind', q.kind, 'result', outcome));
    RETURN aldeem_sales_private.amend_row(c, q);
  END IF;
  RAISE EXCEPTION 'طلب غير صالح' USING ERRCODE = '22023';
END $function$;

COMMIT;
