-- Khayal Aldeem seller definitions, the remaining sale options (2026-12-04):
-- «استخدام الخصم»: a manual discount at the till on the invoice total, on lines or as «الحسم» (a flat deduction), each only when
--   it is the seller's choice; it joins the invoice discount so the original sale computes tax and journal on the reduced total.
-- «حد الحسم» with «الحد الأقصى للخصم»: when «على إجمالي الفاتورة», offers and manual discount together stay within the percent
--   of the invoice value; «غير مستخدم» leaves the cap off (until now the cap applied whenever a percent was saved).
-- «منع الجمع بين الخصم والبونص»: a sale with a seller bonus cannot also carry an offer or manual discount.
-- «المدفوع نقدًا» and «المدفوع شبكة»: a cash sale may have a network part; the original sale is posted to the drawer and the
--   network part moves from the drawer to the network account in a transfer linked to the sale and the shift.
-- «إيقاف الأصناف التي تجاوزت الحد»: an item's «الحد الأقصى للبيع» (inventory field maxPerSale) stops a larger quantity in one sale.
-- «عدم تكرار إصدار العهدة»: a seller holding an open shift elsewhere cannot open a second one.
-- The returns page reads the signed-in seller's options through aldeem_my_seller.
BEGIN;

CREATE OR REPLACE FUNCTION aldeem_pos_private.seller_sale_gate(c uuid, p_payload jsonb, offer_discount numeric) RETURNS void LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO ''
AS $$
DECLARE perms jsonb := aldeem_pos_private.my_seller(c); digits text;
BEGIN
  IF p_payload->>'method' = 'credit' AND nullif(p_payload->>'partyId', '') IS NULL THEN RAISE EXCEPTION 'اختر العميل قبل البيع الآجل' USING ERRCODE = '22023'; END IF;
  IF perms IS NULL THEN RETURN; END IF;
  IF p_payload->>'method' = 'cash' AND NOT perms->'flags' ? 'مبيعات نقدية' THEN RAISE EXCEPTION 'البيع النقدي غير مسموح لك في تعريف البائع' USING ERRCODE = '42501'; END IF;
  IF p_payload->>'method' = 'card' AND NOT perms->'flags' ? 'إدخال الشبكات' THEN RAISE EXCEPTION 'الدفع بالشبكة غير مسموح لك في تعريف البائع' USING ERRCODE = '42501'; END IF;
  IF p_payload->>'method' = 'credit' AND NOT perms->'flags' ? 'مبيعات آجلة' THEN RAISE EXCEPTION 'البيع الآجل غير مسموح لك في تعريف البائع' USING ERRCODE = '42501'; END IF;
  IF (p_payload->>'method' = 'card' OR coalesce((p_payload->>'splitCard')::numeric, 0) > 0) AND perms->'flags' ? 'رقم المصادقة إجباري'
    AND nullif(btrim(coalesce(p_payload->>'cardAuthorization', '')), '') IS NULL THEN
    RAISE EXCEPTION 'أدخل رقم المصادقة الظاهر على إيصال الشبكة' USING ERRCODE = '22023';
  END IF;
  IF perms->'choices'->>'إدخال بيانات العميل' = 'إجباري' AND nullif(p_payload->>'partyId', '') IS NULL THEN RAISE EXCEPTION 'اختر العميل قبل إتمام الفاتورة' USING ERRCODE = '22023'; END IF;
  IF perms->'flags' ? 'بائع الصالة إجباري' AND nullif(p_payload->>'sellerId', '') IS NULL THEN RAISE EXCEPTION 'اختر بائع الصالة قبل إتمام الفاتورة' USING ERRCODE = '22023'; END IF;
  IF nullif(btrim(coalesce(p_payload->>'voucherCode', '')), '') IS NOT NULL AND NOT (perms->'flags' ? 'استخدام العروض' OR perms->'flags' ? 'استخدام كروت الحسم') THEN
    RAISE EXCEPTION 'استخدام القسائم والعروض غير مسموح لك في تعريف البائع' USING ERRCODE = '42501';
  END IF;
  digits := btrim(coalesce(perms->'limits'->>'digits', ''));
  IF digits ~ '^[0-6]$' AND EXISTS (SELECT 1 FROM jsonb_array_elements(p_payload->'lines') x WHERE (x->>'quantity')::numeric <> round((x->>'quantity')::numeric, digits::int)) THEN
    RAISE EXCEPTION 'الكمية تتجاوز عدد الخانات العشرية المسموح لك وهو %', digits USING ERRCODE = '22023';
  END IF;
END $$;

-- Manual discount, discount cap, discount with bonus, split payment and item maximum; returns the manual discount amount
CREATE FUNCTION aldeem_pos_private.seller_sale_extras(c uuid, p aldeem_pos_private.points, p_payload jsonb, offer_discount numeric, bonus numeric) RETURNS numeric LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO ''
AS $$
DECLARE perms jsonb := aldeem_pos_private.my_seller(c); manual numeric := round(coalesce((p_payload->>'manualDiscount')::numeric, 0), 2);
  mode text := coalesce(p_payload->>'manualDiscountMode', ''); gross numeric; cap text; split numeric := coalesce((p_payload->>'splitCard')::numeric, 0); over text;
BEGIN
  SELECT coalesce(sum(round((x->>'quantity')::numeric * (x->>'expectedUnitPrice')::numeric, 2)), 0) INTO gross FROM jsonb_array_elements(p_payload->'lines') x;
  IF manual < 0 OR (manual > 0 AND mode NOT IN ('invoice', 'line', 'hasm')) OR manual > greatest(gross - offer_discount, 0) THEN
    RAISE EXCEPTION 'راجع الخصم اليدوي فهو لا يتجاوز قيمة الفاتورة بعد العروض' USING ERRCODE = '22023';
  END IF;
  IF manual > 0 AND mode = 'line' AND (jsonb_typeof(p_payload->'lineDiscounts') IS DISTINCT FROM 'object'
    OR (SELECT coalesce(sum(value::numeric), -1) FROM jsonb_each_text(p_payload->'lineDiscounts')) <> manual
    OR EXISTS (SELECT 1 FROM jsonb_each_text(p_payload->'lineDiscounts') d WHERE d.value::numeric < 0 OR d.value::numeric > coalesce((SELECT sum(round((x->>'quantity')::numeric * (x->>'expectedUnitPrice')::numeric, 2)) FROM jsonb_array_elements(p_payload->'lines') x WHERE x->>'productId' = d.key), 0))) THEN
    RAISE EXCEPTION 'خصم الأصناف يجب أن يساوي مجموع خصومات الأسطر دون تجاوز قيمة كل سطر' USING ERRCODE = '22023';
  END IF;
  IF split < 0 OR (split > 0 AND p_payload->>'method' IS DISTINCT FROM 'cash') OR split <> round(split, 2) THEN RAISE EXCEPTION 'الدفع المجزأ يكون لفاتورة نقدية بمبلغ شبكة صحيح' USING ERRCODE = '22023'; END IF;
  IF perms IS NOT NULL THEN
    IF manual > 0 AND coalesce(perms->'choices'->>'استخدام الخصم', '') IS DISTINCT FROM (CASE mode WHEN 'invoice' THEN 'على إجمالي الفاتورة' WHEN 'line' THEN 'على مستوى الصنف' ELSE 'الحسم' END) THEN
      RAISE EXCEPTION 'هذا النوع من الخصم اليدوي غير مسموح لك في تعريف البائع' USING ERRCODE = '42501';
    END IF;
    cap := btrim(coalesce(perms->'limits'->>'percent', ''));
    IF perms->'choices'->>'حد الحسم' = 'على إجمالي الفاتورة' AND cap ~ '^[0-9]{1,3}(\.[0-9]{1,2})?$' AND gross > 0
      AND offer_discount + manual > round(gross * cap::numeric / 100, 2) + 0.005 THEN
      RAISE EXCEPTION 'الخصم يتجاوز الحد المسموح لك وهو % بالمئة من إجمالي الفاتورة', cap USING ERRCODE = '42501';
    END IF;
    IF perms->'flags' ? 'منع الجمع بين الخصم والبونص' AND coalesce(bonus, 0) > 0 AND offer_discount + manual > 0 THEN
      RAISE EXCEPTION 'لا يجتمع الخصم مع حافز البائع في تعريفك أزل الخصم أو العرض' USING ERRCODE = '42501';
    END IF;
    IF split > 0 AND NOT (perms->'flags' ? 'المدفوع نقدًا' AND perms->'flags' ? 'المدفوع شبكة' AND perms->'flags' ? 'إدخال الشبكات') THEN
      RAISE EXCEPTION 'الدفع المجزأ نقدًا وشبكة غير مسموح لك في تعريف البائع' USING ERRCODE = '42501';
    END IF;
    IF perms->'flags' ? 'إيقاف الأصناف التي تجاوزت الحد' THEN
      SELECT b.name INTO over FROM jsonb_array_elements(p_payload->'lines') x
        JOIN public.erp_inventory_items m ON m.cafe_id = c AND m.item_id = (x->>'productId')::uuid
        JOIN public.bf_items b ON b.cafe_id = c AND b.id = m.item_id
       WHERE coalesce(m.payload->>'maxPerSale', '') ~ '^[0-9]+(\.[0-9]+)?$' AND (m.payload->>'maxPerSale')::numeric > 0
         AND (x->>'quantity')::numeric > (m.payload->>'maxPerSale')::numeric LIMIT 1;
      IF over IS NOT NULL THEN RAISE EXCEPTION 'كمية % تتجاوز الحد الأقصى للبيع في الفاتورة الواحدة', over USING ERRCODE = '22023'; END IF;
    END IF;
  END IF;
  RETURN manual;
END $$;

-- The network part of a split cash sale moves from the drawer to the network account
CREATE FUNCTION aldeem_pos_private.split_card(c uuid, p aldeem_pos_private.points, sh public.bf_shifts, p_payload jsonb, sale uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $$
DECLARE split numeric := coalesce((p_payload->>'splitCard')::numeric, 0); total numeric; card uuid; doc uuid := gen_random_uuid(); n bigint;
BEGIN
  IF split <= 0 THEN RETURN; END IF;
  SELECT d.total INTO total FROM public.bf_documents d WHERE d.cafe_id = c AND d.id = sale;
  IF split >= total THEN RAISE EXCEPTION 'جزء الشبكة أقل من إجمالي الفاتورة واختر الشبكة للدفع الكامل' USING ERRCODE = '22023'; END IF;
  card := aldeem_pos_private.tender_account(c, p, (p_payload - 'method') || '{"method":"card"}'::jsonb);
  INSERT INTO public.bf_documents (id, cafe_id, kind, shift_id, account_id, total, paid, reference_id, note, created_by)
  VALUES (doc, c, 'transfer', sh.id, card, split, split, sale, concat_ws(' · ', 'جزء الشبكة من فاتورة نقطة بيع ' || p.name,
    CASE WHEN nullif(btrim(coalesce(p_payload->>'cardAuthorization', '')), '') IS NOT NULL THEN 'مصادقة الشبكة ' || left(btrim(p_payload->>'cardAuthorization'), 64) END), auth.uid()) RETURNING number INTO n;
  PERFORM brand_finance_private.line(c, doc, card, split, 0);
  PERFORM brand_finance_private.line(c, doc, sh.account_id, 0, split);
END $$;

CREATE FUNCTION public.aldeem_my_seller() RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO ''
AS $$ SELECT aldeem_pos_private.my_seller(aldeem_people_private.cafe()) $$;

REVOKE ALL ON FUNCTION aldeem_pos_private.seller_sale_gate(uuid, jsonb, numeric), aldeem_pos_private.seller_sale_extras(uuid, aldeem_pos_private.points, jsonb, numeric, numeric),
  aldeem_pos_private.split_card(uuid, aldeem_pos_private.points, public.bf_shifts, jsonb, uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.aldeem_my_seller() FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.aldeem_my_seller() TO authenticated;

DO $execute$
DECLARE d text := pg_get_functiondef('public.aldeem_pos_execute(uuid,text,jsonb,uuid)'::regprocedure);
  a1 text := $x$   discount:=discount+aldeem_pos_private.sale_rounding(c,p_payload);$x$;
  a2 text := $x$result:=CASE WHEN pts>0 THEN public.erp_points_sale(c,body,p_request,pts) ELSE public.brand_finance_execute(c,'sale',body,p_request) END;$x$;
  a3 text := $x$THEN RAISE EXCEPTION 'توجد وردية نشطة لهذه النقطة';END IF;$x$;
BEGIN
  IF (length(d) - length(replace(d, a1, ''))) / length(a1) <> 1 OR (length(d) - length(replace(d, a2, ''))) / length(a2) <> 1
    OR (length(d) - length(replace(d, a3, ''))) / length(a3) <> 1 THEN RAISE EXCEPTION 'pos execute anchors changed'; END IF;
  d := replace(d, a1, $x$   discount:=discount+aldeem_pos_private.seller_sale_extras(c,p,p_payload,coalesce((promo->>'discount')::numeric,0)+coalesce((pricing->>'discount')::numeric,0),coalesce((promo->>'bonus')::numeric,0));
$x$ || a1);
  d := replace(d, a2, a2 || $x$
   PERFORM aldeem_pos_private.split_card(c,p,sh,p_payload,(result->>'id')::uuid);$x$);
  d := replace(d, a3, a3 || $x$
   IF aldeem_pos_private.my_seller(c)->'flags' ? 'عدم تكرار إصدار العهدة' AND EXISTS(SELECT 1 FROM public.bf_shifts s WHERE s.cafe_id=c AND s.user_id=auth.uid() AND s.status IN('open','handover')) THEN RAISE EXCEPTION 'لديك عهدة وردية مفتوحة أغلقها قبل استلام عهدة جديدة' USING ERRCODE='42501';END IF;$x$);
  EXECUTE d;
END $execute$;

-- The item's maximum per sale reaches the cashier with the item
DO $product$
DECLARE d text := pg_get_functiondef('aldeem_pos_private.stock_product(uuid,uuid,uuid)'::regprocedure);
  a text := $x$ RETURN v||jsonb_build_object($x$;
BEGIN
  IF (length(d) - length(replace(d, a, ''))) / length(a) <> 1 THEN RAISE EXCEPTION 'stock product anchor changed'; END IF;
  EXECUTE replace(d, a, $x$ RETURN v||jsonb_build_object('maxPerSale',(SELECT CASE WHEN coalesce(m.payload->>'maxPerSale','') ~ '^[0-9]+(\.[0-9]+)?$' THEN (m.payload->>'maxPerSale')::numeric END FROM public.erp_inventory_items m WHERE m.cafe_id=c AND m.item_id=i),$x$);
END $product$;
COMMIT;
