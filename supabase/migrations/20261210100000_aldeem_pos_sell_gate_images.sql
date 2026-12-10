-- Aldeem points of sale (sales audit 2026-12-10):
-- 1. Selling needs «إضافة» on a POS page in the database too, so view-only holders see the points without selling
-- 2. The till lists and sells only items marked sellable (raw materials and packaging without a price stay out)
-- 3. Each till product carries its photo path so the cashier grid shows the product image
BEGIN;
SET LOCAL lock_timeout='2s';
SET LOCAL statement_timeout='30s';

-- An item shows and sells at a point of sale when the owner marked it «يباع في نقاط البيع» on the item card; an item never marked
-- sells when it has a retail price or a branch or point price, so raw materials and packaging without a price stay out of the till
CREATE OR REPLACE FUNCTION aldeem_pos_private.sellable(c uuid, pid uuid, i uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 SELECT CASE WHEN m.payload ? 'posSellable' THEN coalesce(m.payload->>'posSellable','')='true'
  ELSE (CASE WHEN coalesce(m.payload->>'salePrice','') ~ '^[0-9]+(\.[0-9]+)?$' THEN (m.payload->>'salePrice')::numeric ELSE 0 END)>0
   OR EXISTS(SELECT 1 FROM aldeem_pos_private.item_prices x WHERE x.cafe_id=c AND x.point_id=pid AND x.item_id=i AND x.price>0)
   OR EXISTS(SELECT 1 FROM aldeem_pos_private.branch_item_prices x JOIN aldeem_pos_private.points p ON p.cafe_id=x.cafe_id AND p.id=pid AND p.branch_id=x.branch_id WHERE x.cafe_id=c AND x.item_id=i AND x.price>0) END
 FROM public.erp_inventory_items m WHERE m.cafe_id=c AND m.item_id=i
$function$;
REVOKE ALL ON FUNCTION aldeem_pos_private.sellable(uuid,uuid,uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION aldeem_pos_private.stock_product(c uuid, pid uuid, i uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
DECLARE p aldeem_pos_private.points;v jsonb;custom_price numeric;
BEGIN
 p:=aldeem_pos_private.point(c,pid);
 IF NOT EXISTS(SELECT 1 FROM public.erp_inventory_items m JOIN public.bf_items b ON b.cafe_id=m.cafe_id AND b.id=m.item_id
  WHERE m.cafe_id=c AND m.item_id=i AND m.kind='product' AND m.status='active' AND b.active)
  OR NOT erp_branch_private.allowed_resource(c,p.branch_id,'item',i)
  OR NOT EXISTS(SELECT 1 FROM public.bf_warehouses w WHERE w.cafe_id=c AND w.id=p.warehouse_id AND w.active
   AND erp_branch_private.row_allowed(c,p.branch_id,to_jsonb(w)))
  OR NOT (coalesce(erp_inventory_private.sale_warehouse_allowed(c,p.warehouse_id,auth.uid()),false)
   OR coalesce(brand_finance_private.invoice_settings_maintenance(c),false)) THEN
  RAISE EXCEPTION 'الصنف أو مستودع نقطة البيع غير متاح' USING ERRCODE='42501';
 END IF;
 IF NOT aldeem_pos_private.sellable(c,p.id,i) THEN RAISE EXCEPTION 'الصنف غير معروض للبيع في نقاط البيع' USING ERRCODE='22023';END IF;
 v:=erp_inventory_private.sale_item(c,i);
 SELECT price INTO custom_price FROM aldeem_pos_private.item_prices WHERE cafe_id=c AND point_id=p.id AND item_id=i;
 RETURN v||jsonb_build_object('imagePath',(SELECT b.image_path FROM public.bf_items b WHERE b.cafe_id=c AND b.id=i AND b.image_path ~ ('^'||c::text||'/[0-9a-f-]{36}\.webp$')),'inStocktake',EXISTS(SELECT 1 FROM public.erp_inventory_documents x WHERE x.cafe_id=c AND x.kind='stocktake' AND x.status IN('draft','pending','counted') AND x.warehouse_id=p.warehouse_id AND strpos(x.payload::text,i::text)>0),'maxPerSale',(SELECT CASE WHEN coalesce(m.payload->>'maxPerSale','') ~ '^[0-9]+(\.[0-9]+)?$' THEN (m.payload->>'maxPerSale')::numeric END FROM public.erp_inventory_items m WHERE m.cafe_id=c AND m.item_id=i),
  'price',coalesce(custom_price,aldeem_pos_private.branch_price(c,p.branch_id,i,(v->>'unitFactor')::numeric),(v->>'defaultPrice')::numeric),
  'priceSource',CASE WHEN custom_price IS NOT NULL THEN 'point' WHEN aldeem_pos_private.branch_price(c,p.branch_id,i,(v->>'unitFactor')::numeric) IS NOT NULL THEN 'branch' ELSE 'default' END,
  'available',custom_price IS NOT NULL OR NOT aldeem_pos_private.branch_price_stale(c,p.branch_id,i),
  'pricingError',CASE WHEN custom_price IS NULL AND aldeem_pos_private.branch_price_stale(c,p.branch_id,i) THEN 'تغيرت الوحدة الأساسية حدّث سعر الفرع من بطاقة الصنف' ELSE NULL END,
  'quantity',coalesce((SELECT quantity FROM public.bf_stock WHERE cafe_id=c AND warehouse_id=p.warehouse_id AND item_id=i),0)/(v->>'unitFactor')::numeric);
END $function$;

CREATE OR REPLACE FUNCTION aldeem_pos_private.stock_catalog(c uuid, pid uuid, q text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
DECLARE p aldeem_pos_private.points;answer jsonb:='[]';i uuid;
BEGIN
 p:=aldeem_pos_private.point(c,pid);
 FOR i IN SELECT b.id FROM public.bf_items b JOIN public.erp_inventory_items m ON m.cafe_id=c AND m.item_id=b.id
 WHERE b.cafe_id=c AND b.active AND m.kind='product' AND m.status='active'
  AND erp_branch_private.allowed_resource(c,p.branch_id,'item',b.id) AND aldeem_pos_private.sellable(c,p.id,b.id)
  AND (coalesce(q,'')='' OR b.name ILIKE '%'||q||'%' OR b.sku ILIKE '%'||q||'%' OR b.barcode ILIKE '%'||q||'%'
   OR m.payload->>'flavor' ILIKE '%'||q||'%' OR m.payload->>'weight' ILIKE '%'||q||'%' OR m.payload->>'packaging' ILIKE '%'||q||'%' OR m.payload->>'shape' ILIKE '%'||q||'%' OR m.payload->>'seller' ILIKE '%'||q||'%' OR m.payload->>'secondaryName' ILIKE '%'||q||'%'
   OR EXISTS(SELECT 1 FROM aldeem_purchase_private.supplier_items x JOIN public.bf_parties s ON s.cafe_id=x.cafe_id AND s.id=x.supplier_id WHERE x.cafe_id=b.cafe_id AND x.item_id=b.id AND (s.name ILIKE '%'||q||'%' OR x.supplier_sku ILIKE '%'||q||'%'))
   OR EXISTS(SELECT 1 FROM public.erp_inventory_catalogs t CROSS JOIN LATERAL jsonb_array_elements(t.payload->'units') u WHERE t.cafe_id=b.cafe_id AND t.id=m.unit_template_id AND u->>'name' ILIKE '%'||q||'%'))
 ORDER BY b.name,b.id LIMIT 100 LOOP
  answer:=answer||jsonb_build_array(aldeem_pos_private.stock_product(c,p.id,i));
 END LOOP;
 RETURN answer;
END $function$;

CREATE OR REPLACE FUNCTION public.aldeem_pos_execute(p_cafe uuid, p_action text, p_payload jsonb, p_request uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
#variable_conflict use_variable
DECLARE directory_snapshot jsonb; promo jsonb; pricing jsonb; c uuid:=p_cafe;r text;p aldeem_pos_private.points;old aldeem_pos_private.requests;point_id uuid;result jsonb;body jsonb;entry jsonb;customer public.bf_parties;sh public.bf_shifts;pts integer;discount numeric;cfg jsonb;before_context text:=current_setting('aldeem.pos_context',true);BEGIN
 r:=aldeem_pos_private.role_for(c);
 -- POS shows with «عرض» and sells with «إضافة» (user's word of 2026-12-09): selling, exchanging, cash moves, lost sales and opening a
 -- shift need «إضافة» on a point-of-sale page for every employee; closing one's own open shift stays possible to settle the drawer
 IF p_action IN('sale','exchange','shift_open','cash_move','lost_sale') AND r<>'owner' AND EXISTS(SELECT 1 FROM public.erp_hr_employees e WHERE e.cafe_id=c AND e.user_id=auth.uid())
  AND NOT aldeem_people_private.section_allowed(c,ARRAY['branch-pos-management','pos-active-shifts'],ARRAY['create'])
  THEN RAISE EXCEPTION 'البيع وفتح الوردية يحتاجان صلاحية الإضافة في نقاط البيع' USING ERRCODE='42501';END IF;
 IF p_request IS NULL OR jsonb_typeof(p_payload)<>'object' OR octet_length(p_payload::text)>100000 OR p_action NOT IN('point','prices','sale','shift_open','shift_close','cash_move','exchange','lost_sale') THEN RAISE EXCEPTION 'طلب غير صالح';END IF;
 -- Redemption RPC locks the phone before entering the original finance transaction.
 -- Match that order, then serialize point configuration and posting on the original cafe lock.
 IF p_action='sale' THEN
  SELECT * INTO customer FROM public.bf_parties WHERE cafe_id=c AND id=nullif(p_payload->>'partyId','')::uuid AND kind='customer';
  IF public.normalize_customer_phone(customer.phone) IS NOT NULL THEN PERFORM pg_advisory_xact_lock(hashtextextended(c::text||public.normalize_customer_phone(customer.phone),77120));END IF;
 END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(c::text,60412));
 SELECT * INTO old FROM aldeem_pos_private.requests WHERE cafe_id=c AND request_id=p_request;
 IF FOUND THEN IF old.actor<>auth.uid() OR old.action<>p_action OR old.payload<>p_payload THEN RAISE EXCEPTION 'تعارض في معرف العملية';END IF;IF old.result IS NULL THEN RAISE EXCEPTION 'العملية قيد التنفيذ';END IF;RETURN old.result||'{"duplicate":true}';END IF;
 point_id:=coalesce(nullif(p_payload->>'pointId',''),nullif(p_payload->>'id',''))::uuid;
 IF p_action='point' THEN IF r NOT IN('owner','manager') OR NOT aldeem_people_private.section_allowed(c, ARRAY['branch-pos-management'], ARRAY['settings']) THEN RAISE EXCEPTION 'صلاحية إدارية مطلوبة' USING ERRCODE='42501';END IF;
  IF NOT erp_branch_private.branch_allowed(c,(p_payload->>'branchId')::uuid) THEN RAISE EXCEPTION 'الفرع غير متاح';END IF;
  IF NOT EXISTS(SELECT 1 FROM public.bf_staff WHERE cafe_id=c AND user_id=(p_payload->>'employeeId')::uuid AND active) AND NOT EXISTS(SELECT 1 FROM public.cafes WHERE id=c AND owner_user_id=(p_payload->>'employeeId')::uuid) THEN RAISE EXCEPTION 'اختر موظفًا نشطًا';END IF;
  IF NOT EXISTS(SELECT 1 FROM public.bf_warehouses WHERE cafe_id=c AND id=(p_payload->>'warehouseId')::uuid AND active AND erp_branch_private.row_allowed(c,(p_payload->>'branchId')::uuid,to_jsonb(bf_warehouses))) THEN RAISE EXCEPTION 'اختر مستودعًا متاحًا للفرع';END IF;
  FOR entry IN SELECT value FROM jsonb_array_elements(jsonb_build_array(jsonb_build_object('id',p_payload->>'cashAccountId','kind','cash'),jsonb_build_object('id',p_payload->>'cardAccountId','kind','card'))) LOOP
   IF NOT EXISTS(SELECT 1 FROM public.bf_accounts a WHERE a.cafe_id=c AND a.id=(entry->>'id')::uuid AND a.active AND (a.kind='cash' AND a.is_cashier_drawer AND entry->>'kind'='cash' OR a.kind IN('bank','pos') AND entry->>'kind'='card') AND coalesce(to_jsonb(a)->>'is_group','false')<>'true' AND coalesce(to_jsonb(a)->>'frozen','false')<>'true' AND erp_branch_private.allowed_resource(c,(p_payload->>'branchId')::uuid,'account',a.id)) THEN RAISE EXCEPTION 'اختر حساب تحصيل متاحًا للفرع';END IF;
  END LOOP;
  SELECT * INTO p FROM aldeem_pos_private.points WHERE cafe_id=c AND id=point_id FOR UPDATE;
  IF coalesce(p.revision,0) IS DISTINCT FROM (p_payload->>'revision')::integer THEN RAISE EXCEPTION 'تغيرت نقطة البيع أعد تحميلها' USING ERRCODE='40001';END IF;
  IF p.id IS NOT NULL AND EXISTS(SELECT 1 FROM aldeem_pos_private.shifts ps JOIN public.bf_shifts s ON s.cafe_id=c AND s.id=ps.shift_id WHERE ps.cafe_id=c AND ps.point_id=p.id AND s.status<>'closed') THEN RAISE EXCEPTION 'أغلق وردية النقطة قبل تعديل إعداداتها';END IF;
  INSERT INTO aldeem_pos_private.points(id,cafe_id,name,branch_id,employee_id,warehouse_id,cash_account_id,card_account_id,enabled) VALUES(point_id,c,btrim(p_payload->>'name'),(p_payload->>'branchId')::uuid,(p_payload->>'employeeId')::uuid,(p_payload->>'warehouseId')::uuid,(p_payload->>'cashAccountId')::uuid,(p_payload->>'cardAccountId')::uuid,(p_payload->>'enabled')::boolean)
  ON CONFLICT(id) DO UPDATE SET revision=aldeem_pos_private.points.revision+1,name=excluded.name,branch_id=excluded.branch_id,employee_id=excluded.employee_id,warehouse_id=excluded.warehouse_id,cash_account_id=excluded.cash_account_id,card_account_id=excluded.card_account_id,enabled=excluded.enabled WHERE aldeem_pos_private.points.cafe_id=c;
  IF NOT FOUND THEN RAISE EXCEPTION 'نقطة البيع غير متاحة' USING ERRCODE='42501';END IF;result:=jsonb_build_object('id',point_id);
 ELSE
  p:=aldeem_pos_private.point(c,point_id);PERFORM aldeem_pos_private.enter(c,p.id);
  IF p_action IN('prices','sale') AND p.revision IS DISTINCT FROM (p_payload->>'revision')::integer THEN RAISE EXCEPTION 'تغيرت إعدادات النقطة أعد فتحها قبل الحفظ' USING ERRCODE='40001';END IF;
  IF p_action='prices' THEN IF NOT aldeem_people_private.section_allowed(c, ARRAY['pos-price-management'], ARRAY['update']) THEN RAISE EXCEPTION 'صلاحية إدارية مطلوبة' USING ERRCODE='42501';END IF;
   IF jsonb_typeof(p_payload->'prices')<>'array' OR jsonb_array_length(p_payload->'prices')>100 THEN RAISE EXCEPTION 'راجع قائمة الأسعار';END IF;
   FOR entry IN SELECT value FROM jsonb_array_elements(p_payload->'prices') LOOP
    IF (entry->>'price')::numeric<coalesce((aldeem_pos_private.stock_product(c,p.id,(entry->>'productId')::uuid)->>'minimumPrice')::numeric,0) THEN RAISE EXCEPTION 'سعر نقطة البيع أقل من الحد الأدنى للصنف' USING ERRCODE='22023';END IF;
    INSERT INTO aldeem_pos_private.item_prices VALUES(c,p.id,(entry->>'productId')::uuid,(entry->>'price')::numeric) ON CONFLICT ON CONSTRAINT item_prices_pkey DO UPDATE SET price=excluded.price;
   END LOOP;
   UPDATE aldeem_pos_private.points SET revision=revision+1 WHERE cafe_id=c AND id=p.id;result:=jsonb_build_object('id',p.id);
  ELSIF p_action='shift_open' THEN
   IF NOT p.enabled THEN RAISE EXCEPTION 'نقطة البيع متوقفة';END IF;
   IF EXISTS(SELECT 1 FROM aldeem_pos_private.shifts ps JOIN public.bf_shifts s ON s.cafe_id=c AND s.id=ps.shift_id WHERE ps.cafe_id=c AND ps.point_id=p.id AND s.status<>'closed') THEN RAISE EXCEPTION 'توجد وردية نشطة لهذه النقطة';END IF;
   IF aldeem_pos_private.my_seller(c)->'flags' ? 'عدم تكرار إصدار العهدة' AND EXISTS(SELECT 1 FROM public.bf_shifts s WHERE s.cafe_id=c AND s.user_id=auth.uid() AND s.status IN('open','handover')) THEN RAISE EXCEPTION 'لديك عهدة وردية مفتوحة أغلقها قبل استلام عهدة جديدة' USING ERRCODE='42501';END IF;
   result:=public.brand_finance_execute(c,'shift_open',jsonb_build_object('accountId',p.cash_account_id,'openingCash',(p_payload->>'amount')::numeric),p_request);
   INSERT INTO aldeem_pos_private.shifts VALUES(c,p.id,(result->>'id')::uuid);
  ELSIF p_action='exchange' THEN
   IF aldeem_pos_private.counter_type(c,p.id)='مبيعات' THEN RAISE EXCEPTION 'هذا الكاونتر معرّف للمبيعات فقط ولا يقبل الاستبدال' USING ERRCODE='22023';END IF;
   result:=aldeem_pos_private.exchange(c,p,p_payload,p_request);
  ELSIF p_action='lost_sale' THEN result:=aldeem_pos_private.lost_sale(c,p,p_payload);
  ELSIF p_action='cash_move' THEN result:=aldeem_pos_private.cash_move(c,p,p_payload);
  ELSIF p_action='shift_close' THEN
   SELECT s.* INTO sh FROM public.bf_shifts s JOIN aldeem_pos_private.shifts ps ON ps.cafe_id=c AND ps.shift_id=s.id WHERE s.cafe_id=c AND ps.point_id=p.id AND s.user_id=auth.uid() AND s.status='open' FOR UPDATE OF s;
   IF sh.id IS NULL THEN RAISE EXCEPTION 'لا توجد وردية نشطة باسمك في هذه النقطة';END IF;
   result:=public.brand_finance_execute(c,'shift_close',jsonb_build_object('shiftId',sh.id,'countedCash',(p_payload->>'amount')::numeric,'handoverType','next_shift'),p_request);
  ELSE
   IF NOT p.enabled THEN RAISE EXCEPTION 'نقطة البيع متوقفة';END IF;
   SELECT s.* INTO sh FROM public.bf_shifts s JOIN aldeem_pos_private.shifts ps ON ps.cafe_id=c AND ps.shift_id=s.id WHERE s.cafe_id=c AND ps.point_id=p.id AND s.user_id=auth.uid() AND s.status='open' FOR UPDATE OF s;
   IF sh.id IS NULL THEN RAISE EXCEPTION 'افتح وردية باسمك قبل إتمام البيع';END IF;
   IF aldeem_pos_private.counter_type(c,p.id)='مرتجعات' AND coalesce(current_setting('aldeem.pos_exchange',true),'')='' THEN RAISE EXCEPTION 'هذا الكاونتر معرّف للمرتجعات فقط ولا يقبل البيع' USING ERRCODE='22023';END IF;
   IF coalesce(p_payload->>'method','') NOT IN('cash','card','credit') OR jsonb_typeof(p_payload->'lines') IS DISTINCT FROM 'array' OR jsonb_array_length(p_payload->'lines') NOT BETWEEN 1 AND 100 THEN RAISE EXCEPTION 'راجع الأصناف وطريقة الدفع';END IF;
   FOR entry IN SELECT value FROM jsonb_array_elements(p_payload->'lines') LOOP
    PERFORM aldeem_pos_private.stock_product(c,p.id,(entry->>'productId')::uuid);
   END LOOP;
   pts:=coalesce((p_payload->>'redeemPoints')::integer,0);IF pts<0 THEN RAISE EXCEPTION 'عدد النقاط غير صالح';END IF;cfg:=erp_points_private.settings(c);discount:=round(pts*(cfg->>'pointValue')::numeric,2);
   promo:=aldeem_pos_private.promotion_quote(c,p.id,p_payload);
   IF (promo->>'voucherError')<>'' THEN RAISE EXCEPTION '%',promo->>'voucherError';END IF;
   IF coalesce(p_payload->>'promotionSignature','') IS DISTINCT FROM promo->>'signature' THEN RAISE EXCEPTION 'تغير العرض أو رصيد القسيمة راجع الإجمالي ثم أعد الدفع' USING ERRCODE='40001';END IF;
   discount:=discount+(promo->>'discount')::numeric;
 
   IF nullif(p_payload->>'partyId','') IS NOT NULL THEN SELECT * INTO customer FROM public.bf_parties WHERE cafe_id=c AND id=(p_payload->>'partyId')::uuid AND kind='customer' AND active AND erp_branch_private.allowed_resource(c,p.branch_id,'customer',id) FOR SHARE;IF NOT FOUND THEN RAISE EXCEPTION 'العميل غير متاح';END IF;END IF;
   directory_snapshot:=aldeem_pos_private.sale_directory(c,p.id,p_payload); IF pts>0 AND public.normalize_customer_phone(customer.phone) IS NULL THEN RAISE EXCEPTION 'اختر عميلًا برقم جوال صحيح لاستبدال النقاط';END IF;
   pricing:=aldeem_pricing_private.sales_quote(c,p.id,p_payload);
   IF coalesce(p_payload->>'discountSignature','') IS DISTINCT FROM coalesce(pricing->>'signature','') THEN RAISE EXCEPTION 'تغير خصم الفاتورة راجع الإجمالي ثم أعد الدفع' USING ERRCODE='40001';END IF;
   discount:=discount+coalesce((pricing->>'discount')::numeric,0);
   PERFORM aldeem_pos_private.seller_sale_gate(c,p_payload,coalesce((promo->>'discount')::numeric,0)+coalesce((pricing->>'discount')::numeric,0));
   discount:=discount+aldeem_pos_private.seller_sale_extras(c,p,p_payload,coalesce((promo->>'discount')::numeric,0)+coalesce((pricing->>'discount')::numeric,0),coalesce((promo->>'bonus')::numeric,0));
   discount:=discount+aldeem_pos_private.sale_rounding(c,p_payload);
   body:=jsonb_build_object('lines',(SELECT jsonb_agg(value||jsonb_build_object('catalogSource','inventory')) FROM jsonb_array_elements(p_payload->'lines')),'partyId',customer.id,'customerPhone',customer.phone,'shiftId',sh.id,'warehouseId',p.warehouse_id,'accountId',CASE WHEN p_payload->>'method'='credit' THEN (SELECT NULL::uuid FROM (SELECT aldeem_pos_private.tender_account(c,p,(p_payload-'networkId')||'{"method":"cash"}'::jsonb)) checked) ELSE aldeem_pos_private.tender_account(c,p,p_payload) END,'discount',discount,'expectedTotal',p_payload->'expectedTotal','note',concat_ws(' · ','نقطة بيع '||p.name,nullif(left(btrim(p_payload->>'note'),240),''),aldeem_pos_private.cash_customer_note(c,p_payload),CASE WHEN coalesce((p_payload->>'rounding')::numeric,0)>0 THEN 'حذف كسور '||round((p_payload->>'rounding')::numeric,2)::text END,
  CASE WHEN p_payload->>'method'='card' AND nullif(btrim(p_payload->>'cardAuthorization'),'') IS NOT NULL THEN 'مصادقة الشبكة '||left(btrim(p_payload->>'cardAuthorization'),64) END));
   INSERT INTO aldeem_pos_private.requests(cafe_id,request_id,point_id,actor,action,payload) VALUES(c,p_request,p.id,auth.uid(),p_action,p_payload);
   result:=CASE WHEN pts>0 THEN public.erp_points_sale(c,body,p_request,pts) ELSE public.brand_finance_execute(c,'sale',body,p_request) END;
   PERFORM aldeem_pos_private.split_card(c,p,sh,p_payload,(result->>'id')::uuid);
   result:=result||jsonb_strip_nulls(jsonb_build_object('displayNumber',aldeem_sales_private.document_number(c,(result->>'id')::uuid)));
   
   IF (promo->>'bonus')::numeric>0 OR (promo->>'discount')::numeric>0 THEN
    INSERT INTO aldeem_pos_private.promotion_entries(cafe_id,document_id,sale_id,branch_id,point_id,seller_id,offer_id,voucher_id,bonus_id,offer_amount,voucher_amount,bonus,allocation)
     VALUES(c,(result->>'id')::uuid,(result->>'id')::uuid,p.branch_id,p.id,nullif(p_payload->>'sellerId','')::uuid,
     (promo->>'offerId')::uuid,(promo->>'voucherId')::uuid,(promo->>'bonusId')::uuid,(promo->>'offerAmount')::numeric,(promo->>'voucherAmount')::numeric,
     (promo->>'bonus')::numeric,promo->'allocation');
    result:=result||jsonb_build_object('promotion',promo-'allocation');
   END IF;
 
  result:=result||jsonb_build_object('directory',directory_snapshot);
  INSERT INTO public.bf_invoice_management AS im(cafe_id,document_id,metadata)
   VALUES(c,(result->>'id')::uuid,jsonb_build_object('posDirectory',result->'directory')||
    CASE WHEN jsonb_typeof(result#>'{directory,customer}')='object' THEN jsonb_build_object('customer',jsonb_build_object(
    'id',result#>'{directory,customer,id}','name',coalesce(nullif(result#>>'{directory,customer,legalName}',''),result#>>'{directory,customer,name}'),
    'tax_number',result#>'{directory,customer,taxNumber}','address',result#>'{directory,customer,address}','phone',result#>'{directory,customer,phone}')) ELSE '{}'::jsonb END)
   ON CONFLICT ON CONSTRAINT bf_invoice_management_pkey DO UPDATE SET metadata=im.metadata||excluded.metadata||
    CASE WHEN excluded.metadata?'customer' THEN jsonb_build_object('customer',coalesce(im.metadata->'customer','{}')|| (excluded.metadata->'customer')) ELSE '{}'::jsonb END;
 UPDATE aldeem_pos_private.requests SET result=result,document_id=(result->>'id')::uuid WHERE cafe_id=c AND request_id=p_request;
   IF coalesce((pricing->>'discount')::numeric,0)>0 THEN
    INSERT INTO aldeem_pricing_private.applications(cafe_id,document_id,discount_id,amount,detail)
     VALUES(c,(result->>'id')::uuid,(pricing->>'discountId')::uuid,(pricing->>'discount')::numeric,pricing-'signature');
    result:=result||jsonb_build_object('pricing',pricing-'signature'-'allocation');
   END IF;
   PERFORM set_config('aldeem.pos_context',coalesce(before_context,''),true);RETURN result;
  END IF;
 END IF;
 INSERT INTO aldeem_pos_private.requests(cafe_id,request_id,point_id,actor,action,payload,result) VALUES(c,p_request,point_id,auth.uid(),p_action,p_payload,result);
 PERFORM set_config('aldeem.pos_context',coalesce(before_context,''),true);RETURN result;
END $function$;

COMMIT;
