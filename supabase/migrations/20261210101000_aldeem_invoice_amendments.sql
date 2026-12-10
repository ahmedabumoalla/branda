-- Aldeem: editing a confirmed sales invoice and adding a buyer VAT number after confirmation (user's word of 2026-12-10:
-- «تعديل الفواتير واضافة رقم ضريبي لها بعد تأكيدها متاح بصلاحيات واعتماد المسؤول عن ذلك ونقدر نحدد مين المسؤول بالظبط»)
-- * An employee with «تعديل» on «فواتير المبيعات» files a request on a confirmed invoice:
--   buyer  = add or correct the buyer's VAT number, legal name and address. Approval issues a credit note cancelling the
--            original and a replacement tax invoice in the buyer's name, both numbered from the account sequences, same amounts
--   lines  = reduce quantities or remove lines. Approval posts a sales return (credit note) for the difference through the
--            original refund ledger: revenue, VAT, stock and the paid amount reverse exactly as a return does
-- * Only the approvers the owner names approve or reject, with a reason on rejection. A named approver never approves his own
--   request; the owner and the platform maintenance administrator always may. The owner (or an employee with «تعديل» on
--   «إعدادات فواتير المبيعات») names the approvers and never himself
-- * The same named approvers now approve the till's buyer VAT requests (aldeem_cashier_tax), which earlier any holder of the
--   POS settings tick could approve
-- Every step is written to audit_logs with the request, the reviewer and the documents it produced
BEGIN;
SET LOCAL lock_timeout='2s';
SET LOCAL statement_timeout='30s';

CREATE TABLE IF NOT EXISTS aldeem_sales_private.amend_approvers (
  cafe_id uuid NOT NULL REFERENCES public.cafes(id) ON DELETE CASCADE,
  user_id uuid NOT NULL,
  added_by uuid,
  added_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (cafe_id, user_id)
);
CREATE TABLE IF NOT EXISTS aldeem_sales_private.amend_requests (
  id uuid PRIMARY KEY,
  cafe_id uuid NOT NULL REFERENCES public.cafes(id) ON DELETE CASCADE,
  document_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('buyer', 'lines')),
  payload jsonb NOT NULL,
  reason text NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'cancelled')),
  requested_by uuid NOT NULL,
  requester_name text NOT NULL,
  requested_at timestamptz NOT NULL DEFAULT now(),
  reviewer uuid,
  reviewer_name text,
  reviewed_at timestamptz,
  review_reason text,
  result jsonb
);
CREATE UNIQUE INDEX IF NOT EXISTS amend_requests_one_pending ON aldeem_sales_private.amend_requests (cafe_id, document_id) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS amend_requests_cafe_status ON aldeem_sales_private.amend_requests (cafe_id, status, requested_at DESC);
CREATE INDEX IF NOT EXISTS amend_requests_document ON aldeem_sales_private.amend_requests (cafe_id, document_id, requested_at DESC);
ALTER TABLE aldeem_sales_private.amend_approvers ENABLE ROW LEVEL SECURITY;
ALTER TABLE aldeem_sales_private.amend_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON aldeem_sales_private.amend_approvers, aldeem_sales_private.amend_requests FROM PUBLIC, anon, authenticated;

-- The account owner, or the platform administrator inside Aldeem's maintenance mode
CREATE OR REPLACE FUNCTION aldeem_sales_private.amend_owner(c uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT auth.uid() IS NOT NULL AND (
    EXISTS (SELECT 1 FROM public.cafes WHERE id = c AND owner_user_id = auth.uid())
    OR (EXISTS (SELECT 1 FROM public.profiles WHERE id = auth.uid() AND role = 'platform_admin' AND status = 'active')
      AND coalesce(brand_finance_private.invoice_settings_maintenance(c), false)))
$function$;

-- A named approver: the owner, or an active employee the owner named who still opens «فواتير المبيعات»
CREATE OR REPLACE FUNCTION aldeem_sales_private.amend_approver(c uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT aldeem_sales_private.amend_owner(c) OR (
    EXISTS (SELECT 1 FROM aldeem_sales_private.amend_approvers a JOIN public.erp_hr_employees e ON e.cafe_id = a.cafe_id AND e.user_id = a.user_id AND e.active
      WHERE a.cafe_id = c AND a.user_id = auth.uid())
    AND aldeem_people_private.section_allowed(c, ARRAY['sales-invoices'], ARRAY['view']))
$function$;

CREATE OR REPLACE FUNCTION aldeem_sales_private.amend_name(c uuid, u uuid)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT coalesce(
    (SELECT nullif(btrim(concat_ws(' ', e.first_name, e.last_name)), '') FROM public.erp_hr_employees e WHERE e.cafe_id = c AND e.user_id = u ORDER BY e.active DESC LIMIT 1),
    (SELECT nullif(btrim(s.name), '') FROM public.bf_staff s WHERE s.cafe_id = c AND s.user_id = u LIMIT 1),
    CASE WHEN EXISTS (SELECT 1 FROM public.cafes WHERE id = c AND owner_user_id = u) THEN 'مالك الحساب' ELSE 'إدارة المنصة' END)
$function$;

-- What remains of each line after earlier returns
CREATE OR REPLACE FUNCTION aldeem_sales_private.amend_lines(c uuid, d uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT coalesce(jsonb_agg(jsonb_build_object('lineId', l.id, 'name', l.name, 'unit', coalesce(l.unit_label, ''), 'quantity', l.quantity,
    'returned', coalesce(r.returned, 0), 'remaining', l.quantity - coalesce(r.returned, 0), 'unitPrice', l.unit_price,
    'unitGross', CASE WHEN l.quantity > 0 THEN (l.net + l.tax) / l.quantity ELSE 0 END) ORDER BY l.name, l.id), '[]'::jsonb)
  FROM public.bf_document_lines l
  LEFT JOIN LATERAL (SELECT sum(x.quantity) returned FROM public.bf_document_lines x JOIN public.bf_documents rd ON rd.cafe_id = x.cafe_id AND rd.id = x.document_id
    WHERE x.cafe_id = c AND x.reference_line_id = l.id AND rd.kind = 'refund') r ON true
  WHERE l.cafe_id = c AND l.document_id = d
$function$;

CREATE OR REPLACE FUNCTION aldeem_sales_private.amend_row(c uuid, q aldeem_sales_private.amend_requests)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT jsonb_build_object('id', q.id, 'documentId', q.document_id, 'kind', q.kind, 'payload', q.payload, 'reason', q.reason, 'status', q.status,
    'requester', q.requester_name, 'requestedAt', q.requested_at, 'reviewer', q.reviewer_name, 'reviewedAt', q.reviewed_at, 'reviewReason', q.review_reason,
    'result', q.result, 'mine', q.requested_by = auth.uid(),
    'canReview', q.status = 'pending' AND aldeem_sales_private.amend_approver(c) AND (q.requested_by <> auth.uid() OR aldeem_sales_private.amend_owner(c)),
    'number', coalesce(aldeem_sales_private.document_number(c, d.id), d.number::text), 'createdAt', d.created_at, 'total', d.total, 'tax', d.tax,
    'customer', coalesce(nullif(im.metadata#>>'{customer,name}', ''), p.name, 'عميل نقدي'), 'customerVat', coalesce(im.metadata#>>'{customer,tax_number}', p.tax_number, ''),
    'seller', d.receipt_seller, 'pos', d.shift_id IS NOT NULL)
  FROM public.bf_documents d
  LEFT JOIN public.bf_parties p ON p.cafe_id = d.cafe_id AND p.id = d.party_id
  LEFT JOIN public.bf_invoice_management im ON im.cafe_id = d.cafe_id AND im.document_id = d.id
  WHERE d.cafe_id = c AND d.id = q.document_id
$function$;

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
            'amount', round(back * (line->>'unitGross')::numeric, 2)));
          total := total + round(back * (line->>'unitGross')::numeric, 2);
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
      refund_id := md5(q.id::text || ':aldeem-amend-refund')::uuid;
      lines := '[]';
      FOR entry IN SELECT value FROM jsonb_array_elements(q.payload->'lines') LOOP
        SELECT value INTO line FROM jsonb_array_elements(aldeem_sales_private.amend_lines(c, d.id)) WHERE value->>'lineId' = entry->>'lineId';
        IF line IS NULL OR (line->>'remaining')::numeric < (entry->>'returnQuantity')::numeric THEN RAISE EXCEPTION 'تغيرت كميات الفاتورة بعد تقديم الطلب ارفضه واطلب تعديلًا جديدًا' USING ERRCODE = '40001'; END IF;
        lines := lines || jsonb_build_array(jsonb_build_object('lineId', entry->>'lineId', 'quantity', (entry->>'returnQuantity')::numeric));
      END LOOP;
      PERFORM brand_finance_private.post_refund(c, jsonb_build_object('documentId', d.id, 'lines', lines, 'expectedTotal', q.payload->'total',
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
REVOKE ALL ON FUNCTION public.aldeem_invoice_amendments(uuid, text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.aldeem_invoice_amendments(uuid, text, jsonb) TO authenticated;
REVOKE ALL ON FUNCTION aldeem_sales_private.amend_owner(uuid), aldeem_sales_private.amend_approver(uuid), aldeem_sales_private.amend_name(uuid, uuid),
  aldeem_sales_private.amend_lines(uuid, uuid), aldeem_sales_private.amend_row(uuid, aldeem_sales_private.amend_requests) FROM PUBLIC, anon, authenticated;

COMMIT;
