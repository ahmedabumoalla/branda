-- Khayal Aldeem POS directories (written 2026-11-26 as 20261126201000, never applied): POS customer groups, delivery companies
-- per counter, buyer tax data captured on the sale. Settings gated by «إعدادات نقاط البيع الرئيسية» ticks
BEGIN;

-- POS membership is one optional operational group of an existing bf_party.
-- It does not assign an ERP price list or replace the customer's CRM categories.
CREATE TABLE aldeem_pos_private.customer_groups (
 cafe_id uuid NOT NULL REFERENCES public.cafes(id), id uuid NOT NULL, branch_id uuid, name text NOT NULL CHECK(length(btrim(name)) BETWEEN 1 AND 120),
 active boolean NOT NULL DEFAULT true, revision integer NOT NULL DEFAULT 1 CHECK(revision>0), PRIMARY KEY(cafe_id,id),
 FOREIGN KEY(branch_id,cafe_id) REFERENCES public.branches(id,cafe_id)
);
CREATE UNIQUE INDEX aldeem_pos_group_name ON aldeem_pos_private.customer_groups(cafe_id,coalesce(branch_id,'00000000-0000-0000-0000-000000000000'::uuid),lower(btrim(name)));
CREATE TABLE aldeem_pos_private.customer_group_links (
 cafe_id uuid NOT NULL,party_id uuid NOT NULL,group_id uuid NOT NULL, PRIMARY KEY(cafe_id,party_id),
 FOREIGN KEY(cafe_id,party_id) REFERENCES public.bf_parties(cafe_id,id), FOREIGN KEY(cafe_id,group_id) REFERENCES aldeem_pos_private.customer_groups(cafe_id,id)
);
CREATE TABLE aldeem_pos_private.delivery_companies (
 cafe_id uuid NOT NULL REFERENCES public.cafes(id), id uuid NOT NULL, branch_id uuid, name text NOT NULL CHECK(length(btrim(name)) BETWEEN 1 AND 120),
 phone text NOT NULL DEFAULT '' CHECK(length(phone)<=25),active boolean NOT NULL DEFAULT true, revision integer NOT NULL DEFAULT 1 CHECK(revision>0),
 PRIMARY KEY(cafe_id,id), FOREIGN KEY(branch_id,cafe_id) REFERENCES public.branches(id,cafe_id)
);
CREATE UNIQUE INDEX aldeem_pos_company_name ON aldeem_pos_private.delivery_companies(cafe_id,coalesce(branch_id,'00000000-0000-0000-0000-000000000000'::uuid),lower(btrim(name)));
CREATE TABLE aldeem_pos_private.company_points (
 cafe_id uuid NOT NULL,company_id uuid NOT NULL,point_id uuid NOT NULL, PRIMARY KEY(cafe_id,company_id,point_id),
 FOREIGN KEY(cafe_id,company_id) REFERENCES aldeem_pos_private.delivery_companies(cafe_id,id),
 FOREIGN KEY(cafe_id,point_id) REFERENCES aldeem_pos_private.points(cafe_id,id)
);
ALTER TABLE aldeem_pos_private.company_points ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON aldeem_pos_private.company_points FROM PUBLIC,anon,authenticated,service_role;
CREATE TABLE aldeem_pos_private.directory_requests (
 cafe_id uuid NOT NULL REFERENCES public.cafes(id),request_id uuid NOT NULL,actor uuid NOT NULL REFERENCES auth.users(id),
 action text NOT NULL,input jsonb NOT NULL,result jsonb NOT NULL, PRIMARY KEY(cafe_id,request_id)
);
ALTER TABLE aldeem_pos_private.customer_groups ENABLE ROW LEVEL SECURITY;
ALTER TABLE aldeem_pos_private.customer_group_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE aldeem_pos_private.delivery_companies ENABLE ROW LEVEL SECURITY;
ALTER TABLE aldeem_pos_private.directory_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON aldeem_pos_private.customer_groups,aldeem_pos_private.customer_group_links,aldeem_pos_private.delivery_companies,aldeem_pos_private.directory_requests FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION aldeem_pos_private.directory_customer(c uuid,party uuid,branch uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT jsonb_build_object('id',p.id,'name',p.name,'phone',coalesce(p.phone,''),'code',coalesce(profile.code,p.details->>'customerCode',''),'taxNumber',coalesce(p.tax_number,''),'legalName',coalesce(p.details->>'legalName',''),
  'street',coalesce(p.details->>'street',''),'city',coalesce(p.details->>'city',''),'groupId',g.id,'groupName',g.name,
  'address',concat_ws(' ',nullif(p.details->>'buildingNumber',''),nullif(p.details->>'street',''),nullif(p.details->>'district',''),nullif(p.details->>'city',''),
   nullif(p.details->>'postalCode',''),nullif(p.details->>'country','')),
  'revision',md5(jsonb_build_array(p.name,p.tax_number,p.details->>'legalName',p.details->>'city',p.details->>'street',l.group_id)::text))
 FROM public.bf_parties p LEFT JOIN public.erp_customer_profiles profile ON profile.cafe_id=p.cafe_id AND profile.id=p.id
 LEFT JOIN aldeem_pos_private.customer_group_links l ON l.cafe_id=p.cafe_id AND l.party_id=p.id
 LEFT JOIN aldeem_pos_private.customer_groups g ON g.cafe_id=l.cafe_id AND g.id=l.group_id AND
  (branch IS NULL OR g.active AND (g.branch_id IS NULL OR g.branch_id=branch))
 WHERE p.cafe_id=c AND p.id=party AND p.kind='customer' AND p.active
  AND (branch IS NULL OR erp_branch_private.allowed_resource(c,branch,'customer',p.id))
$$;

CREATE FUNCTION public.aldeem_pos_directories_read(p_cafe uuid,p_search text DEFAULT '',p_party uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE term text:=btrim(coalesce(p_search,''));
BEGIN
 PERFORM aldeem_pos_private.settings_gate(p_cafe,'view');
 IF length(term)>150 THEN RAISE EXCEPTION 'اختصر عبارة البحث';END IF;
 RETURN jsonb_build_object(
  'branches',coalesce((SELECT jsonb_agg(jsonb_build_object('id',id,'name',name) ORDER BY name,id) FROM public.branches WHERE cafe_id=p_cafe AND erp_branch_private.branch_allowed(p_cafe,id)),'[]'),
  'points',coalesce((SELECT jsonb_agg(jsonb_build_object('id',id,'name',name,'branchId',branch_id) ORDER BY name,id) FROM aldeem_pos_private.points WHERE cafe_id=p_cafe AND erp_branch_private.branch_allowed(p_cafe,branch_id)),'[]'),
  'groups',coalesce((SELECT jsonb_agg(jsonb_build_object('id',id,'name',name,'branchId',branch_id,'active',active,'revision',revision) ORDER BY name,id) FROM aldeem_pos_private.customer_groups
   WHERE cafe_id=p_cafe AND (branch_id IS NULL OR erp_branch_private.branch_allowed(p_cafe,branch_id))),'[]'),
  'companies',coalesce((SELECT jsonb_agg(jsonb_build_object('id',id,'name',name,'phone',phone,'branchId',branch_id,'active',active,'revision',revision,
   'pointIds',coalesce((SELECT jsonb_agg(s.point_id ORDER BY s.point_id) FROM aldeem_pos_private.company_points s WHERE s.cafe_id=p_cafe AND s.company_id=co.id),'[]')) ORDER BY name,id) FROM aldeem_pos_private.delivery_companies co
   WHERE cafe_id=p_cafe AND (branch_id IS NULL OR erp_branch_private.branch_allowed(p_cafe,branch_id))),'[]'),
  'customers',coalesce((SELECT jsonb_agg(aldeem_pos_private.directory_customer(p_cafe,x.id) ORDER BY x.name,x.id) FROM
   (SELECT p.id,p.name FROM public.bf_parties p LEFT JOIN public.erp_customer_profiles profile ON profile.cafe_id=p.cafe_id AND profile.id=p.id WHERE p.cafe_id=p_cafe AND p.kind='customer' AND p.active AND
    (CASE WHEN p_party IS NOT NULL THEN p.id=p_party ELSE term='' OR strpos(lower(p.name),lower(term))>0 OR strpos(p.phone,term)>0 OR strpos(p.tax_number,term)>0 OR strpos(lower(p.details->>'legalName'),lower(term))>0
    OR strpos(lower(profile.code),lower(term))>0 OR strpos(lower(p.details->>'customerCode'),lower(term))>0 OR strpos(profile.payload->>'barcode',term)>0 OR strpos(p.details->>'customerBarcode',term)>0 OR strpos(p.details->>'barcode',term)>0 OR p.id::text=term END)
    ORDER BY p.name,p.id LIMIT 40)x),'[]'));
END $$;

CREATE FUNCTION public.aldeem_pos_directories_save(p_cafe uuid,p_action text,p_input jsonb,p_request uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE original aldeem_pos_private.directory_requests; target uuid; branch uuid; gid uuid; before jsonb; applied jsonb; rev int; expected int;
 group_row aldeem_pos_private.customer_groups; company_row aldeem_pos_private.delivery_companies;
 name_value text;phone_value text;point_ids uuid[];active_value boolean; vat text; legal text; street_value text; city_value text;
BEGIN
 PERFORM aldeem_pos_private.settings_gate(p_cafe,'update');
 IF p_request IS NULL OR coalesce(p_action,'') NOT IN ('group','company','customer') OR jsonb_typeof(p_input) IS DISTINCT FROM 'object' OR octet_length(p_input::text)>10000 THEN RAISE EXCEPTION 'طلب غير صالح';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_cafe::text,60412));
 SELECT * INTO original FROM aldeem_pos_private.directory_requests WHERE cafe_id=p_cafe AND request_id=p_request;
 IF FOUND THEN
  IF original.actor<>auth.uid() OR original.action<>p_action OR original.input<>p_input THEN RAISE EXCEPTION 'معرف العملية مستخدم لبيانات أخرى';END IF;
  RETURN original.result;
 END IF;
 target:=(p_input->>'id')::uuid;
 IF target IS NULL THEN RAISE EXCEPTION 'السجل غير متاح';END IF;
 IF p_action='customer' THEN
  PERFORM 1 FROM public.bf_parties WHERE cafe_id=p_cafe AND id=target AND kind='customer' AND active FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'اختر عميلًا مسجلًا في حساب الأديم';END IF;
  before:=aldeem_pos_private.directory_customer(p_cafe,target);
  IF p_input->>'revision' IS DISTINCT FROM before->>'revision' THEN RAISE EXCEPTION 'تغير ملف العميل أعد فتحه' USING ERRCODE='40001';END IF;
  IF NOT(p_input ?& ARRAY['groupId','taxNumber','legalName','street','city']) OR EXISTS(SELECT FROM unnest(ARRAY['taxNumber','legalName','street','city']) k WHERE jsonb_typeof(p_input->k) IS DISTINCT FROM 'string') THEN RAISE EXCEPTION 'بيانات العميل غير مكتملة';END IF;
  vat:=btrim(p_input->>'taxNumber');legal:=btrim(p_input->>'legalName');street_value:=btrim(p_input->>'street');city_value:=btrim(p_input->>'city');
  gid:=nullif(p_input->>'groupId','')::uuid;
  IF gid IS NOT NULL AND gid IS DISTINCT FROM nullif(before->>'groupId','')::uuid THEN
   SELECT * INTO group_row FROM aldeem_pos_private.customer_groups WHERE cafe_id=p_cafe AND id=gid AND active;
   IF NOT FOUND OR group_row.branch_id IS NOT NULL AND (NOT erp_branch_private.branch_allowed(p_cafe,group_row.branch_id) OR NOT erp_branch_private.allowed_resource(p_cafe,group_row.branch_id,'customer',target)) THEN
    RAISE EXCEPTION 'المجموعة غير متاحة لهذا العميل';
   END IF;
  END IF;
  IF ROW(vat,legal,street_value,city_value) IS DISTINCT FROM ROW(before->>'taxNumber',before->>'legalName',before->>'street',before->>'city') THEN
   IF length(legal)>150 OR length(street_value)>200 OR length(city_value)>100 OR
      (vat<>'' AND (vat !~ '^3[0-9]{13}3$' OR legal='' OR street_value='' OR city_value='')) THEN
    RAISE EXCEPTION 'راجع الرقم الضريبي والاسم القانوني والشارع والمدينة';
   END IF;
   -- These are the existing canonical buyer fields. Do not pass unrelated/legacy
   -- party attributes back through a whole-record replacement.
   UPDATE public.bf_parties SET tax_number=vat, details=coalesce(details,'{}')||jsonb_build_object('legalName',legal,'street',street_value,'city',city_value)
    WHERE cafe_id=p_cafe AND id=target AND kind='customer';
  END IF;
  IF gid IS NULL THEN DELETE FROM aldeem_pos_private.customer_group_links WHERE cafe_id=p_cafe AND party_id=target;
  ELSE INSERT INTO aldeem_pos_private.customer_group_links VALUES(p_cafe,target,gid) ON CONFLICT(cafe_id,party_id) DO UPDATE SET group_id=excluded.group_id;
  END IF;
  applied:=jsonb_build_object('id',target,'revision',aldeem_pos_private.directory_customer(p_cafe,target)->>'revision');
 ELSE
  branch:=nullif(p_input->>'branchId','')::uuid;
  IF branch IS NOT NULL AND NOT erp_branch_private.branch_allowed(p_cafe,branch) THEN RAISE insufficient_privilege;END IF;
  IF jsonb_typeof(p_input->'active') IS DISTINCT FROM 'boolean' OR jsonb_typeof(p_input->'revision') IS DISTINCT FROM 'number'
    OR jsonb_typeof(p_input->'name') IS DISTINCT FROM 'string' THEN RAISE EXCEPTION 'أكمل بيانات التعريف';END IF;
  expected:=(p_input->>'revision')::int;name_value:=btrim(p_input->>'name');active_value:=(p_input->>'active')::boolean;
  IF length(name_value) NOT BETWEEN 1 AND 120 THEN RAISE EXCEPTION 'راجع اسم التعريف';END IF;
  IF p_action='group' THEN
   SELECT * INTO group_row FROM aldeem_pos_private.customer_groups WHERE cafe_id=p_cafe AND id=target FOR UPDATE;rev:=coalesce(group_row.revision,0);
   IF group_row.branch_id IS NOT NULL AND NOT erp_branch_private.branch_allowed(p_cafe,group_row.branch_id) THEN RAISE insufficient_privilege;END IF;
   IF rev<>expected THEN RAISE EXCEPTION 'تغيرت المجموعة أعد تحميلها' USING ERRCODE='40001';END IF;
   INSERT INTO aldeem_pos_private.customer_groups(cafe_id,id,branch_id,name,active,revision) VALUES(p_cafe,target,branch,name_value,active_value,rev+1)
    ON CONFLICT(cafe_id,id) DO UPDATE SET branch_id=excluded.branch_id,name=excluded.name,active=excluded.active,revision=excluded.revision;
  ELSE
   SELECT * INTO company_row FROM aldeem_pos_private.delivery_companies WHERE cafe_id=p_cafe AND id=target FOR UPDATE;rev:=coalesce(company_row.revision,0);
   IF company_row.branch_id IS NOT NULL AND NOT erp_branch_private.branch_allowed(p_cafe,company_row.branch_id) THEN RAISE insufficient_privilege;END IF;
   IF rev<>expected THEN RAISE EXCEPTION 'تغيرت شركة التوصيل أعد تحميلها' USING ERRCODE='40001';END IF;
   phone_value:=btrim(coalesce(p_input->>'phone',''));
   IF phone_value<>'' AND (length(phone_value)>25 OR phone_value !~ '^[+0-9() -]+$' OR length(regexp_replace(phone_value,'[^0-9]','','g')) NOT BETWEEN 6 AND 15) THEN RAISE EXCEPTION 'راجع رقم هاتف شركة التوصيل';END IF;
   IF jsonb_typeof(coalesce(p_input->'pointIds','[]')) IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'راجع قائمة الكاونترات';END IF;
   SELECT coalesce(array_agg(DISTINCT v::uuid),'{}'::uuid[]) INTO point_ids FROM jsonb_array_elements_text(coalesce(p_input->'pointIds','[]')) v;
   IF EXISTS(SELECT FROM unnest(point_ids) k LEFT JOIN aldeem_pos_private.points p ON p.cafe_id=p_cafe AND p.id=k
     WHERE p.id IS NULL OR branch IS NOT NULL AND p.branch_id<>branch OR NOT erp_branch_private.branch_allowed(p_cafe,p.branch_id)) THEN RAISE EXCEPTION 'كاونتر غير متاح في نطاق الشركة';END IF;
   INSERT INTO aldeem_pos_private.delivery_companies(cafe_id,id,branch_id,name,phone,active,revision) VALUES(p_cafe,target,branch,name_value,phone_value,active_value,rev+1)
    ON CONFLICT(cafe_id,id) DO UPDATE SET branch_id=excluded.branch_id,name=excluded.name,phone=excluded.phone,active=excluded.active,revision=excluded.revision;
   DELETE FROM aldeem_pos_private.company_points WHERE cafe_id=p_cafe AND company_id=target;
   INSERT INTO aldeem_pos_private.company_points SELECT p_cafe,target,k FROM unnest(point_ids) k;
  END IF;
  applied:=jsonb_build_object('id',target,'revision',rev+1);
 END IF;
 INSERT INTO aldeem_pos_private.directory_requests VALUES(p_cafe,p_request,auth.uid(),p_action,p_input,applied);
 RETURN applied;
END $$;

CREATE FUNCTION public.aldeem_pos_directories_checkout(p_cafe uuid,p_point uuid,p_party uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE p aldeem_pos_private.points; buyer jsonb; companies jsonb; token text;
BEGIN
 p:=aldeem_pos_private.point(p_cafe,p_point);
 IF NOT p.enabled THEN RAISE EXCEPTION 'الكاونتر غير متاح';END IF;
 IF p_party IS NOT NULL THEN
  buyer:=aldeem_pos_private.directory_customer(p_cafe,p_party,p.branch_id)-'revision';
  IF buyer IS NULL THEN RAISE insufficient_privilege;END IF;
 END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',c.id,'name',c.name,'phone',c.phone) ORDER BY c.name,c.id),'[]') INTO companies
 FROM aldeem_pos_private.delivery_companies c
 WHERE c.cafe_id=p_cafe AND c.active AND (c.branch_id IS NULL OR c.branch_id=p.branch_id)
 AND coalesce((SELECT delivery_enabled FROM aldeem_pos_private.counter_bindings WHERE cafe_id=p_cafe AND point_id=p_point),true)
 AND (NOT EXISTS(SELECT FROM aldeem_pos_private.company_points scope WHERE scope.cafe_id=c.cafe_id AND scope.company_id=c.id)
 OR EXISTS(SELECT FROM aldeem_pos_private.company_points scope WHERE scope.cafe_id=c.cafe_id AND scope.company_id=c.id AND scope.point_id=p.id));
 token:=md5(jsonb_build_array(p_cafe,p_point,buyer,companies)::text);
 RETURN jsonb_build_object('companies',companies,'customer',buyer,'revision',token,'directoryRevision',token);
END $$;

CREATE FUNCTION aldeem_pos_private.sale_directory(c uuid,point uuid,payload jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path='' AS $$
DECLARE snapshot jsonb; company jsonb; company_id uuid:=nullif(payload->>'deliveryCompanyId','')::uuid;
BEGIN
 snapshot:=public.aldeem_pos_directories_checkout(c,point,nullif(payload->>'partyId','')::uuid);
 IF nullif(payload->>'directoryRevision','') IS NOT NULL AND payload->>'directoryRevision'<>snapshot->>'revision' THEN
  RAISE EXCEPTION 'تغيرت بيانات العميل أو شركات التوصيل راجع الاختيار وأعد المحاولة' USING ERRCODE='40001';
 END IF;
 IF company_id IS NOT NULL THEN
  SELECT x INTO company FROM jsonb_array_elements(snapshot->'companies') x WHERE x->>'id'=company_id::text;
  IF company IS NULL THEN RAISE EXCEPTION 'شركة التوصيل غير متاحة لهذا الكاونتر';END IF;
 END IF;
 RETURN jsonb_build_object('company',company,'customer',snapshot->'customer');
END $$;

-- Keep the original sale idempotency gate and write fiscal metadata in the same
-- transaction. Printing and activity use these snapshots even after edits.
DO $patch$
DECLARE src text:=pg_get_functiondef('public.aldeem_pos_execute(uuid,text,jsonb,uuid)'::regprocedure);
 needle text:='UPDATE aldeem_pos_private.requests SET result=result,document_id=(result->>''id'')::uuid';
BEGIN
 IF strpos(src,needle)=0 OR strpos(src,'DECLARE promo jsonb;')=0 OR strpos(src,'IF pts>0 AND public.normalize_customer_phone(customer.phone)')=0
   OR strpos(src,'erp_branch_private.allowed_resource(c,p.branch_id,''customer'',id);IF NOT FOUND')=0 THEN RAISE EXCEPTION 'Review original Aldeem sale write';END IF;
 src:=replace(src,'DECLARE promo jsonb;','DECLARE directory_snapshot jsonb; promo jsonb;');
 src:=replace(src,'erp_branch_private.allowed_resource(c,p.branch_id,''customer'',id);IF NOT FOUND','erp_branch_private.allowed_resource(c,p.branch_id,''customer'',id) FOR SHARE;IF NOT FOUND');
 src:=replace(src,'IF pts>0 AND public.normalize_customer_phone(customer.phone)','directory_snapshot:=aldeem_pos_private.sale_directory(c,p.id,p_payload); IF pts>0 AND public.normalize_customer_phone(customer.phone)');
 EXECUTE replace(src,needle,$capture$
  result:=result||jsonb_build_object('directory',directory_snapshot);
  INSERT INTO public.bf_invoice_management AS im(cafe_id,document_id,metadata)
   VALUES(c,(result->>'id')::uuid,jsonb_build_object('posDirectory',result->'directory')||
    CASE WHEN jsonb_typeof(result#>'{directory,customer}')='object' THEN jsonb_build_object('customer',jsonb_build_object(
    'id',result#>'{directory,customer,id}','name',coalesce(nullif(result#>>'{directory,customer,legalName}',''),result#>>'{directory,customer,name}'),
    'tax_number',result#>'{directory,customer,taxNumber}','address',result#>'{directory,customer,address}','phone',result#>'{directory,customer,phone}')) ELSE '{}'::jsonb END)
   ON CONFLICT ON CONSTRAINT bf_invoice_management_pkey DO UPDATE SET metadata=im.metadata||excluded.metadata||
    CASE WHEN excluded.metadata?'customer' THEN jsonb_build_object('customer',coalesce(im.metadata->'customer','{}')|| (excluded.metadata->'customer')) ELSE '{}'::jsonb END;
 $capture$||needle);
END $patch$;

DO $patch$
DECLARE src text:=pg_get_functiondef('public.aldeem_sales_invoice_receipt(uuid,uuid)'::regprocedure); needle text:='RETURN receipt;';
BEGIN
 IF strpos(src,needle)=0 THEN RAISE EXCEPTION 'Review original Aldeem receipt';END IF;
 EXECUTE replace(src,needle,$printed$
  DECLARE buyer jsonb;
  BEGIN
   SELECT r.result#>'{directory,customer}' INTO buyer FROM aldeem_pos_private.requests r WHERE r.cafe_id=p_cafe_id AND r.document_id=p_id AND r.action='sale';
   IF jsonb_typeof(buyer)='object' THEN
    receipt:=receipt||jsonb_build_object('customerName',coalesce(nullif(buyer->>'legalName',''),buyer->>'name'),
     'customerTaxNumber',coalesce(buyer->>'taxNumber',''),'customerAddress',coalesce(buyer->>'address',''));
   END IF;
  END;
  RETURN receipt;
 $printed$);
END $patch$;
CREATE INDEX aldeem_pos_sale_document ON aldeem_pos_private.requests(cafe_id,document_id) WHERE action='sale' AND document_id IS NOT NULL;

DO $patch$
DECLARE src text:=pg_get_functiondef('public.aldeem_pos_activity(uuid,uuid,boolean,integer)'::regprocedure);
 first_cols text:='party.name customer, acc.name account'; refund_cols text:='NULL::text,party.name,acc.name';
 customer_col text:=$field$coalesce(nullif(r.result#>>'{directory,customer,legalName}',''),r.result#>>'{directory,customer,name}',party.name)$field$;
BEGIN
 IF strpos(src,first_cols)=0 OR strpos(src,refund_cols)=0 THEN RAISE EXCEPTION 'Review original Aldeem activity columns';END IF;
 src:=replace(src,first_cols,customer_col||' customer, acc.name account,r.result->''directory'' AS directory');
 EXECUTE replace(src,refund_cols,'NULL::text,'||customer_col||',acc.name,r.result->''directory''');
END $patch$;

REVOKE ALL ON FUNCTION aldeem_pos_private.directory_customer(uuid,uuid,uuid),aldeem_pos_private.sale_directory(uuid,uuid,jsonb),
 public.aldeem_pos_directories_read(uuid,text,uuid),public.aldeem_pos_directories_save(uuid,text,jsonb,uuid),public.aldeem_pos_directories_checkout(uuid,uuid,uuid)
 FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.aldeem_pos_directories_read(uuid,text,uuid),public.aldeem_pos_directories_save(uuid,text,jsonb,uuid),
 public.aldeem_pos_directories_checkout(uuid,uuid,uuid) TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
