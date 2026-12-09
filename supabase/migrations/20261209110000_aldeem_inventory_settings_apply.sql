-- Khayal Aldeem inventory settings audit (2026-12-09): every option left on «إعدادات المخزون والمنتجات», «إعدادات الباركود»,
-- «قوالب الوحدات» and «المستودعات الافتراضية للموظفين» of the Aldeem account now acts where it says. Aldeem only, other brands unchanged.
-- 1. Items defined from a warehouse page take the next product code (prefix and number) when no SKU is typed, and an EAN 13 account
--    refuses an invalid barcode there too; required extra product fields send the user to the products page.
-- 2. Warehouse movements, counts and disposals are numbered from «الرقم التالي للأذون والجرد» instead of a random code.
-- 3. The inventory settings save checks the Aldeem switches, refuses the credit sale release (Aldeem has no release screen, the
--    stock leaves with the invoice), and with «استخدام وحدات متعددة لكل صنف» off no new unit template is linked to a product.
--    A catalog name used twice in one list is refused with a clear message, and a unit template used by products is not disabled.
-- 4. «المستودعات الافتراضية للموظفين»: the sales invoice lists the employee's default warehouse first, and the purchase scope carries it.
-- 5. The cashier search also finds the secondary language name.
-- 6. aldeem_inventory_preferences: the inventory options the cashier, the sales invoice, the warehouses and the item card apply.
-- 7. «تجميع المنتجات وتفكيكها»: a gift box is assembled from its components (components out, box in at their cost) or taken apart
--    inside a warehouse, through the ERP bundle posting; a box is sold from its own stock as every stocked product.
-- 8. «اعتماد إذن المبيعات الآجلة قبل صرف المخزون»: a credit sales invoice reserves its quantity (the ERP sales requisition) and the
--    warehouse keeper with the approve right delivers or rejects it from the warehouse page. Reserved quantity is not sold, issued or
--    disposed of elsewhere while the negative stock policy refuses negatives, and the option is not switched off while one is pending.
-- 9. «إظهار الكمية المحجوزة والمتاحة»: the reservation counts in the ERP reserved quantity the item card shows, and the warehouse
--    stock and the invoice line read it.
-- 10. «حساب الجرد حتى تاريخ ورقة الجرد»: a warehouse count may be dated in the past and compares with the balance of that day.
-- 11. «الطلبات المخزنية»: when off, new supply requests between warehouses and new workshop orders are refused.
-- 12. «خيارات التسعير المتقدمة» is the same switch as «إظهار أقل سعر بيع للصنف» of the sales settings.
-- 13. «حساب تسوية المخزون الافتراضي» is used on a warehouse count, issue or disposal when no account is chosen.
-- 14. The item card shows the product's custom fields and its stock in the display unit of the inventory settings.
-- 15. The preferences carry the signed-in employee's warehouse and its branch, preselected on transfers, supply requests and workshop orders.
-- 16. The next product and document numbers are counters, not settings: advancing them leaves the settings revision as it is, so an
--     open settings page still saves after a product is defined or a movement is posted, and a settings save keeps the counters the
--     page did not change (the page sends the numbers it opened with as counterBase).
-- 17. Bundle assembly and disassembly documents appear in the warehouse movement history.
-- Rehearsed after 20261208230000..233000 and 20261209100000 in one transaction with ROLLBACK.
BEGIN;

CREATE FUNCTION pg_temp.patch(p_fn regprocedure, p_anchor text, p_replacement text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE d text := pg_get_functiondef(p_fn); n int := (length(d) - length(replace(d, p_anchor, ''))) / length(p_anchor);
BEGIN
  IF n <> 1 THEN RAISE EXCEPTION 'anchor in % found % times: %', p_fn, n, left(p_anchor, 90); END IF;
  EXECUTE replace(d, p_anchor, p_replacement);
END $$;

-- Helpers: the next product code and the next document code, advancing the counters exactly as the products page does
CREATE FUNCTION erp_inventory_private.aldeem_next_item_code(p_cafe uuid) RETURNS text LANGUAGE plpgsql SET search_path TO '' AS $$
DECLARE cfg jsonb; n bigint; v_code text;
BEGIN
  INSERT INTO public.erp_inventory_settings(cafe_id) VALUES(p_cafe) ON CONFLICT DO NOTHING;
  SELECT payload INTO cfg FROM public.erp_inventory_settings WHERE cafe_id=p_cafe FOR UPDATE;
  n:=coalesce((cfg->>'nextItemNumber')::bigint,1);
  LOOP
    v_code:=coalesce(cfg->>'itemPrefix','INV-')||lpad(n::text,6,'0'); n:=n+1;
    EXIT WHEN NOT EXISTS(SELECT 1 FROM public.bf_items WHERE cafe_id=p_cafe AND sku=v_code);
  END LOOP;
  UPDATE public.erp_inventory_settings SET payload=jsonb_set(payload,'{nextItemNumber}',to_jsonb(n)) WHERE cafe_id=p_cafe;
  RETURN v_code;
END $$;
CREATE FUNCTION erp_inventory_private.aldeem_next_document_code(p_cafe uuid, p_kind text) RETURNS text LANGUAGE plpgsql SET search_path TO '' AS $$
DECLARE cfg jsonb; n bigint; v_code text;
BEGIN
  INSERT INTO public.erp_inventory_settings(cafe_id) VALUES(p_cafe) ON CONFLICT DO NOTHING;
  SELECT payload INTO cfg FROM public.erp_inventory_settings WHERE cafe_id=p_cafe FOR UPDATE;
  n:=coalesce((cfg->>'nextDocumentNumber')::bigint,1);
  LOOP
    v_code:=CASE p_kind WHEN 'assembly' THEN 'ASM' WHEN 'disassembly' THEN 'DSM' ELSE upper(left(p_kind,3)) END||'-'||lpad(n::text,6,'0'); n:=n+1;
    EXIT WHEN NOT EXISTS(SELECT 1 FROM public.erp_inventory_documents q WHERE q.cafe_id=p_cafe AND q.kind=p_kind AND q.code=v_code);
  END LOOP;
  UPDATE public.erp_inventory_settings SET payload=jsonb_set(payload,'{nextDocumentNumber}',to_jsonb(n)) WHERE cafe_id=p_cafe;
  RETURN v_code;
END $$;
REVOKE ALL ON FUNCTION erp_inventory_private.aldeem_next_item_code(uuid), erp_inventory_private.aldeem_next_document_code(uuid,text) FROM PUBLIC, anon, authenticated, service_role;

-- 1. Warehouse item definition: product code, EAN 13 and required extra fields
SELECT pg_temp.patch($p$public.aldeem_pack_write(uuid,uuid,text,jsonb)$p$::regprocedure,
  $p$values(c,title,coalesce(nullif(btrim(p->>'sku'),''),'CT-'||d::text)$p$,
  $p$values(c,title,coalesce(nullif(btrim(p->>'sku'),''),erp_inventory_private.aldeem_next_item_code(c))$p$);
SELECT pg_temp.patch($p$public.aldeem_pack_write(uuid,uuid,text,jsonb)$p$::regprocedure,
  $p$if length(btrim(coalesce(p->>'barcode',''))) not between 1 and 64 then raise exception 'أدخل باركود الصنف'; end if;$p$,
  $p$if length(btrim(coalesce(p->>'barcode',''))) not between 1 and 64 then raise exception 'أدخل باركود الصنف'; end if;
      if (select payload->>'barcodeFormat' from public.erp_inventory_settings where cafe_id=c)='EAN13'
        and (case when btrim(p->>'barcode')~'^[0-9]{13}$' then btrim(p->>'barcode')<>erp_inventory_private.ean13(left(btrim(p->>'barcode'),12)) else true end)
        then raise exception 'رقم التحقق في باركود EAN 13 غير صالح'; end if;
      begin
        perform erp_inventory_private.validate_custom_values(coalesce((select payload->'itemFields' from public.erp_inventory_settings where cafe_id=c),'[]'::jsonb),'{}'::jsonb,c,null,'item');
      exception when raise_exception then
        raise exception 'أضف المنتج من صفحة المنتجات لإكمال حقوله الإضافية %', sqlerrm;
      end;$p$);
-- 2. Movement, count and disposal numbers
SELECT pg_temp.patch($p$public.aldeem_pack_write(uuid,uuid,text,jsonb)$p$::regprocedure,
  $p$code:='PK-'||d::text;$p$,
  $p$code:=erp_inventory_private.aldeem_next_document_code(c,case p_action when 'issue' then 'issue' when 'count' then 'stocktake' else 'receipt' end);$p$);
SELECT pg_temp.patch($p$public.aldeem_pack_write(uuid,uuid,text,jsonb)$p$::regprocedure,
  $p$'DS-'||d::text$p$,
  $p$erp_inventory_private.aldeem_next_document_code(c,'issue')$p$);

-- 3. The inventory settings and catalogs of the Aldeem account
SELECT pg_temp.patch($p$erp_branch_private.erp_inventory_write_before_scope(uuid,jsonb)$p$::regprocedure,
  $p$ r:=erp_inventory_private.erp_inventory_write_before_lifecycle(p_cafe,p_command);$p$,
  $p$ IF EXISTS(SELECT 1 FROM public.cafes WHERE id=p_cafe AND slug='khayal-aldeem') THEN
  IF a='settings' THEN
   FOREACH k IN ARRAY ARRAY['multiUnits','secondaryLanguage','embeddedBarcode','barcodeMerge','trackingEnabled','salesRequisitions','stockRequests','advancedPricing'] LOOP IF p?k AND jsonb_typeof(p->k) IS DISTINCT FROM 'boolean' THEN RAISE EXCEPTION 'راجع خيارات المخزون';END IF;END LOOP;
   IF coalesce(p->'salesRequisitions','false'::jsonb)<>'true'::jsonb AND cfg->'salesRequisitions'='true'::jsonb AND EXISTS(SELECT 1 FROM public.erp_sales_requisitions r JOIN public.erp_sales_requisition_lines sl ON sl.request_id=r.id
     WHERE r.cafe_id=p_cafe AND sl.quantity-sl.delivered-sl.cancelled>0 AND NOT EXISTS(SELECT 1 FROM public.erp_sales_requisition_events e WHERE e.cafe_id=r.cafe_id AND e.request_id=r.id AND e.action='reject'))
     THEN RAISE EXCEPTION 'توجد أذون صرف مبيعات معلقة اعتمدها أو ارفضها من صفحة المستودع قبل الإيقاف';END IF;
   IF p ? 'advancedPricing' THEN
    UPDATE brand_finance_private.aldeem_sales_policies SET policy=jsonb_set(policy,'{minimumPrice}',p->'advancedPricing'),revision=revision+1,updated_by=auth.uid(),updated_at=now()
     WHERE cafe_id=p_cafe AND policy->'minimumPrice' IS DISTINCT FROM p->'advancedPricing';
   END IF;
   IF coalesce(p->>'barcodeFormat','CODE128') NOT IN('CODE128','EAN13') THEN RAISE EXCEPTION 'نوع الباركود غير صالح';END IF;
   IF p ? 'displayUnit' AND coalesce(p->>'displayUnit','') NOT IN('base','buy','sale') THEN RAISE EXCEPTION 'وحدة عرض الرصيد غير صالحة';END IF;
   IF p ? 'allowNegative' AND jsonb_typeof(p->'allowNegative') NOT IN('boolean','null') THEN RAISE EXCEPTION 'راجع خيار المخزون السالب';END IF;
   IF p ? 'barcodeWeightDivisor' AND (CASE WHEN jsonb_typeof(p->'barcodeWeightDivisor')='number' THEN (p->>'barcodeWeightDivisor')::numeric<=0 ELSE true END)
     OR p ? 'barcodePriceDivisor' AND (CASE WHEN jsonb_typeof(p->'barcodePriceDivisor')='number' THEN (p->>'barcodePriceDivisor')::numeric<=0 ELSE true END)
     THEN RAISE EXCEPTION 'قيمة تقسيم الوزن والعملة يجب أن تكون أكبر من صفر';END IF;
   IF p ? 'nextItemNumber' AND jsonb_typeof(p->'nextItemNumber') IS DISTINCT FROM 'number' OR p ? 'nextDocumentNumber' AND jsonb_typeof(p->'nextDocumentNumber') IS DISTINCT FROM 'number'
     OR (CASE WHEN jsonb_typeof(p->'nextItemNumber')='number' THEN (p->>'nextItemNumber')::numeric<>trunc((p->>'nextItemNumber')::numeric) ELSE false END)
     OR (CASE WHEN jsonb_typeof(p->'nextDocumentNumber')='number' THEN (p->>'nextDocumentNumber')::numeric<>trunc((p->>'nextDocumentNumber')::numeric) ELSE false END)
     THEN RAISE EXCEPTION 'الأرقام التالية أعداد صحيحة تبدأ من ١';END IF;
  ELSIF a='item' THEN
   IF cfg->>'multiUnits'='false' AND nullif(p->>'unitTemplateId','') IS NOT NULL
     AND (p->>'unitTemplateId')::uuid IS DISTINCT FROM (SELECT unit_template_id FROM public.erp_inventory_items WHERE cafe_id=p_cafe AND item_id=i)
     THEN RAISE EXCEPTION 'الوحدات المتعددة موقوفة من إعدادات المخزون فلا يُربط قالب وحدات جديد';END IF;
  ELSIF a IN('import_items','catalog') THEN
   IF cfg->>'multiUnits'='false' AND (a='import_items' OR p->>'kind'='group') AND EXISTS(SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(p->(CASE a WHEN 'import_items' THEN 'rows' ELSE 'items' END))='array' THEN p->(CASE a WHEN 'import_items' THEN 'rows' ELSE 'items' END) ELSE '[]'::jsonb END) x
     WHERE nullif(x->>'unitTemplateId','') IS NOT NULL AND x->>'unitTemplateId' IS DISTINCT FROM (SELECT m.unit_template_id::text FROM public.erp_inventory_items m WHERE m.cafe_id=p_cafe AND m.item_id::text=nullif(x->>'id','')))
     THEN RAISE EXCEPTION 'الوحدات المتعددة موقوفة من إعدادات المخزون فلا يُربط قالب وحدات جديد';END IF;
   IF a='catalog' AND EXISTS(SELECT 1 FROM public.erp_inventory_catalogs q WHERE q.cafe_id=p_cafe AND q.kind=p->>'kind' AND q.name=btrim(coalesce(p->>'name','')) AND q.id IS DISTINCT FROM i) THEN RAISE EXCEPTION 'يوجد سجل بنفس الاسم في هذه القائمة';END IF;
   IF a='catalog' AND p->>'kind'='unit_template' AND i IS NOT NULL AND p->'active'='false'::jsonb AND EXISTS(SELECT 1 FROM public.erp_inventory_items WHERE cafe_id=p_cafe AND unit_template_id=i) THEN RAISE EXCEPTION 'قالب الوحدات مرتبط بمنتجات فلا يُعطّل';END IF;
  END IF;
 END IF;
 r:=erp_inventory_private.erp_inventory_write_before_lifecycle(p_cafe,p_command);$p$);

-- 4. The employee's default warehouse first on the sales invoice, and in the purchase scope
SELECT pg_temp.patch($p$public.aldeem_invoice_payment_options(uuid)$p$::regprocedure,
  $p$jsonb_agg(w ORDER BY w.name)$p$,
  $p$jsonb_agg(w ORDER BY (w.id IS NOT DISTINCT FROM erp_inventory_private.default_warehouse(p_cafe_id)) DESC, w.name)$p$);
SELECT pg_temp.patch($p$public.aldeem_purchase_scope(uuid,text)$p$::regprocedure,
  $p$'warehouses', to_jsonb(aldeem_purchase_private.branch_warehouses(p_cafe)));$p$,
  $p$'warehouses', to_jsonb(aldeem_purchase_private.branch_warehouses(p_cafe)),
    'defaultWarehouse', erp_inventory_private.default_warehouse(p_cafe));$p$);

-- 5. Cashier search by the secondary language name
SELECT pg_temp.patch($p$aldeem_pos_private.stock_catalog(uuid,uuid,text)$p$::regprocedure,
  $p$OR m.payload->>'seller' ILIKE '%'||q||'%'$p$,
  $p$OR m.payload->>'seller' ILIKE '%'||q||'%' OR m.payload->>'secondaryName' ILIKE '%'||q||'%'$p$);

-- 6. The options the cashier and the sales invoice apply
CREATE FUNCTION public.aldeem_inventory_preferences(p_cafe uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE cfg jsonb; dw uuid;
BEGIN
  IF auth.uid() IS NULL OR NOT EXISTS(SELECT 1 FROM public.cafes WHERE id=p_cafe AND slug='khayal-aldeem') OR brand_finance_private.role_for(p_cafe) IS NULL THEN
    RAISE EXCEPTION 'Access denied' USING ERRCODE='42501';
  END IF;
  SELECT payload INTO cfg FROM public.erp_inventory_settings WHERE cafe_id=p_cafe;
  cfg:=coalesce(cfg,'{}'::jsonb);
  -- The warehouse of the signed-in employee in «مستودعات الموظفين», and the branch of that warehouse for the workshop order
  SELECT d.warehouse_id INTO dw FROM public.erp_inventory_employee_warehouses d JOIN public.erp_hr_employees e ON e.cafe_id=d.cafe_id AND e.id=d.employee_id
    JOIN public.bf_warehouses w ON w.cafe_id=d.cafe_id AND w.id=d.warehouse_id WHERE d.cafe_id=p_cafe AND e.user_id=auth.uid() AND e.active AND w.active LIMIT 1;
  RETURN jsonb_strip_nulls(jsonb_build_object('embeddedBarcode',cfg->'embeddedBarcode','barcodePattern',cfg->'barcodePattern',
    'barcodeWeightDivisor',cfg->'barcodeWeightDivisor','barcodePriceDivisor',cfg->'barcodePriceDivisor','barcodeMerge',cfg->'barcodeMerge',
    'barcodeFormat',cfg->'barcodeFormat','multiUnits',cfg->'multiUnits',
    'bundlesEnabled',cfg->'bundlesEnabled','salesRequisitions',cfg->'salesRequisitions','showAvailableStock',cfg->'showAvailableStock',
    'countByDate',cfg->'countByDate','stockRequests',cfg->'stockRequests','displayUnit',cfg->'displayUnit','itemFields',cfg->'itemFields',
    'advancedPricing',(SELECT policy->'minimumPrice' FROM brand_finance_private.aldeem_sales_policies WHERE cafe_id=p_cafe),
    'defaultWarehouse',dw,'defaultBranch',(SELECT st.branch_id FROM aldeem_pack_private.sites st WHERE st.cafe_id=p_cafe AND st.warehouse_id=dw),
    'defaultAdjustmentAccount',(SELECT jsonb_build_object('id',a.id,'name',a.name,'code',a.code,'kind',a.kind) FROM public.bf_accounts a
      WHERE a.cafe_id=p_cafe AND a.id=nullif(cfg->>'defaultAdjustmentAccountId','')::uuid AND a.active AND NOT a.frozen AND NOT a.is_group AND a.deleted_at IS NULL)));
END $$;
REVOKE ALL ON FUNCTION public.aldeem_inventory_preferences(uuid) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.aldeem_inventory_preferences(uuid) TO authenticated;

-- A posting of several items inside one warehouse (bundle assembly, a sales requisition delivery): the warehouse accepts the
-- movements of this transaction only, the row is removed before the action returns
CREATE TABLE aldeem_pack_private.batch_postings(
  cafe_id uuid NOT NULL, doc_id uuid NOT NULL, warehouse_id uuid NOT NULL, posting_transaction bigint NOT NULL,
  PRIMARY KEY(cafe_id, doc_id), FOREIGN KEY(cafe_id, warehouse_id) REFERENCES aldeem_pack_private.sites(cafe_id, warehouse_id));
REVOKE ALL ON aldeem_pack_private.batch_postings FROM PUBLIC, anon, authenticated, service_role;
-- No role but the owner of the warehouse functions reads or writes it: row security without a policy refuses everyone else
ALTER TABLE aldeem_pack_private.batch_postings ENABLE ROW LEVEL SECURITY;
SELECT pg_temp.patch($p$aldeem_pack_private.guard_movement()$p$::regprocedure,
  $p$    then raise exception 'سجل حركة هذا المستودع من مستودعات الديم'; end if;$p$,
  $p$    and not exists(select from aldeem_pack_private.batch_postings bp where (bp.cafe_id,bp.warehouse_id)=(new.cafe_id,new.warehouse_id) and bp.posting_transaction=txid_current_if_assigned())
    then raise exception 'سجل حركة هذا المستودع من مستودعات الديم'; end if;$p$);
SELECT pg_temp.patch($p$erp_inventory_private.warehouse_allowed(uuid,uuid,text)$p$::regprocedure,
  $p$    return 'owner'=any(aldeem_pack_private.rights(p_cafe,p_warehouse));$p$,
  $p$    if p_action='write' and exists(select from aldeem_pack_private.batch_postings where cafe_id=p_cafe and warehouse_id=p_warehouse and posting_transaction=txid_current_if_assigned()) then return true; end if;
    return 'owner'=any(aldeem_pack_private.rights(p_cafe,p_warehouse));$p$);

-- 8/9. The quantity a pending sales requisition holds in a warehouse; the ERP reserved quantity adds it for the Aldeem account
CREATE FUNCTION aldeem_pack_private.sales_pending(c uuid, w uuid, i uuid, exclude_request uuid DEFAULT NULL) RETURNS numeric LANGUAGE sql STABLE SET search_path TO '' AS $$
  SELECT coalesce(sum(l.quantity-l.delivered-l.cancelled),0) FROM public.erp_sales_requisitions r JOIN public.erp_sales_requisition_lines l ON l.cafe_id=r.cafe_id AND l.request_id=r.id
  WHERE r.cafe_id=c AND r.warehouse_id=w AND l.item_id=i AND l.quantity-l.delivered-l.cancelled>0 AND r.id IS DISTINCT FROM exclude_request
    AND NOT EXISTS(SELECT 1 FROM public.erp_sales_requisition_events e WHERE e.cafe_id=r.cafe_id AND e.request_id=r.id AND e.action='reject')
$$;
REVOKE ALL ON FUNCTION aldeem_pack_private.sales_pending(uuid,uuid,uuid,uuid) FROM PUBLIC, anon, authenticated, service_role;
SELECT pg_temp.patch($p$erp_inventory_private.reserved(uuid,uuid,uuid,uuid)$p$::regprocedure,
  $p$ SELECT coalesce(sum(l.quantity*l.factor),0) FROM$p$,
  $p$ SELECT coalesce((SELECT aldeem_pack_private.sales_pending(c,w,i,exclude_request) WHERE EXISTS(SELECT 1 FROM public.cafes WHERE id=c AND slug='khayal-aldeem')),0)+coalesce(sum(l.quantity*l.factor),0) FROM$p$);
-- A credit invoice reserves only what is available, a sale does not take a reserved quantity, while negatives are refused
SELECT pg_temp.patch($p$erp_sales_requisition_private.capture(bf_document_lines)$p$::regprocedure,
  $p$amount:=n.quantity*n.stock_unit_factor;IF amount<=0 OR amount>1000000 OR amount<>round(amount,3)THEN RAISE EXCEPTION 'كمية إذن الصرف غير صالحة';END IF;$p$,
  $p$amount:=n.quantity*n.stock_unit_factor;IF amount<=0 OR amount>1000000 OR amount<>round(amount,3)THEN RAISE EXCEPTION 'كمية إذن الصرف غير صالحة';END IF;
  IF EXISTS(SELECT 1 FROM public.cafes WHERE id=n.cafe_id AND slug='khayal-aldeem') AND (SELECT payload->>'allowNegative' FROM public.erp_inventory_settings WHERE cafe_id=n.cafe_id)='false'
   AND coalesce((SELECT quantity FROM public.bf_stock WHERE cafe_id=n.cafe_id AND item_id=n.inventory_item_id AND warehouse_id=d.warehouse_id),0)-erp_inventory_private.reserved(n.cafe_id,n.inventory_item_id,d.warehouse_id)<amount
   THEN RAISE EXCEPTION 'الكمية المتاحة بعد المحجوز لأذون المبيعات لا تكفي';END IF;$p$);
SELECT pg_temp.patch($p$brand_finance_private.stock_move(uuid,uuid,uuid,uuid,numeric,numeric)$p$::regprocedure,
  $p$THEN RAISE EXCEPTION 'إعدادات المخزون تمنع الكمية السالبة';END IF;$p$,
  $p$THEN RAISE EXCEPTION 'إعدادات المخزون تمنع الكمية السالبة';END IF;
 IF policy->>'allowNegative'='false' AND p_quantity<0 AND EXISTS(SELECT 1 FROM public.cafes WHERE id=p_cafe AND slug='khayal-aldeem')
  AND EXISTS(SELECT 1 FROM public.bf_documents x WHERE x.cafe_id=p_cafe AND x.id=p_doc AND x.kind='sale')
  AND coalesce((SELECT quantity FROM public.bf_stock WHERE cafe_id=p_cafe AND item_id=p_item AND warehouse_id=p_warehouse),0)-erp_inventory_private.reserved(p_cafe,p_item,p_warehouse)+p_quantity<0
  THEN RAISE EXCEPTION 'الكمية المتاحة بعد المحجوز لأذون المبيعات لا تكفي';END IF;$p$);
-- A warehouse issue, disposal or count never takes the reserved quantity; a count by date compares with the balance of its day
SELECT pg_temp.patch($p$aldeem_pack_private.apply_post(uuid,uuid)$p$::regprocedure,
  $p$  if delta+qty<0 then raise exception 'الكمية المطلوبة تتجاوز المتوفر'; end if;$p$,
  $p$  if delta+qty<0 then raise exception 'الكمية المطلوبة تتجاوز المتوفر'; end if;
  if delta<0 and qty+delta<aldeem_pack_private.sales_pending(c,p.warehouse_id,p.item_id) then raise exception 'الكمية محجوزة لأذون صرف المبيعات'; end if;$p$);
SELECT pg_temp.patch($p$aldeem_pack_private.apply_post(uuid,uuid)$p$::regprocedure,
  $p$  if p.operation='count' then
    if qty<>line.expected_quantity or$p$,
  $p$  if p.operation='count' and doc.payload->>'countByDate'='true' then
    if erp_inventory_private.quantity_at(c,p.item_id,p.warehouse_id,doc.effective_on)<>line.expected_quantity then raise exception 'تغير رصيد يوم الجرد بعد العد أعد تسجيل الجرد'; end if;
    delta:=line.counted_quantity-line.expected_quantity;
  elsif p.operation='count' then
    if qty<>line.expected_quantity or$p$);
SELECT pg_temp.patch($p$aldeem_pack_private.apply_post(uuid,uuid)$p$::regprocedure,
  $p$  if exists(select from public.erp_inventory_documents x join aldeem_pack_private.postings y$p$,
  $p$  if (doc.payload->>'countByDate' is distinct from 'true') and exists(select from public.erp_inventory_documents x join aldeem_pack_private.postings y$p$);

-- 10. The warehouse count: dated in the past and compared with that day's balance when «حساب الجرد حتى تاريخ ورقة الجرد» is on
SELECT pg_temp.patch($p$public.aldeem_pack_write(uuid,uuid,text,jsonb)$p$::regprocedure,
  $p$    if p_action='count' and qty>counted and price<=0 then$p$,
  $p$    if p_action='count' and (select payload->>'countByDate' from public.erp_inventory_settings where cafe_id=c)='true' then counted:=erp_inventory_private.quantity_at(c,i,w,edate); end if;
    if p_action='count' and qty>counted and price<=0 then$p$);
SELECT pg_temp.patch($p$public.aldeem_pack_write(uuid,uuid,text,jsonb)$p$::regprocedure,
  $p$    if p_action='count' and edate<>(now() at time zone 'Asia/Riyadh')::date then$p$,
  $p$    if p_action='count' and edate<>(now() at time zone 'Asia/Riyadh')::date and (select payload->>'countByDate' from public.erp_inventory_settings where cafe_id=c) is distinct from 'true' then$p$);
SELECT pg_temp.patch($p$public.aldeem_pack_write(uuid,uuid,text,jsonb)$p$::regprocedure,
  $p$jsonb_build_object('note',note,'accountId',offset_id,'packaging',p_action,'costCenterId',site.center_id)$p$,
  $p$jsonb_build_object('note',note,'accountId',offset_id,'packaging',p_action,'costCenterId',site.center_id)||case when p_action='count' and (select payload->>'countByDate' from public.erp_inventory_settings where cafe_id=c)='true' then '{"countByDate":true}'::jsonb else '{}'::jsonb end$p$);

-- 13. The default adjustment account on a count, an issue or a disposal without a chosen account
SELECT pg_temp.patch($p$public.aldeem_pack_write(uuid,uuid,text,jsonb)$p$::regprocedure,
  $p$    offset_id:=nullif(p->>'account','')::uuid;
    if not exists(select from public.bf_accounts a where a.cafe_id=c and a.id=offset_id and a.active and not a.is_group and not a.frozen and a.deleted_at is null and
        ((p_action='opening'$p$,
  $p$    offset_id:=coalesce(nullif(p->>'account','')::uuid,case when p_action in ('count','issue') then nullif((select payload->>'defaultAdjustmentAccountId' from public.erp_inventory_settings where cafe_id=c),'')::uuid end);
    if not exists(select from public.bf_accounts a where a.cafe_id=c and a.id=offset_id and a.active and not a.is_group and not a.frozen and a.deleted_at is null and
        ((p_action='opening'$p$);
SELECT pg_temp.patch($p$public.aldeem_pack_write(uuid,uuid,text,jsonb)$p$::regprocedure,
  $p$    offset_id:=nullif(p->>'account','')::uuid;
    if not exists(select from public.bf_accounts a where a.cafe_id=c and a.id=offset_id and a.active and not a.is_group and not a.frozen and a.deleted_at is null and a.kind='expense')$p$,
  $p$    offset_id:=coalesce(nullif(p->>'account','')::uuid,nullif((select payload->>'defaultAdjustmentAccountId' from public.erp_inventory_settings where cafe_id=c),'')::uuid);
    if not exists(select from public.bf_accounts a where a.cafe_id=c and a.id=offset_id and a.active and not a.is_group and not a.frozen and a.deleted_at is null and a.kind='expense')$p$);

-- 7/8. Bundle assembly and disassembly, and the sales requisition delivery or rejection, from the warehouse page
SELECT pg_temp.patch($p$public.aldeem_pack_write(uuid,uuid,text,jsonb)$p$::regprocedure,
  $p$when 'reject_disposal' then 'approve' end;$p$,
  $p$when 'reject_disposal' then 'approve' when 'assembly' then 'issue' when 'disassembly' then 'issue' when 'deliver_sale' then 'approve' when 'reject_sale' then 'approve' end;$p$);
SELECT pg_temp.patch($p$public.aldeem_pack_write(uuid,uuid,text,jsonb)$p$::regprocedure,
  $p$  elsif p_action in ('approve','cancel_count') then$p$,
  $p$  elsif p_action in ('assembly','disassembly') then
    -- Components leave and the box enters at their cost (assembly), or the box leaves and its cost is shared by the components' average cost
    if not ('owner'=any(perm) or perm @> array['issue','receipt']) then raise exception 'التجميع والتفكيك يحتاجان صلاحيتي الوارد والصادر في المستودع' using errcode='42501'; end if;
    if (select payload->>'bundlesEnabled' from public.erp_inventory_settings where cafe_id=c) is distinct from 'true' then raise exception 'فعّل تجميع المنتجات وتفكيكها من إعدادات المخزون'; end if;
    qty:=(p->>'quantity')::numeric; edate:=(p->>'date')::date;
    if qty is null or qty<=0 or qty>1000000 or round(qty,3)<>qty or edate is null or length(note)>1000 then raise exception 'راجع الكمية والتاريخ'; end if;
    perform erp_inventory_private.assert_open(c,edate);
    if edate>(now() at time zone 'Asia/Riyadh')::date then raise exception 'اختر تاريخ اليوم أو تاريخًا سابقًا'; end if;
    if not exists(select from public.erp_inventory_items m join public.bf_items b on (b.cafe_id,b.id)=(m.cafe_id,m.item_id)
        where m.cafe_id=c and m.item_id=i and m.kind='product' and m.status='active' and b.active and jsonb_typeof(m.payload->'bundleComponents')='array' and jsonb_array_length(m.payload->'bundleComponents')>0)
      then raise exception 'اختر منتجًا مركبًا له مكونات من محرر المنتج'; end if;
    insert into aldeem_pack_private.products(cafe_id,warehouse_id,item_id,minimum,notes) values(c,w,i,0,'') on conflict do nothing;
    code:=erp_inventory_private.aldeem_next_document_code(c,p_action);
    insert into public.erp_inventory_documents(id,cafe_id,code,kind,status,warehouse_id,effective_on,payload,created_by)
      values(d,c,code,p_action,'draft',w,edate,jsonb_build_object('note',note,'bundleItemId',i,'bundleQuantity',qty,'packaging',p_action,'costCenterId',site.center_id),auth.uid());
    insert into public.erp_inventory_lines(cafe_id,document_id,item_id,quantity,unit_name,unit_cost,position)
      select c,d,b.id,round((x.value->>'quantity')::numeric*qty,3),b.unit,coalesce(st.average_cost,0),x.ordinality::int
      from jsonb_array_elements((select payload->'bundleComponents' from public.erp_inventory_items where cafe_id=c and item_id=i)) with ordinality x
      join public.bf_items b on b.cafe_id=c and b.id=(x.value->>'itemId')::uuid
      left join public.bf_stock st on st.cafe_id=c and st.warehouse_id=w and st.item_id=b.id;
    insert into aldeem_pack_private.batch_postings values(c,d,w,txid_current());
    perform erp_inventory_private.post_bundle(c,d);
    delete from aldeem_pack_private.batch_postings where cafe_id=c and doc_id=d;
    result:=d;
  elsif p_action in ('deliver_sale','reject_sale') then
    d:=nullif(p->>'document','')::uuid;
    if not exists(select from public.erp_sales_requisitions where cafe_id=c and id=d and warehouse_id=w)
      or exists(select from public.erp_sales_requisition_events where cafe_id=c and request_id=d and action='reject')
      then raise exception 'إذن صرف المبيعات غير متاح أو معالج مسبقًا'; end if;
    if (select revision from public.erp_sales_requisitions where cafe_id=c and id=d) is distinct from (p->>'revision')::int then raise exception 'تغير إذن الصرف أعد تحميل الصفحة' using errcode='40001'; end if;
    if p_action='deliver_sale' then
      -- the stock reservation guard lets this requisition take the quantity it holds, as an ERP reservation does
      insert into aldeem_pack_private.batch_postings values(c,d,w,txid_current());
      insert into erp_inventory_private.reservation_context values(txid_current(),c,d);
      perform erp_sales_requisition_private.deliver(c,jsonb_build_object('id',d,'revision',(p->>'revision')::int,'date',(now() at time zone 'Asia/Riyadh')::date,'note',note,
        'lines',coalesce((select jsonb_agg(jsonb_build_object('id',l.id,'quantity',l.quantity-l.delivered-l.cancelled)) from public.erp_sales_requisition_lines l where l.cafe_id=c and l.request_id=d and l.quantity-l.delivered-l.cancelled>0),'[]'::jsonb)));
      delete from erp_inventory_private.reservation_context where transaction_id=txid_current() and cafe_id=c;
      delete from aldeem_pack_private.batch_postings where cafe_id=c and doc_id=d;
    else
      if length(btrim(coalesce(p->>'reason',''))) not between 5 and 500 then raise exception 'اكتب سبب رفض الإذن بخمسة أحرف على الأقل'; end if;
      insert into public.erp_sales_requisition_events(cafe_id,request_id,action,payload,actor) values(c,d,'reject',jsonb_build_object('reason',btrim(p->>'reason')),auth.uid());
      update public.erp_sales_requisitions set revision=revision+1 where cafe_id=c and id=d;
    end if;
    result:=d;
  elsif p_action in ('approve','cancel_count') then$p$);

-- 7/8/9. The warehouse page reads the boxes, the sales requisitions and the reserved quantity
SELECT pg_temp.patch($p$public.aldeem_pack_read(uuid,text,uuid)$p$::regprocedure,
  $p$'quantity',coalesce(st.quantity,0),'price',coalesce(st.average_cost,0)$p$,
  $p$'quantity',coalesce(st.quantity,0),'reserved',erp_inventory_private.reserved(c,i.id,w),'price',coalesce(st.average_cost,0)$p$);
SELECT pg_temp.patch($p$public.aldeem_pack_read(uuid,text,uuid)$p$::regprocedure,
  $p$  elsif p_mode in ('stock','report') and (p_mode='stock' or 'report'=any(perm)) then$p$,
  $p$  elsif p_mode='bundles' and perm && array['issue','receipt','owner'] then
    -- Boxes with their components, the stock of each in this warehouse, and the last assembly documents
    return jsonb_build_object('items',coalesce((select jsonb_agg(jsonb_build_object('id',b.id,'name',b.name,'sku',b.sku,'unit',coalesce(nullif(btrim(b.unit),''),'وحدة'),
        'quantity',coalesce(st.quantity,0),
        'components',(select coalesce(jsonb_agg(jsonb_build_object('id',x.id,'name',x.name,'unit',coalesce(nullif(btrim(x.unit),''),'وحدة'),'perUnit',(cmp.value->>'quantity')::numeric,
            'quantity',coalesce(xs.quantity,0),'cost',coalesce(xs.average_cost,0)) order by cmp.ordinality),'[]'::jsonb)
          from jsonb_array_elements(m.payload->'bundleComponents') with ordinality cmp
          join public.bf_items x on x.cafe_id=c and x.id=(cmp.value->>'itemId')::uuid
          left join public.bf_stock xs on (xs.cafe_id,xs.warehouse_id,xs.item_id)=(c,w,x.id))) order by b.name)
      from public.erp_inventory_items m join public.bf_items b on (b.cafe_id,b.id)=(m.cafe_id,m.item_id)
      left join public.bf_stock st on (st.cafe_id,st.warehouse_id,st.item_id)=(c,w,b.id)
      where m.cafe_id=c and m.kind='product' and m.status='active' and b.active and jsonb_typeof(m.payload->'bundleComponents')='array' and jsonb_array_length(m.payload->'bundleComponents')>0),'[]'::jsonb),
      'recent',coalesce((select jsonb_agg(q.obj order by q.created_at desc) from (
        select jsonb_build_object('id',doc.id,'code',doc.code,'kind',doc.kind,'date',doc.effective_on,'status',doc.status,'item',bi.name,'quantity',(doc.payload->>'bundleQuantity')::numeric,
          'cost',(doc.payload->>'actualCost')::numeric,'createdBy',aldeem_pack_private.person(c,doc.created_by)) obj,doc.created_at
        from public.erp_inventory_documents doc left join public.bf_items bi on bi.cafe_id=c and bi.id=nullif(doc.payload->>'bundleItemId','')::uuid
        where doc.cafe_id=c and doc.warehouse_id=w and doc.kind in ('assembly','disassembly') order by doc.created_at desc limit 20) q),'[]'::jsonb));
  elsif p_mode='sales' and perm && array['approve','owner'] then
    -- Credit invoices waiting for their stock: what each line still needs and the stock of this warehouse
    return coalesce((select jsonb_agg(q.obj order by q.created_at) from (
      select jsonb_build_object('id',r.id,'revision',r.revision,'invoiceId',r.invoice_id,'invoice',f.number,'date',(f.created_at at time zone 'Asia/Riyadh')::date,'customer',pt.name,
        'status',case when rj.id is not null then 'rejected' else 'pending' end,'reason',rj.payload->>'reason','rejectedBy',aldeem_pack_private.person(c,rj.actor),
        'lines',(select jsonb_agg(jsonb_build_object('id',l.id,'name',bi.name,'unit',coalesce(nullif(btrim(bi.unit),''),'وحدة'),'quantity',l.quantity,'delivered',l.delivered,
            'remaining',l.quantity-l.delivered-l.cancelled,'returnQuantity',round((l.quantity-l.delivered-l.cancelled)/nullif(l.factor,0),3),'stock',coalesce(st.quantity,0)) order by bi.name)
          from public.erp_sales_requisition_lines l join public.bf_items bi on bi.cafe_id=c and bi.id=l.item_id
          left join public.bf_stock st on (st.cafe_id,st.warehouse_id,st.item_id)=(c,w,l.item_id)
          where l.cafe_id=c and l.request_id=r.id)) obj,r.created_at
      from public.erp_sales_requisitions r join public.bf_documents f on f.cafe_id=r.cafe_id and f.id=r.invoice_id
      left join public.bf_parties pt on pt.cafe_id=c and pt.id=f.party_id
      left join lateral (select e.id,e.payload,e.actor from public.erp_sales_requisition_events e where e.cafe_id=c and e.request_id=r.id and e.action='reject' order by e.created_at desc limit 1) rj on true
      where r.cafe_id=c and r.warehouse_id=w and exists(select from public.erp_sales_requisition_lines l where l.cafe_id=c and l.request_id=r.id and l.quantity-l.delivered-l.cancelled>0)
      order by r.created_at limit 200) q),'[]'::jsonb);
  elsif p_mode in ('stock','report') and (p_mode='stock' or 'report'=any(perm)) then$p$);

-- 9. The invoice line reads the available quantity when «إظهار الكمية المحجوزة والمتاحة» is on
SELECT pg_temp.patch($p$public.aldeem_invoice_item_stock(uuid[],uuid)$p$::regprocedure,
  $p$jsonb_build_object('itemId', i.id, 'quantity', coalesce(s.quantity, 0))$p$,
  $p$jsonb_build_object('itemId', i.id, 'quantity', coalesce(s.quantity, 0), 'reserved', erp_inventory_private.reserved(c, i.id, p_warehouse))$p$);

-- 11. «الطلبات المخزنية»: supply requests between warehouses and workshop orders follow the switch (on unless switched off)
SELECT pg_temp.patch($p$public.aldeem_transfer_write(uuid,uuid,text,jsonb)$p$::regprocedure,
  $p$IF v_kind NOT IN ('transfer', 'request') OR src IS NULL OR dst IS NULL OR src = dst THEN RAISE EXCEPTION 'اختر مستودعين مختلفين'; END IF;$p$,
  $p$IF v_kind NOT IN ('transfer', 'request') OR src IS NULL OR dst IS NULL OR src = dst THEN RAISE EXCEPTION 'اختر مستودعين مختلفين'; END IF;
    IF v_kind = 'request' AND (SELECT payload->>'stockRequests' FROM public.erp_inventory_settings WHERE cafe_id = c) = 'false' THEN RAISE EXCEPTION 'الطلبات المخزنية موقوفة من إعدادات المخزون'; END IF;$p$);
SELECT pg_temp.patch($p$public.aldeem_workshop_execute(uuid,jsonb)$p$::regprocedure,
  $p$IF p->>'action'='create' THEN$p$,
  $p$IF p->>'action'='create' AND (SELECT payload->>'stockRequests' FROM public.erp_inventory_settings WHERE cafe_id=c)='false' THEN RAISE EXCEPTION 'الطلبات المخزنية موقوفة من إعدادات المخزون';END IF;
 IF p->>'action'='create' THEN$p$);

-- 14. The item card shows the custom fields of the product and its stock in the display unit of the inventory settings
SELECT pg_temp.patch($p$public.aldeem_item_card_read(uuid,uuid,date,date,uuid,integer)$p$::regprocedure,
  $p$'saleUnitFactor',sale_factor,$p$,
  $p$'saleUnitFactor',sale_factor,'buyUnitName',coalesce(nullif(meta.payload->>'buyUnitName',''),item.unit),'buyUnitFactor',CASE WHEN coalesce(nullif(meta.payload->>'buyUnitName',''),item.unit)=item.unit THEN 1 ELSE (SELECT (u->>'factor')::numeric FROM public.erp_inventory_catalogs t CROSS JOIN LATERAL jsonb_array_elements(t.payload->'units')u WHERE t.cafe_id=c AND t.id=meta.unit_template_id AND u->>'name'=meta.payload->>'buyUnitName' LIMIT 1) END,'customValues',CASE WHEN jsonb_typeof(meta.payload->'customValues')='object' THEN meta.payload->'customValues' ELSE '{}'::jsonb END,$p$);

-- 16. Counters. A product code or a document number advances the counter without the settings revision for the Aldeem account,
--     and a settings save of the Aldeem account takes the stored counter unless the page changed it
SELECT pg_temp.patch($p$erp_inventory_private.save_item(uuid,jsonb)$p$::regprocedure,
  $p$UPDATE public.erp_inventory_settings SET payload=jsonb_set(payload,'{nextItemNumber}',to_jsonb(n)),revision=revision+1 WHERE cafe_id=p_cafe;$p$,
  $p$UPDATE public.erp_inventory_settings SET payload=jsonb_set(payload,'{nextItemNumber}',to_jsonb(n)),revision=revision+CASE WHEN EXISTS(SELECT 1 FROM public.cafes WHERE id=p_cafe AND slug='khayal-aldeem') THEN 0 ELSE 1 END WHERE cafe_id=p_cafe;$p$);
SELECT pg_temp.patch($p$erp_inventory_private.erp_inventory_write_before_lifecycle(uuid,jsonb)$p$::regprocedure,
  $p$UPDATE public.erp_inventory_settings SET payload=jsonb_set(payload,'{nextDocumentNumber}',to_jsonb(counted)),revision=revision+1 WHERE cafe_id=p_cafe;$p$,
  $p$UPDATE public.erp_inventory_settings SET payload=jsonb_set(payload,'{nextDocumentNumber}',to_jsonb(counted)),revision=revision+CASE WHEN EXISTS(SELECT 1 FROM public.cafes WHERE id=p_cafe AND slug='khayal-aldeem') THEN 0 ELSE 1 END WHERE cafe_id=p_cafe;$p$);
-- p_stored: the counters as they are now (the row is locked); p_next: the page's payload with counterBase, the numbers it opened with.
-- A number the page left as it opened it, or one it never sent, keeps the stored counter; a number the page changed is applied.
-- Without counterBase a number lower than the stored counter is a stale page and keeps the stored counter
CREATE FUNCTION erp_inventory_private.aldeem_settings_counters(p_stored jsonb, p_next jsonb) RETURNS jsonb LANGUAGE plpgsql IMMUTABLE SET search_path TO '' AS $$
DECLARE k text; base jsonb:=CASE WHEN jsonb_typeof(p_next->'counterBase')='object' THEN p_next->'counterBase' END; n jsonb:=p_next-'counterBase';
BEGIN
  FOREACH k IN ARRAY ARRAY['nextItemNumber','nextDocumentNumber'] LOOP
    IF NOT p_stored ? k OR jsonb_typeof(p_stored->k)<>'number' THEN CONTINUE; END IF;
    IF NOT n ? k THEN n:=n||jsonb_build_object(k,p_stored->k);
    ELSIF jsonb_typeof(n->k)<>'number' THEN CONTINUE;
    ELSIF base IS NOT NULL AND base ? k THEN
      IF (n->k)=(base->k) THEN n:=n||jsonb_build_object(k,p_stored->k); END IF;
    ELSIF (n->>k)::numeric<(p_stored->>k)::numeric THEN n:=n||jsonb_build_object(k,p_stored->k);
    END IF;
  END LOOP;
  RETURN n;
END $$;
REVOKE ALL ON FUNCTION erp_inventory_private.aldeem_settings_counters(jsonb,jsonb) FROM PUBLIC, anon, authenticated, service_role;
SELECT pg_temp.patch($p$erp_branch_private.erp_inventory_write_before_scope(uuid,jsonb)$p$::regprocedure,
  $p$SELECT payload INTO cfg FROM public.erp_inventory_settings WHERE cafe_id=p_cafe;PERFORM aldeem_people_private.inventory_settings_gate(p_cafe,p_command,cfg);$p$,
  $p$SELECT payload INTO cfg FROM public.erp_inventory_settings WHERE cafe_id=p_cafe;
 IF a='settings' AND jsonb_typeof(p)='object' AND EXISTS(SELECT 1 FROM public.cafes WHERE id=p_cafe AND slug='khayal-aldeem') THEN
  -- the row stays locked until the save, so no posting advances a counter between this read and the save
  SELECT payload INTO cfg FROM public.erp_inventory_settings WHERE cafe_id=p_cafe FOR UPDATE;
  p:=erp_inventory_private.aldeem_settings_counters(coalesce(cfg,'{}'::jsonb),p);
  p_command:=jsonb_set(p_command,'{payload}',p);
 END IF;
 PERFORM aldeem_people_private.inventory_settings_gate(p_cafe,p_command,cfg);$p$);

-- 17. The warehouse history lists the bundle assembly and disassembly documents of the warehouse with the other movements
-- one patch, so the function is never left half changed between two of them
SELECT pg_temp.patch($p$public.aldeem_pack_read(uuid,text,uuid)$p$::regprocedure,
  $p$    return coalesce((select jsonb_agg(jsonb_build_object('id',doc.id,'name',i.name,'item',i.id,'operation',p.operation,'date',doc.effective_on,'status',doc.status,'quantity',l.quantity,'expected',l.expected_quantity,'price',l.unit_cost,
      'value',coalesce((select sum(debit) from public.bf_journal j where j.cafe_id=c and j.document_id=p.finance_id),0),
      'account',ac.code||' · '||ac.name,'center',cc.code||' · '||cc.name,'supplier',v.name,'notes',doc.payload->>'note','voucher',f.number) order by doc.effective_on desc, doc.created_at desc)
      from aldeem_pack_private.postings p join public.erp_inventory_documents doc on (doc.cafe_id,doc.id)=(p.cafe_id,p.doc_id)
      join public.erp_inventory_lines l on (l.cafe_id,l.document_id)=(c,p.doc_id) join public.bf_items i on (i.cafe_id,i.id)=(c,l.item_id)
      join public.bf_accounts ac on (ac.cafe_id,ac.id)=(c,p.offset_id) join public.erp_cost_centers cc on (cc.cafe_id,cc.id)=(c,p.center_id)
      left join public.bf_parties v on (v.cafe_id,v.id)=(c,doc.party_id) left join public.bf_documents f on (f.cafe_id,f.id)=(c,p.finance_id)
      where p.cafe_id=c and p.warehouse_id=w and (p_mode='history' or doc.status='counted')),'[]');$p$,
  $p$    return (select coalesce(jsonb_agg(h.v order by (h.v->>'date') desc, h.t desc),'[]'::jsonb) from (select jsonb_build_object('id',doc.id,'name',i.name,'item',i.id,'operation',p.operation,'date',doc.effective_on,'status',doc.status,'quantity',l.quantity,'expected',l.expected_quantity,'price',l.unit_cost,
      'value',coalesce((select sum(debit) from public.bf_journal j where j.cafe_id=c and j.document_id=p.finance_id),0),
      'account',ac.code||' · '||ac.name,'center',cc.code||' · '||cc.name,'supplier',v.name,'notes',doc.payload->>'note','voucher',f.number) v, doc.created_at t
      from aldeem_pack_private.postings p join public.erp_inventory_documents doc on (doc.cafe_id,doc.id)=(p.cafe_id,p.doc_id)
      join public.erp_inventory_lines l on (l.cafe_id,l.document_id)=(c,p.doc_id) join public.bf_items i on (i.cafe_id,i.id)=(c,l.item_id)
      join public.bf_accounts ac on (ac.cafe_id,ac.id)=(c,p.offset_id) join public.erp_cost_centers cc on (cc.cafe_id,cc.id)=(c,p.center_id)
      left join public.bf_parties v on (v.cafe_id,v.id)=(c,doc.party_id) left join public.bf_documents f on (f.cafe_id,f.id)=(c,p.finance_id)
      where p.cafe_id=c and p.warehouse_id=w and (p_mode='history' or doc.status='counted')
      union all
      select jsonb_build_object('id',doc.id,'name',b.name,'item',b.id,'operation',doc.kind,'date',doc.effective_on,'status',doc.status,'quantity',(doc.payload->>'bundleQuantity')::numeric,'expected',null,
        'price',coalesce((select round(abs(mv.unit_cost),4) from public.bf_movements mv where mv.cafe_id=c and mv.document_id=doc.finance_document_id and mv.item_id=b.id limit 1),0),
        'value',coalesce((select abs(sum(mv.quantity*mv.unit_cost)) from public.bf_movements mv where mv.cafe_id=c and mv.document_id=doc.finance_document_id and mv.item_id=b.id),0),
        'account',null,'center',cc.code||' · '||cc.name,'supplier',null,'notes',doc.payload->>'note','voucher',f.number), doc.created_at
      from public.erp_inventory_documents doc join public.bf_items b on (b.cafe_id,b.id)=(c,(doc.payload->>'bundleItemId')::uuid)
      left join public.erp_cost_centers cc on (cc.cafe_id,cc.id)=(c,nullif(doc.payload->>'costCenterId','')::uuid)
      left join public.bf_documents f on (f.cafe_id,f.id)=(c,doc.finance_document_id)
      where p_mode='history' and doc.cafe_id=c and doc.warehouse_id=w and doc.kind in ('assembly','disassembly') and doc.payload->>'packaging' in ('assembly','disassembly')) h);$p$);

COMMIT;
