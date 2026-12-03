-- Khayal Aldeem POS operations (written 2026-11-26 as 20261126192000, never applied): counter bindings, point sellers from the
-- account's employees by employee ID, bank networks, counter activity. Installed on today's cashier; settings gated by ticks
BEGIN;
-- POS settings belong to whoever holds «إعدادات نقاط البيع الرئيسية» ticks (view to read, update to change) or the owner.
-- A manager role alone no longer opens them. Settings reach any point in the viewer's branch scope, not only their own.
CREATE OR REPLACE FUNCTION aldeem_pos_private.role_for(c uuid) RETURNS text LANGUAGE plpgsql STABLE SET search_path TO ''
AS $function$
DECLARE r text;
BEGIN
  r := brand_finance_private.role_for(c);
  IF auth.uid() IS NULL OR r IS NULL OR r NOT IN ('owner', 'manager', 'cashier') OR NOT EXISTS (SELECT 1 FROM public.cafes WHERE id = c AND slug = 'khayal-aldeem')
    THEN RAISE EXCEPTION 'نقطة البيع غير متاحة لهذا الحساب' USING ERRCODE = '42501'; END IF;
  IF r <> 'owner' AND EXISTS (SELECT 1 FROM public.erp_hr_employees e WHERE e.cafe_id = c AND e.user_id = auth.uid())
    AND NOT EXISTS (SELECT 1 FROM public.erp_hr_employees e CROSS JOIN LATERAL aldeem_people_private.employee_actions(e.id) t
      WHERE e.cafe_id = c AND e.user_id = auth.uid() AND e.active AND t.action = 'view'
        AND t.section IN ('branch-pos-management', 'pos-active-shifts', 'pos-price-management', 'pos-main-settings'))
    THEN RAISE EXCEPTION 'نقطة البيع ليست ضمن الصفحات المحددة لك' USING ERRCODE = '42501'; END IF;
  RETURN r;
END $function$;

CREATE FUNCTION aldeem_pos_private.settings_gate(c uuid, p_action text) RETURNS void LANGUAGE plpgsql STABLE SET search_path TO ''
AS $function$
BEGIN
  PERFORM aldeem_pos_private.role_for(c);
  IF NOT (EXISTS (SELECT 1 FROM public.cafes WHERE id = c AND owner_user_id = auth.uid()) OR aldeem_pack_private.ticked(c, 'pos-main-settings', p_action))
    THEN RAISE EXCEPTION 'إعدادات نقاط البيع ليست ضمن صلاحياتك' USING ERRCODE = '42501'; END IF;
END $function$;

CREATE FUNCTION aldeem_pos_private.settings_point(c uuid, p_point uuid, p_action text) RETURNS aldeem_pos_private.points LANGUAGE plpgsql STABLE SET search_path TO ''
AS $function$
DECLARE x aldeem_pos_private.points;
BEGIN
  PERFORM aldeem_pos_private.settings_gate(c, p_action);
  SELECT * INTO x FROM aldeem_pos_private.points WHERE cafe_id = c AND id = p_point;
  IF x.id IS NULL OR NOT erp_branch_private.branch_allowed(c, x.branch_id) THEN RAISE EXCEPTION 'نقطة البيع غير متاحة' USING ERRCODE = '42501'; END IF;
  RETURN x;
END $function$;
REVOKE ALL ON FUNCTION aldeem_pos_private.settings_gate(uuid, text), aldeem_pos_private.settings_point(uuid, uuid, text) FROM PUBLIC, anon, authenticated, service_role;


CREATE TABLE aldeem_pos_private.counter_bindings (
 cafe_id uuid NOT NULL, point_id uuid NOT NULL, counter_id uuid NOT NULL, number text NOT NULL CHECK (length(number) BETWEEN 1 AND 16),
 name text NOT NULL CHECK (length(name) BETWEEN 1 AND 240), branch_id uuid NOT NULL, delivery_enabled boolean NOT NULL DEFAULT true,
 PRIMARY KEY(cafe_id,point_id), UNIQUE(cafe_id,counter_id), UNIQUE(cafe_id,number),
 FOREIGN KEY(cafe_id,point_id) REFERENCES aldeem_pos_private.points(cafe_id,id),
 FOREIGN KEY(branch_id,cafe_id) REFERENCES public.branches(id,cafe_id)
);
CREATE TABLE aldeem_pos_private.point_sellers (
 cafe_id uuid NOT NULL, point_id uuid NOT NULL, employee_id uuid NOT NULL,
 PRIMARY KEY(cafe_id,point_id,employee_id),
 FOREIGN KEY(cafe_id,point_id) REFERENCES aldeem_pos_private.points(cafe_id,id),
 FOREIGN KEY(cafe_id,employee_id) REFERENCES public.erp_hr_employees(cafe_id,id)
);
CREATE TABLE aldeem_pos_private.terminals (
 id uuid PRIMARY KEY, cafe_id uuid NOT NULL, point_id uuid NOT NULL, name text NOT NULL CHECK(length(name) BETWEEN 1 AND 100),
 bank text NOT NULL CHECK(length(bank) BETWEEN 1 AND 100), account_id uuid NOT NULL, active boolean NOT NULL,
 UNIQUE(cafe_id,point_id,name), FOREIGN KEY(cafe_id,point_id) REFERENCES aldeem_pos_private.points(cafe_id,id),
 FOREIGN KEY(cafe_id,account_id) REFERENCES public.bf_accounts(cafe_id,id)
);
ALTER TABLE aldeem_pos_private.counter_bindings ENABLE ROW LEVEL SECURITY;
ALTER TABLE aldeem_pos_private.point_sellers ENABLE ROW LEVEL SECURITY;
ALTER TABLE aldeem_pos_private.terminals ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON aldeem_pos_private.counter_bindings,aldeem_pos_private.point_sellers,aldeem_pos_private.terminals FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION aldeem_pos_private.assigned(c uuid,p uuid,b uuid) RETURNS boolean LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT EXISTS(SELECT FROM aldeem_pos_private.point_sellers s JOIN public.erp_hr_employees e ON e.cafe_id=s.cafe_id AND e.id=s.employee_id
 WHERE s.cafe_id=c AND s.point_id=p AND e.user_id=auth.uid() AND e.active AND (e.branch_id IS NULL OR e.branch_id=b))
$$;

CREATE FUNCTION aldeem_pos_private.bank_allowed(c uuid,b uuid,a uuid) RETURNS boolean LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT EXISTS(SELECT FROM public.bf_accounts x WHERE x.cafe_id=c AND x.id=a AND x.kind IN ('bank','pos') AND x.active
 AND coalesce(to_jsonb(x)->>'is_group','false')<>'true' AND coalesce(to_jsonb(x)->>'frozen','false')<>'true'
 AND erp_branch_private.allowed_resource(c,b,'account',a))
$$;

CREATE FUNCTION aldeem_pos_private.options(c uuid,p aldeem_pos_private.points) RETURNS jsonb LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT jsonb_build_object(
 'sellers',coalesce((SELECT jsonb_agg(jsonb_build_object('id',e.id,'name',concat_ws(' ',e.first_name,e.last_name),'userId',e.user_id) ORDER BY e.first_name,e.id)
 FROM aldeem_pos_private.point_sellers s JOIN public.erp_hr_employees e ON e.cafe_id=s.cafe_id AND e.id=s.employee_id
 WHERE s.cafe_id=c AND s.point_id=p.id AND e.active AND (e.branch_id IS NULL OR e.branch_id=p.branch_id)),'[]'),
 'sellerRequired',EXISTS(SELECT FROM aldeem_pos_private.point_sellers s WHERE s.cafe_id=c AND s.point_id=p.id),
 'networkRequired',EXISTS(SELECT FROM aldeem_pos_private.terminals t WHERE t.cafe_id=c AND t.point_id=p.id),
 'networks',coalesce((SELECT jsonb_agg(jsonb_build_object('id',t.id,'name',t.name,'bank',t.bank) ORDER BY t.name)
 FROM aldeem_pos_private.terminals t WHERE t.cafe_id=c AND t.point_id=p.id AND t.active AND aldeem_pos_private.bank_allowed(c,p.branch_id,t.account_id)),'[]'))
$$;

CREATE FUNCTION aldeem_pos_private.tender_account(c uuid,p aldeem_pos_private.points,body jsonb) RETURNS uuid LANGUAGE plpgsql STABLE SET search_path='' AS $$
DECLARE aid uuid; eid uuid:=(body->>'sellerId')::uuid; tid uuid:=(body->>'networkId')::uuid;
BEGIN
 IF eid IS NOT NULL OR EXISTS(SELECT FROM aldeem_pos_private.point_sellers s WHERE s.cafe_id=c AND s.point_id=p.id) THEN
  IF NOT EXISTS(SELECT FROM aldeem_pos_private.point_sellers s JOIN public.erp_hr_employees e ON e.cafe_id=s.cafe_id AND e.id=s.employee_id
    WHERE s.cafe_id=c AND s.point_id=p.id AND e.id=eid AND e.active AND (e.branch_id IS NULL OR e.branch_id=p.branch_id))
   THEN RAISE EXCEPTION 'اختر بائعًا مسجلًا ومرتبطًا بهذا الكاونتر'; END IF;
 END IF;
 IF body->>'method'='cash' THEN
  IF tid IS NOT NULL THEN RAISE EXCEPTION 'الشبكة مخصصة للدفع بالبطاقة'; END IF;
  RETURN p.cash_account_id;
 END IF;
 IF tid IS NULL AND NOT EXISTS(SELECT FROM aldeem_pos_private.terminals t WHERE t.cafe_id=c AND t.point_id=p.id) THEN RETURN p.card_account_id; END IF;
 SELECT account_id INTO aid FROM aldeem_pos_private.terminals t WHERE t.cafe_id=c AND t.point_id=p.id AND t.id=tid AND t.active;
 IF aid IS NULL OR NOT aldeem_pos_private.bank_allowed(c,p.branch_id,aid) THEN RAISE EXCEPTION 'اختر شبكة بنكية مفعلة لهذا الكاونتر'; END IF;
 RETURN aid;
END $$;

DO $patch$
DECLARE src text; needle text;
BEGIN
 src:=pg_get_functiondef('aldeem_pos_private.point(uuid,uuid)'::regprocedure);
 needle:='x.employee_id<>auth.uid()';
 IF strpos(src,needle)=0 THEN RAISE EXCEPTION 'Unexpected POS point access'; END IF;
 EXECUTE replace(src,needle,needle||' AND NOT aldeem_pos_private.assigned(c,x.id,x.branch_id)');
 src:=pg_get_functiondef('public.aldeem_pos_read(uuid,uuid,text)'::regprocedure);
 needle:='OR x.employee_id=auth.uid()';
 IF strpos(src,needle)=0 OR strpos(src,'''cashBalance'',')=0 THEN RAISE EXCEPTION 'Unexpected POS reader'; END IF;
 src:=replace(src,needle,needle||' OR aldeem_pos_private.assigned(c,x.id,x.branch_id)');
 EXECUTE replace(src,'''cashBalance'',','''operations'',aldeem_pos_private.options(c,p),''cashBalance'',');
 src:=pg_get_functiondef('public.aldeem_pos_execute(uuid,text,jsonb,uuid)'::regprocedure);
 needle:='CASE WHEN p_payload->>''method''=''cash'' THEN p.cash_account_id ELSE p.card_account_id END';
 IF strpos(src,needle)=0 THEN RAISE EXCEPTION 'Unexpected POS collection account'; END IF;
 EXECUTE replace(src,needle,'aldeem_pos_private.tender_account(c,p,p_payload)');
END $patch$;

CREATE FUNCTION public.aldeem_pos_operations_read(p_cafe uuid,p_point uuid) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE p aldeem_pos_private.points;
BEGIN
 p:=aldeem_pos_private.settings_point(p_cafe,p_point,'view');
 RETURN jsonb_build_object('revision',p.revision,
 'counter',(SELECT jsonb_build_object('id',counter_id,'number',number,'name',name,'center',branch_id,'deliveryEnabled',delivery_enabled) FROM aldeem_pos_private.counter_bindings WHERE cafe_id=p_cafe AND point_id=p.id),
 'employees',coalesce((SELECT jsonb_agg(jsonb_build_object('id',e.id,'name',concat_ws(' ',e.first_name,e.last_name),'code',e.code) ORDER BY e.first_name,e.id)
 FROM public.erp_hr_employees e WHERE e.cafe_id=p_cafe AND e.active AND (e.branch_id IS NULL OR e.branch_id=p.branch_id)),'[]'),
 'assigned',coalesce((SELECT jsonb_agg(s.employee_id) FROM aldeem_pos_private.point_sellers s JOIN public.erp_hr_employees e ON e.cafe_id=s.cafe_id AND e.id=s.employee_id
 WHERE s.cafe_id=p_cafe AND s.point_id=p.id AND e.active AND (e.branch_id IS NULL OR e.branch_id=p.branch_id)),'[]'),
 'networks',coalesce((SELECT jsonb_agg(jsonb_build_object('id',id,'name',name,'bank',bank,'accountId',account_id,'active',active) ORDER BY name) FROM aldeem_pos_private.terminals WHERE cafe_id=p_cafe AND point_id=p.id),'[]'),
 'accounts',coalesce((SELECT jsonb_agg(jsonb_build_object('id',id,'name',name) ORDER BY name) FROM public.bf_accounts a
 WHERE a.cafe_id=p_cafe AND aldeem_pos_private.bank_allowed(p_cafe,p.branch_id,a.id)),'[]'));
END $$;

CREATE FUNCTION public.aldeem_pos_operations_save(p_cafe uuid,p_point uuid,p_revision integer,p_action text,p_data jsonb,p_request uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE p aldeem_pos_private.points; old aldeem_pos_private.requests; binding jsonb:=p_data->'counter'; eid uuid; result jsonb; a text:='settings_'||p_action;
BEGIN
 PERFORM aldeem_pos_private.settings_gate(p_cafe,'update');
 PERFORM pg_advisory_xact_lock(hashtextextended(p_cafe::text,60412));
 p:=aldeem_pos_private.settings_point(p_cafe,p_point,'update');
 IF p_request IS NULL OR p_action IS NULL OR p_action NOT IN('sellers','network') OR jsonb_typeof(p_data) IS DISTINCT FROM 'object' OR octet_length(p_data::text)>64000 THEN RAISE EXCEPTION 'راجع بيانات الإعداد'; END IF;
 SELECT * INTO old FROM aldeem_pos_private.requests WHERE cafe_id=p_cafe AND request_id=p_request;
 IF FOUND THEN
  IF old.actor<>auth.uid() OR old.point_id<>p_point OR old.action<>a OR old.payload<>p_data THEN RAISE EXCEPTION 'تعارض في معرف الحفظ'; END IF;
  RETURN old.result;
 END IF;
 IF p_revision IS DISTINCT FROM p.revision THEN RAISE EXCEPTION 'تغيرت إعدادات الكاونتر حدّث البيانات قبل الحفظ'; END IF;
 IF p_action='sellers' THEN
  IF jsonb_typeof(p_data->'employees') IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'اختر الموظفين'; END IF;
  DELETE FROM aldeem_pos_private.point_sellers WHERE cafe_id=p_cafe AND point_id=p.id;
  FOR eid IN SELECT DISTINCT value::uuid FROM jsonb_array_elements_text(p_data->'employees') LOOP
   IF NOT EXISTS(SELECT FROM public.erp_hr_employees e WHERE e.cafe_id=p_cafe AND e.id=eid AND e.active AND (e.branch_id IS NULL OR e.branch_id=p.branch_id)) THEN RAISE EXCEPTION 'الموظف غير متاح لهذا الفرع'; END IF;
   INSERT INTO aldeem_pos_private.point_sellers VALUES(p_cafe,p.id,eid);
  END LOOP;
  DELETE FROM aldeem_pos_private.counter_bindings WHERE cafe_id=p_cafe AND point_id=p.id;
  IF binding IS NOT NULL AND binding<>'null'::jsonb THEN
   IF (binding->>'center')::uuid IS DISTINCT FROM p.branch_id THEN RAISE EXCEPTION 'اختر كاونترًا تابعًا لفرع النقطة'; END IF;
   INSERT INTO aldeem_pos_private.counter_bindings VALUES(p_cafe,p.id,(binding->>'id')::uuid,btrim(binding->>'number'),btrim(binding->>'name'),p.branch_id,coalesce((binding->>'deliveryEnabled')::boolean,true));
  END IF;
 ELSE
  IF NOT aldeem_pos_private.bank_allowed(p_cafe,p.branch_id,(p_data->>'accountId')::uuid) THEN RAISE EXCEPTION 'اختر حساب شبكة أو بنك متاحًا للفرع'; END IF;
  INSERT INTO aldeem_pos_private.terminals AS t VALUES((p_data->>'id')::uuid,p_cafe,p.id,btrim(p_data->>'name'),btrim(p_data->>'bank'),(p_data->>'accountId')::uuid,(p_data->>'active')::boolean)
  ON CONFLICT(id) DO UPDATE SET name=excluded.name,bank=excluded.bank,account_id=excluded.account_id,active=excluded.active
  WHERE t.cafe_id=excluded.cafe_id AND t.point_id=excluded.point_id;
  IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
 END IF;
 UPDATE aldeem_pos_private.points SET revision=revision+1 WHERE cafe_id=p_cafe AND id=p.id;
 result:=jsonb_build_object('id',p.id,'revision',p.revision+1);
 INSERT INTO aldeem_pos_private.requests(cafe_id,request_id,point_id,actor,action,payload,result) VALUES(p_cafe,p_request,p.id,auth.uid(),a,p_data,result);
 RETURN result;
END $$;

CREATE FUNCTION public.aldeem_pos_counter_delivery(p_cafe uuid,p_counter uuid,p_enabled boolean) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE pid uuid;
BEGIN
 PERFORM aldeem_pos_private.settings_gate(p_cafe,'update'); IF p_enabled IS NULL THEN RAISE EXCEPTION 'طلب غير صالح'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_cafe::text,60412));
 SELECT point_id INTO pid FROM aldeem_pos_private.counter_bindings WHERE cafe_id=p_cafe AND counter_id=p_counter;
 IF pid IS NULL THEN RETURN false; END IF;
 PERFORM aldeem_pos_private.settings_point(p_cafe,pid,'update');
 UPDATE aldeem_pos_private.counter_bindings SET delivery_enabled=p_enabled WHERE cafe_id=p_cafe AND point_id=pid AND delivery_enabled<>p_enabled;
 IF FOUND THEN UPDATE aldeem_pos_private.points SET revision=revision+1 WHERE cafe_id=p_cafe AND id=pid; END IF;
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.aldeem_pos_counter_delivery(uuid,uuid,boolean) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.aldeem_pos_counter_delivery(uuid,uuid,boolean) TO authenticated;

CREATE FUNCTION public.aldeem_pos_activity(p_cafe uuid,p_point uuid,p_transactions boolean,p_offset integer) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE p aldeem_pos_private.points;
BEGIN
 p:=aldeem_pos_private.point(p_cafe,p_point);
 IF p_offset IS NULL OR p_offset<0 OR p_offset>10000000 THEN RAISE EXCEPTION 'صفحة غير صالحة'; END IF;
 RETURN coalesce((SELECT jsonb_agg(to_jsonb(page) ORDER BY at DESC,id DESC) FROM (
  SELECT * FROM (
   SELECT r.request_id id,r.created_at at,r.action,d.number,d.total,d.paid,
    CASE WHEN r.action='sale' THEN r.payload->>'method' END method,coalesce(snap->>'seller',concat_ws(' ',e.first_name,e.last_name)) seller,
    snap->>'network' network, party.name customer, acc.name account
   FROM aldeem_pos_private.requests r LEFT JOIN public.bf_documents d ON d.cafe_id=r.cafe_id AND d.id=r.document_id
   LEFT JOIN public.bf_parties party ON party.cafe_id=d.cafe_id AND party.id=d.party_id
   LEFT JOIN public.bf_accounts acc ON acc.cafe_id=d.cafe_id AND acc.id=d.account_id
   LEFT JOIN public.erp_hr_employees e ON e.cafe_id=r.cafe_id AND e.user_id=r.actor
   CROSS JOIN LATERAL (SELECT r.result->'saleAttribution' AS snap) meta
   WHERE r.cafe_id=p_cafe AND r.point_id=p.id AND r.result IS NOT NULL AND (NOT p_transactions OR r.action='sale')
   UNION ALL
   SELECT d.id,d.created_at,'refund',d.number,d.total,d.paid,CASE WHEN d.paid>0 THEN CASE WHEN acc.kind IN ('bank','pos') THEN 'card' WHEN acc.kind='cash' THEN 'cash' END END,r.result#>>'{saleAttribution,seller}',NULL::text,party.name,acc.name
   FROM aldeem_pos_private.requests r JOIN public.bf_documents d ON d.cafe_id=r.cafe_id AND d.reference_id=r.document_id AND d.kind='refund'
   LEFT JOIN public.bf_parties party ON party.cafe_id=d.cafe_id AND party.id=d.party_id
   LEFT JOIN public.bf_accounts acc ON acc.cafe_id=d.cafe_id AND acc.id=d.account_id
   WHERE r.cafe_id=p_cafe AND r.point_id=p.id AND r.action='sale'
  ) events ORDER BY at DESC,id DESC LIMIT 51 OFFSET p_offset) page),'[]'::jsonb);
END $$;

CREATE FUNCTION aldeem_pos_private.capture_sale_attribution() RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 IF NEW.action='sale' AND NEW.document_id IS NOT NULL AND OLD.document_id IS NULL THEN
  NEW.result:=NEW.result||jsonb_build_object('saleAttribution',jsonb_build_object(
    'sellerId',NEW.payload->>'sellerId','seller',(SELECT concat_ws(' ',e.first_name,e.last_name) FROM public.erp_hr_employees e WHERE e.cafe_id=NEW.cafe_id AND e.id=(NEW.payload->>'sellerId')::uuid),
    'networkId',NEW.payload->>'networkId','network',(SELECT t.bank||' — '||t.name FROM aldeem_pos_private.terminals t WHERE t.cafe_id=NEW.cafe_id AND t.point_id=NEW.point_id AND t.id=(NEW.payload->>'networkId')::uuid)));
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER aldeem_sale_attribution BEFORE UPDATE ON aldeem_pos_private.requests FOR EACH ROW EXECUTE FUNCTION aldeem_pos_private.capture_sale_attribution();
REVOKE ALL ON FUNCTION aldeem_pos_private.capture_sale_attribution(),aldeem_pos_private.options(uuid,aldeem_pos_private.points),aldeem_pos_private.assigned(uuid,uuid,uuid),aldeem_pos_private.bank_allowed(uuid,uuid,uuid),aldeem_pos_private.tender_account(uuid,aldeem_pos_private.points,jsonb) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.aldeem_pos_operations_read(uuid,uuid),public.aldeem_pos_operations_save(uuid,uuid,integer,text,jsonb,uuid),public.aldeem_pos_activity(uuid,uuid,boolean,integer) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.aldeem_pos_operations_read(uuid,uuid),public.aldeem_pos_operations_save(uuid,uuid,integer,text,jsonb,uuid),public.aldeem_pos_activity(uuid,uuid,boolean,integer) TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
