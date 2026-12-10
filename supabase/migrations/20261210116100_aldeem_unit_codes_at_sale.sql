BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '30s';

-- Unit barcodes and unit prices at the cashier and in sales invoices (20261210116000): the sale price of a unit, the invoice
-- product search, the point of sale catalog and the point of sale sale line in a unit other than the sale unit

CREATE OR REPLACE FUNCTION erp_inventory_private.sale_item(c uuid, i uuid, u text DEFAULT ''::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
DECLARE item public.bf_items%ROWTYPE;m public.erp_inventory_items%ROWTYPE;units jsonb;unit_name text;f numeric;sale_f numeric;tax numeric;category text;category_id uuid;
BEGIN
 SELECT * INTO item FROM public.bf_items WHERE cafe_id=c AND id=i AND active FOR SHARE;
 SELECT * INTO m FROM public.erp_inventory_items WHERE cafe_id=c AND item_id=i AND status='active' FOR SHARE;
 IF item.id IS NULL OR m.item_id IS NULL OR EXISTS(SELECT 1 FROM public.menu_products WHERE cafe_id=c AND id=i) THEN RAISE EXCEPTION 'صنف المخزون غير متاح للبيع' USING ERRCODE='22023';END IF;
 SELECT payload->'units' INTO units FROM public.erp_inventory_catalogs WHERE cafe_id=c AND id=m.unit_template_id AND active;
 units:=coalesce(units,jsonb_build_array(jsonb_build_object('name',item.unit,'factor',1)));
 unit_name:=coalesce(nullif(u,''),nullif(m.payload->>'saleUnitName',''),item.unit);
 f:=erp_inventory_private.unit_factor(c,i,unit_name);
 sale_f:=erp_inventory_private.unit_factor(c,i,coalesce(nullif(m.payload->>'saleUnitName',''),item.unit));
 tax:=coalesce((m.payload->>'tax1')::numeric,15)+coalesce((m.payload->>'tax2')::numeric,0);
 IF tax NOT IN(0,15) THEN RAISE EXCEPTION 'راجع ضرائب الصنف قبل إضافته إلى الفاتورة' USING ERRCODE='22023';END IF;
 SELECT name,id INTO category,category_id FROM public.erp_inventory_catalogs WHERE cafe_id=c AND id=m.category_id;
 RETURN jsonb_build_object('id',i,'catalogSource','inventory','name',item.name,'sku',item.sku,'barcode',item.barcode,'description',coalesce(m.payload->>'description',''),
 'kind',CASE WHEN m.kind='product' THEN 'product' ELSE 'service' END,'available',true,'imageUrl',NULL,'stockTracked',m.kind='product','itemId',i,
 'quantity',coalesce((SELECT sum(quantity) FROM public.bf_stock WHERE cafe_id=c AND item_id=i AND erp_inventory_private.warehouse_allowed(c,warehouse_id,'read')),0),
 'category',coalesce(category,''),'categoryId',category_id,'unitName',unit_name,'unitFactor',f,'saleUnitFactor',sale_f,'units',units,
 'defaultPrice',coalesce(aldeem_pack_private.unit_own_price(c,i,unit_name),round(coalesce((m.payload->>'salePrice')::numeric,0)*f/sale_f,2)),
 'branchPriceStale',aldeem_pos_private.branch_price_stale(c,erp_branch_private.current_branch(c),i),
 'price',coalesce(aldeem_pack_private.unit_own_price(c,i,unit_name),aldeem_pos_private.branch_price(c,erp_branch_private.current_branch(c),i,f),round(coalesce((m.payload->>'salePrice')::numeric,0)*f/sale_f,2)),'minimumPrice',round(coalesce((m.payload->>'minimumPrice')::numeric,0)*f/sale_f,2),
 'discount',coalesce((m.payload->>'discount')::numeric,0),'discountKind',coalesce(m.payload->>'discountType','amount'),
 'vatRate',tax,'taxCategory',CASE WHEN tax=15 THEN 'S' ELSE coalesce(m.payload->>'taxCategory','Z') END,'exemptionReason',coalesce(m.payload->>'exemptionReason',''));
END $function$;

-- The units of a POS product with their barcode and their price at this point: the sale unit keeps the product's price;
-- another unit takes its own price, then the point price or branch price scaled to it, then the sale price scaled to it
CREATE OR REPLACE FUNCTION aldeem_pos_private.with_unit_codes(c uuid, pid uuid, i uuid, v jsonb) RETURNS jsonb
LANGUAGE sql STABLE SET search_path TO '' AS $$
  SELECT v || jsonb_build_object('unitCodes', coalesce((SELECT jsonb_agg(jsonb_build_object('name', x->>'name', 'factor', (x->>'factor')::numeric, 'barcode', iu.barcode,
      'price', CASE WHEN x->>'name' = v->>'unitName' THEN (v->>'price')::numeric ELSE coalesce(aldeem_pack_private.unit_own_price(c, i, x->>'name'),
        round(ip.price * (x->>'factor')::numeric / (v->>'unitFactor')::numeric, 2), aldeem_pos_private.branch_price(c, pt.branch_id, i, (x->>'factor')::numeric),
        round((v->>'defaultPrice')::numeric * (x->>'factor')::numeric / (v->>'unitFactor')::numeric, 2)) END) ORDER BY (x->>'factor')::numeric)
    FROM jsonb_array_elements(coalesce(v->'units', '[]'::jsonb)) x
    LEFT JOIN aldeem_pack_private.item_units iu ON iu.cafe_id = c AND iu.item_id = i AND iu.unit_name = x->>'name'
    LEFT JOIN aldeem_pos_private.points pt ON pt.cafe_id = c AND pt.id = pid
    LEFT JOIN aldeem_pos_private.item_prices ip ON ip.cafe_id = c AND ip.point_id = pid AND ip.item_id = i), '[]'::jsonb));
$$;

-- A POS product priced and counted in one of its units (the sale unit when none is given)
CREATE OR REPLACE FUNCTION aldeem_pos_private.stock_unit(c uuid, pid uuid, i uuid, u text) RETURNS jsonb
LANGUAGE plpgsql SET search_path TO '' AS $$
DECLARE v jsonb; s jsonb; f numeric; price numeric; w uuid;
BEGIN
  v := aldeem_pos_private.stock_product(c, pid, i);
  IF u IS NULL OR u = v->>'unitName' THEN RETURN v; END IF;
  s := erp_inventory_private.sale_item(c, i, u);
  f := (s->>'unitFactor')::numeric;
  SELECT (x->>'price')::numeric INTO price FROM jsonb_array_elements(aldeem_pos_private.with_unit_codes(c, pid, i, v)->'unitCodes') x WHERE x->>'name' = u;
  IF price IS NULL THEN RAISE EXCEPTION 'الوحدة غير متاحة للصنف' USING ERRCODE = '22023'; END IF;
  SELECT warehouse_id INTO w FROM aldeem_pos_private.points WHERE cafe_id = c AND id = pid;
  RETURN v || jsonb_build_object('unitName', u, 'unitFactor', f, 'price', price, 'defaultPrice', (s->>'defaultPrice')::numeric, 'minimumPrice', (s->>'minimumPrice')::numeric,
    'name', v->>'name', 'quantity', coalesce((SELECT quantity FROM public.bf_stock WHERE cafe_id = c AND warehouse_id = w AND item_id = i), 0) / f);
END $$;
REVOKE ALL ON FUNCTION aldeem_pos_private.with_unit_codes(uuid, uuid, uuid, jsonb), aldeem_pos_private.stock_unit(uuid, uuid, uuid, text) FROM PUBLIC;

CREATE OR REPLACE FUNCTION public.aldeem_invoice_catalog_lookup(p_cafe_id uuid, p_query text DEFAULT ''::text, p_ids uuid[] DEFAULT '{}'::uuid[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE term text; menu jsonb; items jsonb; metas jsonb; catalogs jsonb; categories jsonb;
BEGIN
 IF auth.uid() IS NULL OR (brand_finance_private.role_for(p_cafe_id) IS NULL OR NOT aldeem_people_private.section_allowed(p_cafe_id, ARRAY['sales-invoices','sales-quotes'], ARRAY['create','update']))
 OR NOT EXISTS(SELECT 1 FROM public.cafes WHERE id=p_cafe_id AND slug='khayal-aldeem')
 THEN RAISE EXCEPTION 'Access denied' USING ERRCODE='42501'; END IF;
 IF length(coalesce(p_query,''))>100 OR coalesce(cardinality(p_ids),0)>100 THEN RAISE EXCEPTION 'Invalid lookup'; END IF;
 term:='%'||replace(replace(replace(btrim(coalesce(p_query,'')),E'\\',E'\\\\'),'%',E'\\%'),'_',E'\\_')||'%';
 SELECT coalesce(jsonb_agg(r),'[]'::jsonb) INTO menu FROM (
  SELECT id,name,price,available,image_storage_path,category_id FROM public.menu_products
  WHERE cafe_id=p_cafe_id AND deleted_at IS NULL AND CASE WHEN cardinality(p_ids)>0 THEN id=ANY(p_ids)
  ELSE available AND (name ILIKE term OR description ILIKE term OR commerce_details->>'attributes' ILIKE term OR commerce_details->>'options' ILIKE term OR id::text=btrim(p_query)) END
  ORDER BY name,id LIMIT CASE WHEN cardinality(p_ids)>0 THEN cardinality(p_ids) ELSE 20 END
 ) r;
 SELECT coalesce(jsonb_agg(r),'[]'::jsonb) INTO items FROM (
  SELECT i.id,i.name,i.sku,i.barcode,i.unit FROM public.bf_items i
  LEFT JOIN public.erp_inventory_items m ON m.cafe_id=i.cafe_id AND m.item_id=i.id
  WHERE i.cafe_id=p_cafe_id AND i.active AND CASE WHEN cardinality(p_ids)>0 THEN i.id=ANY(p_ids)
  ELSE i.name ILIKE term OR i.sku ILIKE term OR i.barcode ILIKE term OR EXISTS(SELECT 1 FROM aldeem_pack_private.item_units iu WHERE iu.cafe_id=i.cafe_id AND iu.item_id=i.id AND iu.barcode ILIKE term) OR i.unit ILIKE term OR i.id::text=btrim(p_query)
   OR m.payload->>'flavor' ILIKE term OR m.payload->>'weight' ILIKE term OR m.payload->>'size' ILIKE term OR m.payload->>'volume' ILIKE term OR m.payload->>'attributes' ILIKE term OR m.payload->>'description' ILIKE term OR m.payload->>'tags' ILIKE term OR m.payload->>'secondaryName' ILIKE term OR m.payload->>'packaging' ILIKE term OR m.payload->>'shape' ILIKE term OR m.payload->>'seller' ILIKE term
   OR EXISTS(SELECT 1 FROM aldeem_purchase_private.supplier_items x JOIN public.bf_parties s ON s.cafe_id=x.cafe_id AND s.id=x.supplier_id WHERE x.cafe_id=i.cafe_id AND x.item_id=i.id AND (s.name ILIKE term OR x.supplier_sku ILIKE term))
   OR EXISTS(SELECT 1 FROM public.erp_inventory_catalogs t CROSS JOIN LATERAL jsonb_array_elements(t.payload->'units') u WHERE t.cafe_id=i.cafe_id AND t.id=m.unit_template_id AND u->>'name' ILIKE term) END
  ORDER BY i.name,i.id LIMIT CASE WHEN cardinality(p_ids)>0 THEN cardinality(p_ids) ELSE 20 END
 ) r;
 SELECT coalesce(jsonb_agg(r),'[]'::jsonb) INTO metas FROM (
  SELECT item_id,kind,payload,category_id,unit_template_id FROM public.erp_inventory_items
  WHERE cafe_id=p_cafe_id AND status='active' AND item_id IN(SELECT (x->>'id')::uuid FROM jsonb_array_elements(items) x)
 ) r;
 SELECT coalesce(jsonb_agg(r),'[]'::jsonb) INTO catalogs FROM (
  SELECT id,name,payload,active FROM public.erp_inventory_catalogs WHERE cafe_id=p_cafe_id AND id IN (
   SELECT (x->>'category_id')::uuid FROM jsonb_array_elements(metas) x UNION SELECT (x->>'unit_template_id')::uuid FROM jsonb_array_elements(metas) x)
 ) r;
 SELECT coalesce(jsonb_agg(r),'[]'::jsonb) INTO categories FROM (
  SELECT id,name FROM public.menu_categories WHERE cafe_id=p_cafe_id AND id IN(SELECT (x->>'category_id')::uuid FROM jsonb_array_elements(menu) x)
 ) r;
 RETURN jsonb_build_object('menu','[]'::jsonb,'items',items,'metas',metas,'catalogs',catalogs,'categories',categories,
 'unitCodes',coalesce((SELECT jsonb_agg(jsonb_build_object('itemId',iu.item_id,'unitName',iu.unit_name,'barcode',iu.barcode,'price',aldeem_pack_private.unit_own_price(p_cafe_id,iu.item_id,iu.unit_name)))
  FROM aldeem_pack_private.item_units iu WHERE iu.cafe_id=p_cafe_id AND iu.item_id IN(SELECT (x->>'id')::uuid FROM jsonb_array_elements(items) x)),'[]'::jsonb),
 'branchPrices',coalesce((SELECT jsonb_agg(jsonb_build_object('itemId',p.item_id,'price',p.price,'unitFactor',p.unit_factor,'stale',p.base_unit IS DISTINCT FROM i.unit))
 FROM aldeem_pos_private.branch_item_prices p JOIN public.bf_items i ON i.cafe_id=p.cafe_id AND i.id=p.item_id
 WHERE p.cafe_id=p_cafe_id AND p.branch_id=erp_branch_private.current_branch(p_cafe_id) AND p.item_id IN(SELECT (x->>'id')::uuid FROM jsonb_array_elements(items) x)),'[]'::jsonb));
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
  AND (coalesce(q,'')='' OR b.name ILIKE '%'||q||'%' OR b.sku ILIKE '%'||q||'%' OR b.barcode ILIKE '%'||q||'%' OR EXISTS(SELECT 1 FROM aldeem_pack_private.item_units iu WHERE iu.cafe_id=b.cafe_id AND iu.item_id=b.id AND iu.barcode ILIKE '%'||q||'%')
   OR m.payload->>'flavor' ILIKE '%'||q||'%' OR m.payload->>'weight' ILIKE '%'||q||'%' OR m.payload->>'packaging' ILIKE '%'||q||'%' OR m.payload->>'shape' ILIKE '%'||q||'%' OR m.payload->>'seller' ILIKE '%'||q||'%' OR m.payload->>'secondaryName' ILIKE '%'||q||'%'
   OR EXISTS(SELECT 1 FROM aldeem_purchase_private.supplier_items x JOIN public.bf_parties s ON s.cafe_id=x.cafe_id AND s.id=x.supplier_id WHERE x.cafe_id=b.cafe_id AND x.item_id=b.id AND (s.name ILIKE '%'||q||'%' OR x.supplier_sku ILIKE '%'||q||'%'))
   OR EXISTS(SELECT 1 FROM public.erp_inventory_catalogs t CROSS JOIN LATERAL jsonb_array_elements(t.payload->'units') u WHERE t.cafe_id=b.cafe_id AND t.id=m.unit_template_id AND u->>'name' ILIKE '%'||q||'%'))
 ORDER BY b.name,b.id LIMIT 100 LOOP
  answer:=answer||jsonb_build_array(aldeem_pos_private.with_unit_codes(c,p.id,i,aldeem_pos_private.stock_product(c,p.id,i)));
 END LOOP;
 RETURN answer;
END $function$;

CREATE OR REPLACE FUNCTION aldeem_pos_private.pending_stock_product(c uuid, r uuid, e jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
DECLARE pid uuid; v jsonb; perms jsonb; mode text; choice text; edited numeric;
BEGIN
 SELECT point_id INTO pid FROM aldeem_pos_private.requests
 WHERE cafe_id=c AND request_id=r AND actor=auth.uid() AND action='sale' AND result IS NULL;
 IF pid IS NULL THEN RAISE EXCEPTION 'طلب بيع المخزون غير متاح' USING ERRCODE='42501';END IF;
 v:=aldeem_pos_private.stock_unit(c,pid,(e->>'productId')::uuid,nullif(btrim(coalesce(e->>'unitName','')),''));
 IF NOT coalesce((v->>'available')::boolean,false) THEN RAISE EXCEPTION 'حدّث سعر الفرع بعد تغيير الوحدة الأساسية للصنف' USING ERRCODE='22023';END IF;
 mode:=nullif(e->>'priceEdit','');
 IF mode IS NOT NULL THEN
  IF mode NOT IN('price','value','gross') THEN RAISE EXCEPTION 'طريقة تعديل السعر غير صالحة' USING ERRCODE='22023';END IF;
  edited:=round((e->>'expectedUnitPrice')::numeric,4);
  IF edited IS NULL OR edited<0 THEN RAISE EXCEPTION 'أدخل سعرًا صحيحًا للصنف' USING ERRCODE='22023';END IF;
  IF edited IS DISTINCT FROM round((v->>'price')::numeric,4) THEN
   perms:=aldeem_pos_private.my_seller(c);
   choice:=perms->'choices'->>(CASE mode WHEN 'value' THEN 'القيمة' WHEN 'gross' THEN 'السعر شامل الضريبة' ELSE 'سعر البيع' END);
   IF perms IS NOT NULL AND coalesce(choice,'') NOT IN('تفعيل فقط','تفعيل مؤشر') THEN
    RAISE EXCEPTION 'تعديل السعر في الكاشير غير مسموح لك في تعريف البائع' USING ERRCODE='42501';
   END IF;
   IF edited<coalesce((v->>'minimumPrice')::numeric,0) THEN RAISE EXCEPTION 'السعر المعدل للصنف % أقل من الحد الأدنى %',v->>'name',v->>'minimumPrice' USING ERRCODE='22023';END IF;
   v:=v||jsonb_build_object('price',edited,'priceSource','edited');
  END IF;
 END IF;
 IF (v->>'price')::numeric<coalesce((v->>'minimumPrice')::numeric,0) THEN
  RAISE EXCEPTION 'سعر نقطة البيع أقل من الحد الأدنى للصنف' USING ERRCODE='22023';
 END IF;
 RETURN v;
END $function$;

COMMIT;
