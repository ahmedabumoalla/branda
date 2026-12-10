-- A named invoice amendment approver who holds no POS page decides the till's buyer VAT request: the receipt is read through
-- a private copy of the cashier receipt builder without the point access check; the till's own callers keep the public one
BEGIN;
SET LOCAL lock_timeout='2s';
SET LOCAL statement_timeout='30s';

CREATE OR REPLACE FUNCTION aldeem_sales_private.till_receipt(p_cafe uuid, p_point uuid, p_document uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE sale aldeem_pos_private.requests; receipt jsonb; buyer jsonb;
BEGIN
 SELECT r.* INTO sale FROM aldeem_pos_private.requests r
 WHERE r.cafe_id=p_cafe AND r.point_id=p_point AND r.action='sale' AND r.document_id IS NOT NULL
 AND (p_document IS NULL OR r.document_id=p_document) ORDER BY r.created_at DESC,r.request_id DESC LIMIT 1;
 IF NOT FOUND THEN RETURN NULL; END IF;
 receipt:=brand_finance_private.customer_message_receipt(p_cafe,sale.document_id);
 IF receipt IS NULL THEN RETURN NULL; END IF;
 receipt:=receipt||jsonb_strip_nulls(jsonb_build_object('receiptSeller',(SELECT to_jsonb(d)->'receipt_seller' FROM public.bf_documents d WHERE d.cafe_id=p_cafe AND d.id=sale.document_id)));
 buyer:=sale.result#>'{directory,customer}';
 IF jsonb_typeof(buyer)='object' THEN
   receipt:=receipt||jsonb_build_object('customerName',coalesce(nullif(buyer->>'legalName',''),buyer->>'name'),
     'customerTaxNumber',buyer->>'taxNumber','customerAddress',buyer->>'address');
 END IF;
 RETURN receipt||jsonb_strip_nulls(jsonb_build_object('footerMessage',nullif(aldeem_pos_private.counter_body(p_cafe,p_point)->>'salesMessage','')))||jsonb_build_object('cafeId',p_cafe,'documentId',sale.document_id)||jsonb_strip_nulls(jsonb_build_object('displayNumber',aldeem_sales_private.document_number(p_cafe,sale.document_id)));
END $function$;
REVOKE ALL ON FUNCTION aldeem_sales_private.till_receipt(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;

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
  IF p_op='stamp' AND aldeem_people_private.section_allowed(p_cafe,ARRAY['sales-invoices','sales-returns','customer-balances'],ARRAY['view','create','update']) THEN role_name:=NULL;
  ELSIF p_op IN ('queue','count','approve','reject') AND aldeem_sales_private.amend_approver(p_cafe) THEN role_name:=NULL; ELSE RAISE; END IF;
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
 did:=sale.document_id;pid:=sale.point_id;IF p_op<>'stamp' AND role_name IS NOT NULL THEN pt:=aldeem_pos_private.point(p_cafe,pid); END IF;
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
 -- A named approver without the POS page reads the same receipt through the private builder (no point access check)
 receipt:=CASE WHEN role_name IS NULL AND p_op IN ('approve','reject','queue','count') THEN aldeem_sales_private.till_receipt(p_cafe,pid,did) ELSE public.aldeem_cashier_receipt(p_cafe,pid,did) END-'documentId';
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
