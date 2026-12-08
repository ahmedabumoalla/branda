-- «الخصومات» (user's word of 2026-12-08): the brand owner sets one percentage discount that applies either to every
-- menu product (public menu, cashier, hospital orders, POS) or only to hospital orders placed through the menu.
-- Hospital orders hold the percent at ordering time and checkout records it as the invoice discount, so the ledger
-- carries the same discount the customer saw before confirming. Historical orders and invoices are untouched (0)
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

CREATE TABLE brand_finance_private.menu_discounts (
  cafe_id uuid PRIMARY KEY REFERENCES public.cafes(id) ON DELETE CASCADE,
  enabled boolean NOT NULL DEFAULT false,
  scope text NOT NULL DEFAULT 'all' CHECK (scope IN ('all', 'hospital')),
  percent numeric(5,2) NOT NULL DEFAULT 10 CHECK (percent > 0 AND percent <= 100),
  updated_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.hospital_orders ADD COLUMN IF NOT EXISTS discount_percent numeric(5,2) NOT NULL DEFAULT 0
  CHECK (discount_percent >= 0 AND discount_percent <= 100);

-- The percent that applies to a sale from this source ('menu', 'counter', 'pos'), 0 when none
CREATE FUNCTION brand_finance_private.active_discount(c uuid, source text)
RETURNS numeric LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO '' AS $$
  SELECT coalesce((SELECT d.percent FROM brand_finance_private.menu_discounts d
    WHERE d.cafe_id = c AND d.enabled AND (d.scope = 'all' OR (d.scope = 'hospital' AND source = 'menu'))), 0)
$$;

-- What the public menu and the cashier show: the brand's discount while it is on
CREATE FUNCTION public.menu_discount_for(p_cafe uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO '' AS $$
  SELECT jsonb_build_object('percent', d.percent, 'scope', d.scope) FROM brand_finance_private.menu_discounts d
  WHERE d.cafe_id = p_cafe AND d.enabled
$$;

-- The owner's «الخصومات» page: read, or save on/off, scope and percent
CREATE FUNCTION public.brand_discount_settings(p_cafe uuid, p_action text, p_payload jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $function$
DECLARE r text := brand_finance_private.role_for(p_cafe); v numeric; sc text;
BEGIN
  IF r NOT IN ('owner', 'manager') THEN RAISE EXCEPTION 'DISCOUNT_FORBIDDEN' USING ERRCODE = '42501'; END IF;
  IF p_action = 'save' THEN
    IF jsonb_typeof(p_payload) IS DISTINCT FROM 'object' OR jsonb_typeof(p_payload->'enabled') IS DISTINCT FROM 'boolean' THEN RAISE EXCEPTION 'DISCOUNT_INVALID'; END IF;
    v := (p_payload->>'percent')::numeric; sc := p_payload->>'scope';
    IF v IS NULL OR v <= 0 OR v > 100 OR v <> round(v, 2) OR sc NOT IN ('all', 'hospital') THEN RAISE EXCEPTION 'DISCOUNT_INVALID'; END IF;
    INSERT INTO brand_finance_private.menu_discounts (cafe_id, enabled, scope, percent, updated_by, updated_at)
    VALUES (p_cafe, (p_payload->>'enabled')::boolean, sc, v, auth.uid(), now())
    ON CONFLICT (cafe_id) DO UPDATE SET enabled = EXCLUDED.enabled, scope = EXCLUDED.scope, percent = EXCLUDED.percent, updated_by = EXCLUDED.updated_by, updated_at = now();
    PERFORM public.write_audit_log(p_cafe, 'brand_discount_settings', 'cafes', p_cafe, jsonb_build_object('enabled', (p_payload->>'enabled')::boolean, 'scope', sc, 'percent', v));
  ELSIF p_action IS DISTINCT FROM 'read' THEN RAISE EXCEPTION 'DISCOUNT_INVALID';
  END IF;
  RETURN coalesce((SELECT jsonb_build_object('enabled', enabled, 'scope', scope, 'percent', percent, 'updatedAt', updated_at)
    FROM brand_finance_private.menu_discounts WHERE cafe_id = p_cafe), jsonb_build_object('enabled', false, 'scope', 'all', 'percent', 10, 'updatedAt', NULL));
END;
$function$;

CREATE OR REPLACE FUNCTION hospital_private.create_order(c uuid, request uuid, p jsonb, source text)
 RETURNS hospital_orders
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
DECLARE o public.hospital_orders%ROWTYPE;lines jsonb;lo numeric;hi numeric;cfg public.bf_settings%ROWTYPE;fp text:=md5(p::text||source);pct numeric:=brand_finance_private.active_discount(c,source);
BEGIN
 IF request IS NULL OR jsonb_typeof(p) IS DISTINCT FROM 'object' OR octet_length(p::text)>20000 OR coalesce(p->>'language','') NOT IN('ar','en') THEN RAISE EXCEPTION 'HOSPITAL_INVALID_INPUT';END IF;
 IF length(btrim(coalesce(p->>'customerName',''))) NOT BETWEEN (CASE WHEN source='menu' THEN 2 ELSE 0 END) AND 120 OR length(coalesce(p->>'floor',''))>60 OR length(coalesce(p->>'clinic',''))>120 OR length(coalesce(p->>'doctor',''))>120 OR length(coalesce(p->>'notes',''))>500 THEN RAISE EXCEPTION 'HOSPITAL_INVALID_INPUT';END IF;
 IF source='menu' AND (coalesce(p->>'phone','')!~'^9665[0-9]{8}$' OR btrim(coalesce(p->>'floor',''))='' OR btrim(coalesce(p->>'clinic',''))='') THEN RAISE EXCEPTION 'HOSPITAL_INVALID_INPUT';END IF;
 IF source='counter' AND coalesce(p->>'phone','')!~'^(9665[0-9]{8})?$' THEN RAISE EXCEPTION 'HOSPITAL_INVALID_INPUT';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('hospital-order:'||c::text||request::text,0));
 SELECT * INTO o FROM public.hospital_orders WHERE cafe_id=c AND request_id=request;
 IF FOUND THEN IF o.fingerprint<>fp THEN RAISE EXCEPTION 'HOSPITAL_REQUEST_CHANGED';END IF;RETURN o;END IF;
 lines:=hospital_private.items(c,p->'items');
 SELECT * INTO STRICT cfg FROM public.bf_settings WHERE cafe_id=c;
 SELECT sum((x->>'unitPrice')::numeric*(x->>'quantity')::numeric),sum((x->>'maxUnitPrice')::numeric*(x->>'quantity')::numeric) INTO lo,hi FROM jsonb_array_elements(lines)x;
 -- The brand's discount at the moment of ordering (الخصومات), held on the order so checkout charges what the customer saw
 lo:=lo-round(lo*pct/100,2);hi:=hi-round(hi*pct/100,2);
 IF NOT cfg.tax_inclusive THEN lo:=lo+round(lo*cfg.vat_rate/100,2);hi:=hi+round(hi*cfg.vat_rate/100,2);END IF;
 IF (hi<=0 AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements(lines) x WHERE x->>'priceMode'='cashier')) OR hi>100000000 THEN RAISE EXCEPTION 'HOSPITAL_PRICE_UNAVAILABLE';END IF;
 INSERT INTO public.hospital_orders(cafe_id,request_id,fingerprint,source,customer_name,phone,floor,clinic,doctor,notes,language,items,total,total_max,vat_rate,tax_inclusive,discount_percent)
 VALUES(c,request,fp,source,btrim(coalesce(p->>'customerName','')),coalesce(p->>'phone',''),btrim(coalesce(p->>'floor','')),btrim(coalesce(p->>'clinic','')),btrim(coalesce(p->>'doctor','')),btrim(coalesce(p->>'notes','')),p->>'language',lines,lo,hi,cfg.vat_rate,cfg.tax_inclusive,pct) RETURNING * INTO o;
 RETURN o;
END $function$;

CREATE OR REPLACE FUNCTION hospital_private.dto(o hospital_orders)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$

 SELECT jsonb_build_object('id',o.id,'number',o.number,'source',o.source,'customerName',o.customer_name,'phone',o.phone,'floor',o.floor,'clinic',o.clinic,'doctor',o.doctor,'notes',o.notes,'language',o.language,'status',o.status,'paymentStatus',o.payment_status,'financeDocumentId',o.finance_document_id,'total',o.total,'discountPercent',o.discount_percent,'totalMax',o.total_max,'needsPriceConfirmation',hospital_private.needs_price_confirmation(o),'items',o.items,'createdAt',o.created_at,'doctorPartyId',o.doctor_party_id,'rejectionReason',o.rejection_reason,'notificationStatus',(SELECT n.status FROM hospital_private.notifications n WHERE n.cafe_id=o.cafe_id AND n.order_id=o.id ORDER BY n.created_at DESC,n.id DESC LIMIT 1))

$function$;

CREATE OR REPLACE FUNCTION public.hospital_order_submit(p_slug text, p_request uuid, p_payload jsonb, p_rate_key text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE c uuid;o public.hospital_orders%ROWTYPE;r hospital_private.rate_limits%ROWTYPE;
BEGIN
 SELECT s.cafe_id INTO c FROM public.hospital_store_settings s JOIN public.cafes b ON b.id=s.cafe_id WHERE b.slug=p_slug AND s.enabled AND b.status IN('active','published') AND b.deleted_at IS NULL AND platform_access_private.service_enabled(b.id,'finance') AND platform_access_private.service_enabled(b.id,'menu');
 IF c IS NULL THEN RAISE EXCEPTION 'HOSPITAL_UNAVAILABLE';END IF;
 IF coalesce(p_rate_key,'')!~'^[0-9a-f]{64}$' THEN RAISE EXCEPTION 'HOSPITAL_INVALID_INPUT';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('hospital-rate:'||c::text||p_rate_key,0));
 IF NOT EXISTS(SELECT 1 FROM public.hospital_orders WHERE cafe_id=c AND request_id=p_request) THEN
  INSERT INTO hospital_private.rate_limits(cafe_id,key,window_start,count) VALUES(c,p_rate_key,now(),1) ON CONFLICT(cafe_id,key) DO UPDATE SET window_start=CASE WHEN rate_limits.window_start<now()-interval '10 minutes' THEN now() ELSE rate_limits.window_start END,count=CASE WHEN rate_limits.window_start<now()-interval '10 minutes' THEN 1 ELSE rate_limits.count+1 END RETURNING * INTO r;
  IF r.count>15 THEN RAISE EXCEPTION 'HOSPITAL_RATE_LIMIT';END IF;
 END IF;
 o:=hospital_private.create_order(c,p_request,p_payload,'menu');
 RETURN jsonb_build_object('id',o.id,'number',o.number,'total',o.total,'totalMax',o.total_max,'discountPercent',o.discount_percent,'needsPriceConfirmation',hospital_private.needs_price_confirmation(o),'status',o.status);
END $function$;

CREATE OR REPLACE FUNCTION public.hospital_order_manage(p_cafe uuid, p_order uuid, p_request uuid, p_action text, p_payload jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$

DECLARE o public.hospital_orders%ROWTYPE;ev public.hospital_order_events%ROWTYPE;line jsonb;confirmed jsonb;rows jsonb:='[]';idx integer:=0;price numeric;subtotal numeric:=0;final_total numeric;party uuid;party_type text;party_name text;debtor_phone text;result jsonb;sale jsonb;disc numeric:=0;cfg public.bf_settings%ROWTYPE;

BEGIN

 IF NOT hospital_private.can_manage(p_cafe) OR brand_finance_private.role_for(p_cafe) NOT IN('owner','manager','cashier') THEN RAISE EXCEPTION 'HOSPITAL_FORBIDDEN' USING ERRCODE='42501';END IF;

 IF p_request IS NULL OR jsonb_typeof(p_payload) IS DISTINCT FROM 'object' OR octet_length(p_payload::text)>20000 THEN RAISE EXCEPTION 'HOSPITAL_INVALID_INPUT';END IF;

 PERFORM pg_advisory_xact_lock(hashtextextended(p_cafe::text,60412));

 SELECT * INTO o FROM public.hospital_orders WHERE cafe_id=p_cafe AND id=p_order FOR UPDATE;

 IF NOT FOUND THEN RAISE EXCEPTION 'HOSPITAL_NOT_FOUND';END IF;

 SELECT * INTO ev FROM public.hospital_order_events WHERE cafe_id=p_cafe AND request_id=p_request;

 IF FOUND THEN IF ev.order_id IS DISTINCT FROM p_order OR ev.action<>p_action OR ev.payload<>p_payload OR ev.actor_id<>auth.uid() THEN RAISE EXCEPTION 'HOSPITAL_REQUEST_CHANGED';END IF;RETURN ev.result||'{"duplicate":true}'::jsonb;END IF;

 IF p_action='checkout' THEN

  IF o.finance_document_id IS NOT NULL OR o.status IN('completed','cancelled') THEN RAISE EXCEPTION 'HOSPITAL_ALREADY_INVOICED';END IF;

  IF coalesce(p_payload->>'paymentMethod','') NOT IN('cash','card','credit') THEN RAISE EXCEPTION 'HOSPITAL_INVALID_PAYMENT';END IF;

  IF jsonb_typeof(p_payload->'confirmedPrices') IS DISTINCT FROM 'array' OR jsonb_array_length(p_payload->'confirmedPrices')<>jsonb_array_length(o.items) THEN RAISE EXCEPTION 'HOSPITAL_CONFIRM_PRICES';END IF;

  FOR line IN SELECT value FROM jsonb_array_elements(o.items) LOOP

   SELECT x INTO confirmed FROM jsonb_array_elements(p_payload->'confirmedPrices')x WHERE (x->>'index')::integer=idx;

   IF confirmed IS NULL OR (SELECT count(*) FROM jsonb_array_elements(p_payload->'confirmedPrices')x WHERE (x->>'index')::integer=idx)<>1 THEN RAISE EXCEPTION 'HOSPITAL_CONFIRM_PRICES';END IF;

   price:=(confirmed->>'unitPrice')::numeric;

   IF line->>'priceMode'='cashier' THEN
    IF price IS NULL OR price<=0 OR price>100000 OR price<>round(price,2) OR price::text IN('NaN','Infinity','-Infinity') THEN RAISE EXCEPTION 'HOSPITAL_CONFIRM_PRICES';END IF;
   ELSIF price IS NULL OR price< (line->>'unitPrice')::numeric OR price>(line->>'maxUnitPrice')::numeric OR price<>round(price,2) THEN RAISE EXCEPTION 'HOSPITAL_CONFIRM_PRICES';END IF;

   rows:=rows||jsonb_build_array(jsonb_build_object('productId',line->>'productId','quantity',(line->>'quantity')::numeric,'price',price,'expectedUnitPrice',price,'hospitalLineIndex',idx));

   subtotal:=subtotal+round(price*(line->>'quantity')::numeric,2);idx:=idx+1;

  END LOOP;

  SELECT * INTO STRICT cfg FROM public.bf_settings WHERE cafe_id=p_cafe;

  IF cfg.vat_rate<>o.vat_rate OR cfg.tax_inclusive<>o.tax_inclusive THEN RAISE EXCEPTION 'HOSPITAL_TAX_CHANGED';END IF;

  -- The discount held on the order is recorded as the invoice discount, computed exactly as brand_finance_execute does
  disc:=round(subtotal*coalesce(o.discount_percent,0)/100,2);
  final_total:=(subtotal-disc)+CASE WHEN cfg.tax_inclusive THEN 0 ELSE round((subtotal-disc)*cfg.vat_rate/100,2) END;

  PERFORM hospital_private.posting_guard(p_cafe,(p_payload->>'shiftId')::uuid);

  party_type:=coalesce(p_payload->>'debtorType','doctor');

  IF party_type='clinic' AND p_payload->>'paymentMethod'='credit' THEN

   party:=(p_payload->>'partyId')::uuid;

   IF party IS NULL THEN

    party_name:=btrim(coalesce(p_payload->>'debtorName',''));debtor_phone:=hospital_private.phone(p_payload->>'debtorPhone');

    IF length(party_name) NOT BETWEEN 2 AND 120 OR debtor_phone!~'^(9665[0-9]{8})?$' THEN RAISE EXCEPTION 'HOSPITAL_DEBTOR_REQUIRED';END IF;

    SELECT id INTO party FROM public.bf_parties WHERE cafe_id=p_cafe AND kind='customer' AND active AND details->>'hospitalDebtorType'='clinic' AND name=party_name ORDER BY id LIMIT 1;

    IF party IS NULL THEN INSERT INTO public.bf_parties(cafe_id,name,kind,phone,details) VALUES(p_cafe,party_name,'customer',debtor_phone,jsonb_build_object('hospitalDebtorType','clinic','clinic',o.clinic)) RETURNING id INTO party;END IF;

   ELSIF NOT EXISTS(SELECT 1 FROM public.bf_parties WHERE cafe_id=p_cafe AND id=party AND kind='customer' AND active AND details->>'hospitalDebtorType'='clinic') THEN RAISE EXCEPTION 'HOSPITAL_DEBTOR_REQUIRED';END IF;

  ELSIF o.phone~'^9665[0-9]{8}$' OR p_payload->>'paymentMethod'='credit' THEN

   debtor_phone:=CASE WHEN o.phone~'^9665[0-9]{8}$' THEN o.phone ELSE p_payload->>'debtorPhone' END;

   party_name:=coalesce(nullif(btrim(o.doctor),''),nullif(btrim(o.customer_name),''),p_payload->>'debtorName');

   party:=hospital_private.ensure_doctor(p_cafe,party_name,debtor_phone,o.clinic,o.floor);

   IF nullif(p_payload->>'partyId','') IS NOT NULL AND (p_payload->>'partyId')::uuid<>party THEN RAISE EXCEPTION 'HOSPITAL_DEBTOR_REQUIRED';END IF;

  END IF;

  IF p_payload->>'paymentMethod'<>'credit' THEN PERFORM hospital_private.account_guard(p_cafe,p_payload->>'paymentMethod',(p_payload->>'accountId')::uuid,(p_payload->>'shiftId')::uuid);END IF;

  INSERT INTO hospital_private.checkout_quotes(cafe_id,request_id,actor_id,transaction_id,lines) VALUES(p_cafe,p_request,auth.uid(),txid_current(),rows);

  sale:=public.brand_finance_execute(p_cafe,'sale',jsonb_build_object('lines',rows,'discount',disc,'partyId',party,'accountId',CASE WHEN p_payload->>'paymentMethod'<>'credit' THEN p_payload->>'accountId' END,'shiftId',p_payload->>'shiftId','warehouseId',p_payload->>'warehouseId','expectedTotal',final_total,'note',left('Hospital #'||o.number||' / '||o.floor||' / '||o.clinic||' / '||o.customer_name||' / '||coalesce(p_payload->>'note',''),1000)),p_request);

  DELETE FROM hospital_private.checkout_quotes WHERE cafe_id=p_cafe AND request_id=p_request;

  UPDATE public.hospital_orders SET doctor_party_id=CASE WHEN party_type='doctor' THEN party ELSE doctor_party_id END,finance_document_id=(sale->>'id')::uuid,payment_status=CASE WHEN p_payload->>'paymentMethod'='credit' THEN 'credit' ELSE 'paid' END,status=CASE WHEN status='pending' THEN 'accepted' ELSE status END,total=final_total,total_max=final_total,

   items=(SELECT jsonb_agg(x.value||jsonb_build_object('quotedUnitPrice',x.value->'unitPrice','quotedMaxUnitPrice',x.value->'maxUnitPrice','unitPrice',rows->(x.ordinality::integer-1)->'price','maxUnitPrice',rows->(x.ordinality::integer-1)->'price') ORDER BY x.ordinality) FROM jsonb_array_elements(o.items) WITH ORDINALITY x(value,ordinality)),updated_at=now() WHERE id=o.id RETURNING * INTO o;

 ELSIF p_action='accept' AND o.status='pending' THEN

  IF o.phone~'^9665[0-9]{8}$' THEN party:=hospital_private.ensure_doctor(p_cafe,coalesce(nullif(btrim(o.doctor),''),o.customer_name),o.phone,o.clinic,o.floor);END IF;

  UPDATE public.hospital_orders SET status='accepted',doctor_party_id=party,updated_at=now() WHERE id=o.id RETURNING * INTO o;

 ELSIF p_action='prepare' AND o.status='accepted' THEN UPDATE public.hospital_orders SET status='preparing',updated_at=now() WHERE id=o.id RETURNING * INTO o;

 ELSIF p_action='ready' AND o.status='preparing' THEN UPDATE public.hospital_orders SET status='ready',updated_at=now() WHERE id=o.id RETURNING * INTO o;

 ELSIF p_action='complete' AND o.status IN('accepted','preparing','ready') AND o.finance_document_id IS NOT NULL THEN UPDATE public.hospital_orders SET status='completed',updated_at=now() WHERE id=o.id RETURNING * INTO o;

 ELSIF p_action='cancel' AND o.finance_document_id IS NULL AND o.status NOT IN('completed','cancelled') AND length(btrim(coalesce(p_payload->>'note',''))) BETWEEN 3 AND 500 THEN UPDATE public.hospital_orders SET status='cancelled',rejection_reason=btrim(p_payload->>'note'),updated_at=now() WHERE id=o.id RETURNING * INTO o;

 ELSE RAISE EXCEPTION 'HOSPITAL_INVALID_STATE';END IF;

 IF p_action='checkout' THEN PERFORM hospital_private.checkout_customer(o);END IF;
 IF p_action IN('accept','cancel') AND o.source='menu' THEN

  INSERT INTO hospital_private.notifications(cafe_id,order_id,order_status,phone,language,customer_name,order_number,reason) VALUES(p_cafe,o.id,o.status,o.phone,o.language,coalesce(nullif(o.doctor,''),o.customer_name),o.number,o.rejection_reason) ON CONFLICT(cafe_id,order_id,order_status) DO NOTHING;

 END IF;

 result:=jsonb_build_object('id',o.id,'status',o.status,'paymentStatus',o.payment_status,'financeDocumentId',o.finance_document_id,'financeDocumentNumber',sale->'number','doctorPartyId',o.doctor_party_id,'notificationStatus',(SELECT n.status FROM hospital_private.notifications n WHERE n.cafe_id=p_cafe AND n.order_id=o.id ORDER BY n.created_at DESC,n.id DESC LIMIT 1));

 INSERT INTO public.hospital_order_events(cafe_id,request_id,order_id,action,payload,result,actor_id) VALUES(p_cafe,p_request,p_order,p_action,p_payload,result,auth.uid());

 RETURN result;

END $function$;

REVOKE ALL ON FUNCTION brand_finance_private.active_discount(uuid, text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.brand_discount_settings(uuid, text, jsonb) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.brand_discount_settings(uuid, text, jsonb) TO authenticated;
REVOKE ALL ON FUNCTION public.menu_discount_for(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.menu_discount_for(uuid) TO anon, authenticated, service_role;

COMMIT;
