-- Khayal Aldeem price editing at the till (2026-12-04, seller choices «سعر البيع», «القيمة», «السعر شامل الضريبة» and the limit
-- «عدد خانات الكمية»). A POS line marked as edited (priceEdit = price, value or gross) is sold at the unit price the cashier
-- sent instead of the catalogue price, only when the seller's matching choice is «تفعيل فقط» or «تفعيل مؤشر» (the owner and
-- users outside the employee register are not restricted), never below the item's minimum price and never negative. A line
-- that is not marked keeps the catalogue price as before. The sale gate also refuses quantities with more decimals than the
-- seller's «عدد خانات الكمية».
BEGIN;

CREATE OR REPLACE FUNCTION aldeem_pos_private.pending_stock_product(c uuid, r uuid, e jsonb) RETURNS jsonb LANGUAGE plpgsql SET search_path TO ''
AS $$
DECLARE pid uuid; v jsonb; perms jsonb; mode text; choice text; edited numeric;
BEGIN
 SELECT point_id INTO pid FROM aldeem_pos_private.requests
 WHERE cafe_id=c AND request_id=r AND actor=auth.uid() AND action='sale' AND result IS NULL;
 IF pid IS NULL THEN RAISE EXCEPTION 'طلب بيع المخزون غير متاح' USING ERRCODE='42501';END IF;
 v:=aldeem_pos_private.stock_product(c,pid,(e->>'productId')::uuid);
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
END $$;

DO $gate$
DECLARE d text := pg_get_functiondef('aldeem_pos_private.seller_sale_gate(uuid,jsonb,numeric)'::regprocedure);
  a text := $x$  cap := btrim(coalesce(perms->'limits'->>'percent', ''));$x$;
BEGIN
  IF (length(d) - length(replace(d, a, ''))) / length(a) <> 1 THEN RAISE EXCEPTION 'seller sale gate anchor changed'; END IF;
  EXECUTE replace(d, a, $x$  IF btrim(coalesce(perms->'limits'->>'digits', '')) ~ '^[0-6]$' AND EXISTS (SELECT 1 FROM jsonb_array_elements(p_payload->'lines') x
      WHERE (x->>'quantity')::numeric <> round((x->>'quantity')::numeric, btrim(perms->'limits'->>'digits')::int)) THEN
    RAISE EXCEPTION 'الكمية تتجاوز عدد الخانات العشرية المسموح لك وهو %', btrim(perms->'limits'->>'digits') USING ERRCODE = '22023';
  END IF;
$x$ || a);
END $gate$;
COMMIT;
