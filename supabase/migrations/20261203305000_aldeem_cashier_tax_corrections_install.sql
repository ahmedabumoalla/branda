-- Khayal Aldeem buyer VAT corrections (written 2026-11-26 as 20261126202100, never applied): a cashier adds a buyer VAT number
-- within the counter's window, approved into a credit note and a replacement tax invoice. Settings and approval gated by ticks
BEGIN;
CREATE TABLE aldeem_pos_private.tax_policy(cafe_id uuid NOT NULL,point_id uuid NOT NULL,hours integer NOT NULL CHECK(hours >= 0),revision integer NOT NULL,PRIMARY KEY(cafe_id,point_id),FOREIGN KEY(cafe_id,point_id) REFERENCES aldeem_pos_private.points(cafe_id,id));
CREATE TABLE aldeem_pos_private.tax_direct(cafe_id uuid REFERENCES public.cafes(id),actor uuid REFERENCES auth.users(id),PRIMARY KEY(cafe_id,actor));
CREATE TABLE aldeem_pos_private.tax_print(cafe_id uuid NOT NULL,doc uuid NOT NULL,point_id uuid NOT NULL,printed timestamptz NOT NULL DEFAULT clock_timestamp(),hours integer NOT NULL,PRIMARY KEY(cafe_id,doc),FOREIGN KEY(cafe_id,doc) REFERENCES public.bf_documents(cafe_id,id));
CREATE TABLE aldeem_pos_private.tax_change(cafe_id uuid NOT NULL,doc uuid NOT NULL,invoice_no bigint NOT NULL,actor uuid NOT NULL REFERENCES auth.users(id),actor_name text NOT NULL,buyer jsonb NOT NULL,submitted timestamptz NOT NULL DEFAULT clock_timestamp(),status text NOT NULL CHECK(status IN ('pending','issued','rejected')),reviewer uuid,reason text NOT NULL DEFAULT '',issued timestamptz,credit_no bigint,replacement_no bigint,source_receipt jsonb,PRIMARY KEY(cafe_id,doc),FOREIGN KEY(cafe_id,doc) REFERENCES aldeem_pos_private.tax_print(cafe_id,doc));
CREATE INDEX aldeem_tax_queue ON aldeem_pos_private.tax_change(cafe_id,submitted) WHERE status='pending';
CREATE SEQUENCE aldeem_pos_private.tax_document_number;
CREATE TABLE aldeem_pos_private.tax_tracking_start(started timestamptz NOT NULL);
INSERT INTO aldeem_pos_private.tax_tracking_start VALUES(clock_timestamp());
ALTER TABLE aldeem_pos_private.tax_policy ENABLE ROW LEVEL SECURITY;
ALTER TABLE aldeem_pos_private.tax_direct ENABLE ROW LEVEL SECURITY;
ALTER TABLE aldeem_pos_private.tax_print ENABLE ROW LEVEL SECURITY;
ALTER TABLE aldeem_pos_private.tax_change ENABLE ROW LEVEL SECURITY;
ALTER TABLE aldeem_pos_private.tax_tracking_start ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON aldeem_pos_private.tax_policy,aldeem_pos_private.tax_direct,aldeem_pos_private.tax_print,aldeem_pos_private.tax_change,aldeem_pos_private.tax_tracking_start,aldeem_pos_private.tax_document_number FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.aldeem_cashier_tax(p_cafe uuid,p_op text,p_input jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE role_name text:=aldeem_pos_private.role_for(p_cafe); u uuid:=auth.uid(); pid uuid; did uuid; aid uuid;
 sale aldeem_pos_private.requests; pol aldeem_pos_private.tax_policy; stamp aldeem_pos_private.tax_print; req aldeem_pos_private.tax_change;
 buyer jsonb; receipt jsonb; pair jsonb; direct boolean; deadline timestamptz; issue text:=''; undo text; nr bigint; h integer; pt aldeem_pos_private.points;
BEGIN
 IF p_op IS NULL OR jsonb_typeof(p_input) IS DISTINCT FROM 'object' OR octet_length(p_input::text)>6000 THEN RAISE EXCEPTION 'طلب غير صالح';END IF;
 IF p_op IN ('config','queue','count') THEN PERFORM aldeem_pos_private.settings_gate(p_cafe,'view');
 ELSIF p_op IN ('policy','permission','approve','reject') THEN PERFORM aldeem_pos_private.settings_gate(p_cafe,'update');END IF;
 IF p_op='count' THEN RETURN to_jsonb((SELECT count(*) FROM aldeem_pos_private.tax_change WHERE cafe_id=p_cafe AND status='pending')); END IF;
 IF p_op IN ('config','queue') THEN
  IF p_op='queue' THEN RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id',doc,'number',invoice_no,'actor',actor_name,'buyer',t.buyer,'at',submitted) ORDER BY submitted) FROM aldeem_pos_private.tax_change t WHERE cafe_id=p_cafe AND status='pending'),'[]');END IF;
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
 did:=sale.document_id;pid:=sale.point_id;pt:=aldeem_pos_private.point(p_cafe,pid);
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
 END IF;
 SELECT * INTO req FROM aldeem_pos_private.tax_change WHERE cafe_id=p_cafe AND doc=did;
 IF req.status='issued' THEN pair:=jsonb_build_object('credit','CN-'||req.credit_no,'replacement','TX-'||req.replacement_no,'buyer',req.buyer,'issued',req.issued);END IF;
 IF p_op='file' THEN
  IF req.status IS DISTINCT FROM 'issued' OR coalesce(p_input->>'kind','') NOT IN ('credit','replacement') THEN RAISE insufficient_privilege;END IF;
  receipt:=req.source_receipt||jsonb_build_object('createdAt',req.issued,'number',CASE WHEN p_input->>'kind'='credit' THEN req.credit_no ELSE req.replacement_no END,'localReference','تصحيح بيانات المشتري · الفاتورة الأصلية '||req.invoice_no,'correctionKind',p_input->>'kind');
  IF p_input->>'kind'='replacement' THEN receipt:=receipt||jsonb_build_object('customerName',req.buyer->>'name','customerAddress',req.buyer->>'address','customerTaxNumber',req.buyer->>'vat'); END IF;
  RETURN receipt;
 END IF;
 RETURN jsonb_build_object('documentId',did,'first',stamp.printed,'until',deadline,'allowed',issue='' AND coalesce(req.status,'') NOT IN ('pending','issued'),'reason',issue,'pair',pair,'status',coalesce(req.status,''),'direct',direct,'reviewReason',req.reason);
END $$;
REVOKE ALL ON FUNCTION public.aldeem_cashier_tax(uuid,text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.aldeem_cashier_tax(uuid,text,jsonb) TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
