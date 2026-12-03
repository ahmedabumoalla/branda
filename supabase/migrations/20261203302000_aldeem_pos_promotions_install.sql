-- Khayal Aldeem POS promotions (written 2026-11-26 as 20261126192100, never applied): offers, vouchers, bonus groups and
-- seller bonus, posted with the sale and reversed with returns. Installed on today's cashier (discount engine and gates kept);
-- promotion settings gated by «إعدادات نقاط البيع الرئيسية» ticks; branch discounts now apply after promotions
BEGIN;

CREATE TABLE aldeem_pos_private.promotion_definitions (
 cafe_id uuid NOT NULL REFERENCES public.cafes(id), id uuid NOT NULL, kind text NOT NULL CHECK(kind IN ('groups','voucher','discount','promotion','bonus','general')),
 revision integer NOT NULL CHECK(revision>0), body jsonb NOT NULL, PRIMARY KEY(cafe_id,id)
);
CREATE UNIQUE INDEX aldeem_voucher_code ON aldeem_pos_private.promotion_definitions(cafe_id,upper(btrim(body->>'code'))) WHERE kind='voucher';
CREATE TABLE aldeem_pos_private.promotion_entries (
 cafe_id uuid NOT NULL, document_id uuid NOT NULL, sale_id uuid NOT NULL, branch_id uuid NOT NULL, point_id uuid NOT NULL, seller_id uuid,
 offer_id uuid, voucher_id uuid, bonus_id uuid, offer_amount numeric(16,2) NOT NULL, voucher_amount numeric(16,2) NOT NULL,
 bonus numeric(16,2) NOT NULL, allocation jsonb NOT NULL DEFAULT '{}', day date NOT NULL DEFAULT ((now() AT TIME ZONE 'Asia/Riyadh')::date),
 PRIMARY KEY(cafe_id,document_id),
 FOREIGN KEY(cafe_id,document_id) REFERENCES public.bf_documents(cafe_id,id),
 FOREIGN KEY(cafe_id,sale_id) REFERENCES public.bf_documents(cafe_id,id),
 FOREIGN KEY(cafe_id,point_id) REFERENCES aldeem_pos_private.points(cafe_id,id),
 FOREIGN KEY(branch_id,cafe_id) REFERENCES public.branches(id,cafe_id),
 FOREIGN KEY(cafe_id,seller_id) REFERENCES public.erp_hr_employees(cafe_id,id),
 FOREIGN KEY(cafe_id,offer_id) REFERENCES aldeem_pos_private.promotion_definitions(cafe_id,id),
 FOREIGN KEY(cafe_id,voucher_id) REFERENCES aldeem_pos_private.promotion_definitions(cafe_id,id),
 FOREIGN KEY(cafe_id,bonus_id) REFERENCES aldeem_pos_private.promotion_definitions(cafe_id,id)
);
CREATE INDEX aldeem_promo_sale_returns ON aldeem_pos_private.promotion_entries(cafe_id,sale_id);
CREATE INDEX aldeem_promo_voucher_balance ON aldeem_pos_private.promotion_entries(cafe_id,voucher_id) WHERE voucher_id IS NOT NULL;
ALTER TABLE aldeem_pos_private.promotion_definitions ENABLE ROW LEVEL SECURITY;
ALTER TABLE aldeem_pos_private.promotion_entries ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE aldeem_pos_private.promotion_definitions,aldeem_pos_private.promotion_entries FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.aldeem_pos_promotions_read(p_cafe uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
 PERFORM aldeem_pos_private.settings_gate(p_cafe,'view');
 RETURN jsonb_build_object(
 'book',jsonb_build_object(
 'rules',coalesce((SELECT jsonb_agg(body ORDER BY body->>'name',id) FROM aldeem_pos_private.promotion_definitions WHERE cafe_id=p_cafe AND kind<>'groups'),'[]'),
 'groups',coalesce((SELECT jsonb_agg(body ORDER BY body->>'name',id) FROM aldeem_pos_private.promotion_definitions WHERE cafe_id=p_cafe AND kind='groups'),'[]'),
 'entries',coalesce((SELECT jsonb_agg(jsonb_build_object('id',document_id,'saleId',sale_id,'day',day,'branch',branch_id,'counterId',point_id,'sellerId',coalesce(seller_id::text,''),
 'offerId',coalesce(offer_id::text,''),'voucherId',coalesce(voucher_id::text,''),'bonusId',coalesce(bonus_id::text,''),'offerAmount',offer_amount,'voucherAmount',voucher_amount,'bonus',bonus)
 ORDER BY day DESC,document_id) FROM aldeem_pos_private.promotion_entries WHERE cafe_id=p_cafe),'[]')),
 'products',coalesce((SELECT jsonb_agg(jsonb_build_object('id',b.id,'name',b.name) ORDER BY b.name,b.id) FROM public.bf_items b JOIN public.erp_inventory_items i ON i.item_id=b.id AND i.cafe_id=b.cafe_id WHERE b.cafe_id=p_cafe AND b.active AND i.kind='product' AND i.status='active'),'[]'),
 'branches',coalesce((SELECT jsonb_agg(jsonb_build_object('id',id,'name',name) ORDER BY name,id) FROM public.branches WHERE cafe_id=p_cafe),'[]'),
 'counters',coalesce((SELECT jsonb_agg(jsonb_build_object('id',id,'name',name) ORDER BY name,id) FROM aldeem_pos_private.points WHERE cafe_id=p_cafe AND enabled),'[]'),
 'employees',coalesce((SELECT jsonb_agg(jsonb_build_object('id',id,'name',concat_ws(' ',first_name,last_name)) ORDER BY first_name,id) FROM public.erp_hr_employees WHERE cafe_id=p_cafe AND active),'[]'));
END $$;

CREATE FUNCTION public.aldeem_pos_promotions_save(p_cafe uuid,p_change jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v jsonb:=p_change->'value'; identity uuid:=(v->>'id')::uuid; typ text; old aldeem_pos_private.promotion_definitions; next_rev int;
 value numeric;minimum numeric;q numeric;
BEGIN
 PERFORM aldeem_pos_private.settings_gate(p_cafe,'update');
 PERFORM pg_advisory_xact_lock(hashtextextended(p_cafe::text,60412));
 IF coalesce(p_change->>'kind','') NOT IN ('group','rule') OR jsonb_typeof(v) IS DISTINCT FROM 'object' OR octet_length(v::text)>65000
   OR identity IS NULL OR char_length(btrim(coalesce(v->>'name',''))) NOT BETWEEN 1 AND 120 THEN RAISE EXCEPTION 'راجع اسم التعريف'; END IF;
 typ:=CASE WHEN p_change->>'kind'='group' THEN 'groups' ELSE v->>'kind' END;
 SELECT * INTO old FROM aldeem_pos_private.promotion_definitions WHERE cafe_id=p_cafe AND id=identity FOR UPDATE;
 IF (v->>'revision')::int IS DISTINCT FROM coalesce(old.revision,0) OR old.kind IS NOT NULL AND old.kind IS DISTINCT FROM typ THEN RAISE EXCEPTION 'تغير التعريف افتحه مجددًا' USING ERRCODE='40001';END IF;
 next_rev:=coalesce(old.revision,0)+1;
 v:=v||jsonb_build_object('revision',next_rev,'name',btrim(v->>'name'));
 IF typ='groups' THEN
  IF jsonb_typeof(v->'skus') IS DISTINCT FROM 'array' OR jsonb_array_length(v->'skus') NOT BETWEEN 1 AND 1000 OR
    (SELECT count(DISTINCT s) FROM jsonb_array_elements_text(v->'skus') s)<>jsonb_array_length(v->'skus') OR
    EXISTS (SELECT FROM jsonb_array_elements_text(v->'skus') s WHERE NOT EXISTS (
      SELECT FROM public.bf_items b JOIN public.erp_inventory_items i ON i.cafe_id=b.cafe_id AND i.item_id=b.id
       WHERE b.cafe_id=p_cafe AND b.id=s::uuid AND b.active AND i.status='active' AND i.kind='product')) THEN RAISE EXCEPTION 'اختر أصنافًا نشطة من الحساب';END IF;
 ELSE
  IF typ IS NULL OR typ NOT IN ('voucher','discount','promotion','general','bonus') OR jsonb_typeof(v->'enabled') IS DISTINCT FROM 'boolean'
    OR coalesce(v->>'mode','') NOT IN ('fixed','percent') OR jsonb_typeof(v->'value') IS DISTINCT FROM 'number' OR jsonb_typeof(v->'minimum') IS DISTINCT FROM 'number' THEN RAISE EXCEPTION 'راجع نوع التعريف وقيمته';END IF;
  value:=(v->>'value')::numeric;minimum:=(v->>'minimum')::numeric;
  IF value<=0 OR value<>round(value,2) OR value>(CASE WHEN v->>'mode'='percent' THEN 100 ELSE 1000000 END) OR minimum NOT BETWEEN 0 AND 100000000 OR
    nullif(v->>'from','')::date > nullif(v->>'until','')::date THEN RAISE EXCEPTION 'راجع القيمة والفترة';END IF;
  IF typ='voucher' THEN
   v:=v||jsonb_build_object('code',upper(btrim(v->>'code')));
   IF v->>'mode'<>'fixed' OR length(coalesce(v->>'code','')) NOT BETWEEN 1 AND 64 OR value<coalesce((SELECT sum(voucher_amount) FROM aldeem_pos_private.promotion_entries WHERE cafe_id=p_cafe AND voucher_id=identity),0)
    THEN RAISE EXCEPTION 'راجع رمز القسيمة وقيمتها المستخدمة';END IF;
  END IF;
  IF typ='general' AND nullif(v->>'branch','') IS NULL OR typ='bonus' AND (nullif(v->>'sellerId','') IS NULL OR nullif(v->>'counterId','') IS NULL)
    THEN RAISE EXCEPTION 'أكمل نطاق البونص';END IF;
  IF typ='promotion' THEN
   q:=(v->>'quantity')::numeric;
   IF nullif(v->>'sku','') IS NULL OR q IS NULL OR q<>trunc(q) OR q NOT BETWEEN 1 AND 1000000 THEN RAISE EXCEPTION 'اختر الصنف والكمية المؤهلة';END IF;
  END IF;
  IF nullif(v->>'branch','') IS NOT NULL AND NOT EXISTS(SELECT FROM public.branches WHERE cafe_id=p_cafe AND id=(v->>'branch')::uuid) OR
     nullif(v->>'counterId','') IS NOT NULL AND NOT EXISTS(SELECT FROM aldeem_pos_private.points WHERE cafe_id=p_cafe AND id=(v->>'counterId')::uuid AND enabled) OR
     nullif(v->>'sellerId','') IS NOT NULL AND NOT EXISTS(SELECT FROM public.erp_hr_employees WHERE cafe_id=p_cafe AND id=(v->>'sellerId')::uuid AND active) OR
     nullif(v->>'groupId','') IS NOT NULL AND NOT EXISTS(SELECT FROM aldeem_pos_private.promotion_definitions WHERE cafe_id=p_cafe AND id=(v->>'groupId')::uuid AND kind='groups') OR
     nullif(v->>'sku','') IS NOT NULL AND NOT EXISTS(SELECT FROM public.erp_inventory_items WHERE cafe_id=p_cafe AND item_id=(v->>'sku')::uuid AND status='active' AND kind='product')
   THEN RAISE EXCEPTION 'راجع الأصناف والموظف والكاونتر والفرع التابعين للحساب';END IF;
 END IF;
 INSERT INTO aldeem_pos_private.promotion_definitions(cafe_id,id,kind,revision,body) VALUES(p_cafe,identity,typ,next_rev,v)
 ON CONFLICT(cafe_id,id) DO UPDATE SET revision=excluded.revision,body=excluded.body;
 RETURN public.aldeem_pos_promotions_read(p_cafe);
END $$;
-- Each SKU keeps its own share of the offer and commission bases so individual
-- line returns reverse the amounts that those particular goods originally earned.
CREATE FUNCTION aldeem_pos_private.promotion_quote(c uuid,point uuid,payload jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE p aldeem_pos_private.points; seller uuid:=nullif(payload->>'sellerId','')::uuid; raw jsonb; item jsonb; sku text;
 items jsonb:='{}'; eligible jsonb:='[]'; basis jsonb:='{}'; rec jsonb; offer jsonb; voucher jsonb; incentive jsonb; grp jsonb;
 business_day date:=(now() AT TIME ZONE 'Asia/Riyadh')::date; quantity numeric; raw_value numeric; subtotal numeric:=0; base numeric;
 off numeric:=0; v_amount numeric:=0; commission numeric:=0; basis_total numeric; earned numeric; code text:=upper(btrim(coalesce(payload->>'voucherCode','')));
 err text:=''; calculation jsonb; labels jsonb:='[]'; used numeric; x record; vratio numeric;
BEGIN
 p:=aldeem_pos_private.point(c,point);
 IF NOT p.enabled THEN RAISE EXCEPTION 'نقطة البيع متوقفة';END IF;
 IF NOT EXISTS(SELECT FROM aldeem_pos_private.promotion_definitions WHERE cafe_id=c AND kind<>'groups' AND (body->>'enabled')::boolean) AND code='' THEN
  RETURN jsonb_build_object('discount',0,'bonus',0,'voucherError','','signature','','labels','[]'::jsonb);
 END IF;
 IF jsonb_typeof(payload->'lines') IS DISTINCT FROM 'array' OR jsonb_array_length(payload->'lines') NOT BETWEEN 1 AND 100 THEN RAISE EXCEPTION 'راجع أصناف الفاتورة';END IF;
 IF seller IS NOT NULL AND NOT EXISTS(SELECT FROM aldeem_pos_private.point_sellers s JOIN public.erp_hr_employees e ON e.id=s.employee_id AND e.cafe_id=s.cafe_id
  WHERE s.cafe_id=c AND s.point_id=p.id AND s.employee_id=seller AND e.active AND (e.branch_id IS NULL OR e.branch_id=p.branch_id)) THEN RAISE EXCEPTION 'البائع غير متاح لهذا الكاونتر';END IF;
 FOR raw IN SELECT value FROM jsonb_array_elements(payload->'lines') LOOP
  sku:=raw->>'productId';quantity:=(raw->>'quantity')::numeric;
  IF quantity IS NULL OR quantity NOT BETWEEN 0.001 AND 1000 OR quantity<>round(quantity,3) THEN RAISE EXCEPTION 'راجع كمية الصنف';END IF;
  item:=aldeem_pos_private.stock_product(c,p.id,sku::uuid);
  raw_value:=round(quantity*(item->>'price')::numeric,2);
  items:=jsonb_set(items,ARRAY[sku],jsonb_build_object('gross',coalesce((items->sku->>'gross')::numeric,0)+raw_value,'qty',coalesce((items->sku->>'qty')::numeric,0)+quantity));
  subtotal:=subtotal+raw_value;
 END LOOP;
 SELECT coalesce(jsonb_agg(body ORDER BY id),'[]') INTO eligible FROM aldeem_pos_private.promotion_definitions
 WHERE cafe_id=c AND kind<>'groups' AND (body->>'enabled')::boolean AND (nullif(body->>'branch','') IS NULL OR body->>'branch'=p.branch_id::text)
  AND (nullif(body->>'from','') IS NULL OR (body->>'from')::date<=business_day)
  AND (nullif(body->>'until','') IS NULL OR (body->>'until')::date>=business_day) AND (body->>'minimum')::numeric<=subtotal;
 FOR rec IN SELECT value FROM jsonb_array_elements(eligible) LOOP
  IF rec->>'kind'='voucher' AND code<>'' AND rec->>'code'=code THEN voucher:=rec;
  ELSIF rec->>'kind' IN ('promotion','discount') THEN
   IF rec->>'kind'='promotion' AND coalesce((items->(rec->>'sku')->>'qty')::numeric,0)<(rec->>'quantity')::numeric THEN CONTINUE;END IF;
   base:=CASE WHEN rec->>'kind'='promotion' THEN (items->(rec->>'sku')->>'gross')::numeric ELSE subtotal END;
   earned:=round(least(base,CASE WHEN rec->>'mode'='percent' THEN base*(rec->>'value')::numeric/100 ELSE (rec->>'value')::numeric END),2);
   IF earned>off THEN offer:=rec;off:=earned;END IF;
  END IF;
 END LOOP;
 IF code<>'' THEN
  IF voucher IS NULL THEN err:='القسيمة غير متاحة لهذه الفاتورة';
  ELSE
   SELECT coalesce(sum(voucher_amount),0) INTO used FROM aldeem_pos_private.promotion_entries WHERE cafe_id=c AND voucher_id=(voucher->>'id')::uuid;
   IF (voucher->>'value')::numeric<=used THEN err:='استهلك رصيد القسيمة';
   ELSE v_amount:=least(subtotal-off,(voucher->>'value')::numeric-used);END IF;
  END IF;
 END IF;
 -- A product promotion affects its eligible lines. Spread the voucher only
 -- across the remaining merchandise value before calculating group commissions.
 FOR x IN SELECT key,value FROM jsonb_each(items) LOOP
  raw_value:=(x.value->>'gross')::numeric;
  base:=CASE WHEN offer->>'kind'='promotion' AND offer->>'sku'<>x.key THEN 0 ELSE raw_value END;
  vratio:=CASE WHEN off=0 THEN 0 WHEN offer->>'kind'='promotion' THEN off/nullif((items->(offer->>'sku')->>'gross')::numeric,0) ELSE off/nullif(subtotal,0) END;
  raw_value:=greatest(0,raw_value-base*vratio);
  basis:=jsonb_set(basis,ARRAY[x.key],jsonb_build_object('offer',base,'voucher',raw_value,
    'bonus',CASE WHEN subtotal>off THEN raw_value*(subtotal-off-v_amount)/(subtotal-off) ELSE 0 END));
 END LOOP;
 FOR rec IN SELECT value FROM jsonb_array_elements(eligible) WHERE seller IS NOT NULL AND (value->>'kind'='general' OR
  (value->>'kind'='bonus' AND value->>'counterId'=p.id::text AND value->>'sellerId'=seller::text)) LOOP
  SELECT body->'skus' INTO grp FROM aldeem_pos_private.promotion_definitions WHERE cafe_id=c AND id=nullif(rec->>'groupId','')::uuid;
  SELECT coalesce(sum((value->>'bonus')::numeric),0) INTO basis_total FROM jsonb_each(basis) WHERE grp IS NULL OR grp ? key;
  base:=round(basis_total,2);
  earned:=round(least(base,CASE WHEN rec->>'mode'='percent' THEN base*(rec->>'value')::numeric/100 ELSE (rec->>'value')::numeric END),2);
  IF earned>commission THEN incentive:=rec; commission:=earned;END IF;
 END LOOP;
 IF offer IS NOT NULL THEN labels:=labels||jsonb_build_array(offer->>'name');END IF;
 IF v_amount>0 THEN labels:=labels||jsonb_build_array(voucher->>'name');END IF;
 IF incentive IS NOT NULL THEN labels:=labels||jsonb_build_array(incentive->>'name');END IF;
 SELECT body->'skus' INTO grp FROM aldeem_pos_private.promotion_definitions WHERE cafe_id=c AND id=nullif(incentive->>'groupId','')::uuid;
 IF grp IS NOT NULL THEN
  FOR x IN SELECT key FROM jsonb_each(basis) WHERE NOT(grp ? key) LOOP
   basis:=jsonb_set(basis,ARRAY[x.key,'bonus'],'0');
  END LOOP;
 END IF;
 calculation:=jsonb_build_object('offerId',offer->>'id','voucherId',CASE WHEN v_amount>0 THEN voucher->>'id' END,
   'bonusId',incentive->>'id','offerAmount',off,'voucherAmount',v_amount,'bonus',commission);
 RETURN calculation||jsonb_build_object('discount',off+v_amount,'labels',labels,'voucherError',err,'allocation',basis,
   'signature',CASE WHEN off+v_amount+commission>0 THEN md5((calculation||jsonb_build_object('point',point,'seller',seller,'basis',basis))::text) ELSE '' END);
END $$;

CREATE FUNCTION public.aldeem_pos_promotions_quote(p_cafe uuid,p_point uuid,p_payload jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF jsonb_typeof(p_payload) IS DISTINCT FROM 'object' OR octet_length(p_payload::text)>100000 THEN RAISE EXCEPTION 'طلب غير صالح';END IF;
 RETURN aldeem_pos_private.promotion_quote(p_cafe,p_point,p_payload)-'allocation';
END $$;

-- Use the original sale transaction, request key, ledger discount, stock line
-- identities and points redemption. Never accept a client-supplied award.
DO $patch$
DECLARE src text;needle text;
BEGIN
 src:=pg_get_functiondef('public.aldeem_pos_execute(uuid,text,jsonb,uuid)'::regprocedure);
 needle:='DECLARE pricing jsonb; c uuid:=p_cafe;';
 IF strpos(src,needle)=0 THEN RAISE EXCEPTION 'Aldeem sale declaration changed';END IF;
 src:=replace(src,needle,'DECLARE promo jsonb; pricing jsonb; c uuid:=p_cafe;');
 needle:='discount:=round(pts*(cfg->>''pointValue'')::numeric,2);';
 IF strpos(src,needle)=0 THEN RAISE EXCEPTION 'Aldeem sale discount changed';END IF;
 src:=replace(src,needle,needle||$hook$
   promo:=aldeem_pos_private.promotion_quote(c,p.id,p_payload);
   IF (promo->>'voucherError')<>'' THEN RAISE EXCEPTION '%',promo->>'voucherError';END IF;
   IF coalesce(p_payload->>'promotionSignature','') IS DISTINCT FROM promo->>'signature' THEN RAISE EXCEPTION 'تغير العرض أو رصيد القسيمة راجع الإجمالي ثم أعد الدفع' USING ERRCODE='40001';END IF;
   discount:=discount+(promo->>'discount')::numeric;
 $hook$);
 needle:='UPDATE aldeem_pos_private.requests SET result=result,document_id=(result->>''id'')::uuid';
 IF strpos(src,needle)=0 THEN RAISE EXCEPTION 'Aldeem sale posting changed';END IF;
 EXECUTE replace(src,needle,$hook$
   IF (promo->>'bonus')::numeric>0 OR (promo->>'discount')::numeric>0 THEN
    INSERT INTO aldeem_pos_private.promotion_entries(cafe_id,document_id,sale_id,branch_id,point_id,seller_id,offer_id,voucher_id,bonus_id,offer_amount,voucher_amount,bonus,allocation)
     VALUES(c,(result->>'id')::uuid,(result->>'id')::uuid,p.branch_id,p.id,nullif(p_payload->>'sellerId','')::uuid,
     (promo->>'offerId')::uuid,(promo->>'voucherId')::uuid,(promo->>'bonusId')::uuid,(promo->>'offerAmount')::numeric,(promo->>'voucherAmount')::numeric,
     (promo->>'bonus')::numeric,promo->'allocation');
    result:=result||jsonb_build_object('promotion',promo-'allocation');
   END IF;
 $hook$||needle);
END $patch$;
-- Full coverage is a zero-due sale with goods and cost, never a fictitious
-- treasury receipt. Only an in-flight authorized Aldeem cashier request can
-- qualify. Ordinary sales and all purchases keep the positive total rule.
DO $patch$
DECLARE src text:=pg_get_functiondef('brand_finance_private.execute_before_treasury(uuid,text,jsonb,uuid)'::regprocedure);
 needle text:='IF total<=0 THEN RAISE EXCEPTION ''Invoice total must be positive''; END IF;';
BEGIN
 IF strpos(src,needle)=0 THEN RAISE EXCEPTION 'Review original invoice amount guard';END IF;
 EXECUTE replace(src,needle,$guard$
  IF total<=0 AND NOT (total=0 AND subtotal>0 AND p_operation='sale' AND p_cafe_id='d027657c-c109-4b4f-9c89-53f8f652c28c'
   AND EXISTS(SELECT FROM aldeem_pos_private.requests rq WHERE rq.cafe_id=p_cafe_id AND rq.request_id=p_request_id AND rq.actor=auth.uid()
    AND rq.action='sale' AND rq.result IS NULL AND coalesce(rq.payload->>'promotionSignature','')<>''))
  THEN RAISE EXCEPTION 'Invoice total must be positive';END IF;
 $guard$);
END $patch$;
-- Refund document lines are inserted after the document header. Defer until
-- those authoritative source-line references exist. Round cumulative shares
-- and subtract prior reversals, so a full return always releases the last cent.
CREATE FUNCTION aldeem_pos_private.reverse_promotion() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE sale aldeem_pos_private.promotion_entries; amounts numeric[]; already record;
BEGIN
 SELECT * INTO sale FROM aldeem_pos_private.promotion_entries WHERE cafe_id=NEW.cafe_id AND document_id=NEW.reference_id AND sale_id=document_id;
 IF NOT FOUND THEN RETURN NULL;END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(NEW.cafe_id::text,60412));
 IF EXISTS(SELECT FROM aldeem_pos_private.promotion_entries WHERE cafe_id=NEW.cafe_id AND document_id=NEW.id) THEN RETURN NULL;END IF;
 WITH lines AS (
  SELECT a.id,a.inventory_item_id::text sku,a.quantity FROM public.bf_document_lines a
  WHERE a.cafe_id=NEW.cafe_id AND a.document_id=sale.sale_id
 ), returns AS (
  SELECT l.id,l.sku,l.quantity,coalesce(sum(ret.quantity),0) returned FROM lines l
  LEFT JOIN (SELECT rl.reference_line_id,rl.quantity FROM public.bf_document_lines rl JOIN public.bf_documents rd
    ON rd.cafe_id=rl.cafe_id AND rd.id=rl.document_id WHERE rd.cafe_id=NEW.cafe_id AND rd.kind='refund'
     AND rd.reference_id=sale.sale_id AND rd.number<=NEW.number) ret ON ret.reference_line_id=l.id
  GROUP BY l.id,l.sku,l.quantity
 ), fractions AS (
  SELECT sku,least(1,sum(returned)/nullif(sum(quantity),0)) part FROM returns GROUP BY sku
 ), weights AS (
  SELECT coalesce(f.part,0) part,(a.value->>'offer')::numeric o,(a.value->>'voucher')::numeric v,
   (a.value->>'bonus')::numeric b FROM jsonb_each(sale.allocation) a LEFT JOIN fractions f ON f.sku=a.key
 )
 SELECT ARRAY[coalesce(round(sale.offer_amount*sum(o*part)/nullif(sum(o),0),2),0),
  coalesce(round(sale.voucher_amount*sum(v*part)/nullif(sum(v),0),2),0),
  coalesce(round(sale.bonus*sum(b*part)/nullif(sum(b),0),2),0)] INTO amounts FROM weights;
 SELECT -coalesce(sum(offer_amount),0) o,-coalesce(sum(voucher_amount),0) v,-coalesce(sum(bonus),0) b INTO already
 FROM aldeem_pos_private.promotion_entries WHERE cafe_id=NEW.cafe_id AND sale_id=sale.sale_id AND document_id<>sale_id;
 INSERT INTO aldeem_pos_private.promotion_entries(cafe_id,document_id,sale_id,branch_id,point_id,seller_id,offer_id,voucher_id,bonus_id,offer_amount,voucher_amount,bonus)
 VALUES(NEW.cafe_id,NEW.id,sale.sale_id,sale.branch_id,sale.point_id,sale.seller_id,sale.offer_id,sale.voucher_id,sale.bonus_id,
   -greatest(0,amounts[1]-already.o),-greatest(0,amounts[2]-already.v),-greatest(0,amounts[3]-already.b));
 RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER bf_aldeem_promotion_return AFTER INSERT ON public.bf_documents DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
 WHEN(NEW.cafe_id='d027657c-c109-4b4f-9c89-53f8f652c28c' AND NEW.kind='refund' AND NEW.reference_id IS NOT NULL)
 EXECUTE FUNCTION aldeem_pos_private.reverse_promotion();

REVOKE ALL ON FUNCTION aldeem_pos_private.promotion_quote(uuid,uuid,jsonb),aldeem_pos_private.reverse_promotion(),
 public.aldeem_pos_promotions_read(uuid),public.aldeem_pos_promotions_save(uuid,jsonb),public.aldeem_pos_promotions_quote(uuid,uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.aldeem_pos_promotions_read(uuid),public.aldeem_pos_promotions_save(uuid,jsonb),
 public.aldeem_pos_promotions_quote(uuid,uuid,jsonb) TO authenticated;


-- Discount order on one sale (enforced here, the only place the branch discount is computed, both for the cashier's
-- quote and for the sale itself, so the screen total can never differ from the posted one):
--  1. points redemption (riyal value of redeemed points, on the invoice)
--  2. promotions: the best product promotion or bill discount, then the voucher on what remains
--  3. the best live branch or branch-staff discount, on each line's value after step 2
-- A line never loses more than its own value; signatures cover the net values so a changed promotion re-prices the discount.
CREATE OR REPLACE FUNCTION aldeem_pricing_private.sales_quote(c uuid, p_point uuid, payload jsonb) RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path TO ''
AS $function$
DECLARE p aldeem_pos_private.points; line jsonb; item uuid; qty numeric; gross jsonb := '{}'::jsonb; net jsonb := '{}'::jsonb; staff boolean := false; v_phone text;
  d aldeem_pricing_private.discounts; base numeric; amount numeric; best numeric := 0; chosen aldeem_pricing_private.discounts; alloc jsonb; k text;
  promo jsonb; offer jsonb; off numeric := 0; vamt numeric := 0; total numeric := 0; rest jsonb := '{}'::jsonb; rest_total numeric := 0; part numeric; rw record;
BEGIN
  p := aldeem_pos_private.point(c, p_point);
  IF NOT EXISTS (SELECT 1 FROM aldeem_pricing_private.discounts x WHERE x.cafe_id = c AND x.kind IN ('branch', 'branch_staff') AND x.branch_id = p.branch_id AND aldeem_pricing_private.live(x))
    THEN RETURN jsonb_build_object('discount', 0, 'signature', ''); END IF;
  IF jsonb_typeof(payload->'lines') IS DISTINCT FROM 'array' OR jsonb_array_length(payload->'lines') NOT BETWEEN 1 AND 100 THEN RAISE EXCEPTION 'راجع أصناف الفاتورة'; END IF;
  FOR line IN SELECT value FROM jsonb_array_elements(payload->'lines') LOOP
    item := (line->>'productId')::uuid; qty := (line->>'quantity')::numeric;
    IF qty IS NULL OR qty NOT BETWEEN 0.001 AND 1000 THEN RAISE EXCEPTION 'راجع كمية الصنف'; END IF;
    gross := jsonb_set(gross, ARRAY[item::text], to_jsonb(coalesce((gross->>item::text)::numeric, 0) + round(qty * (aldeem_pos_private.stock_product(c, p.id, item)->>'price')::numeric, 2)));
  END LOOP;
  -- Step 2 first: take each line's share of the promotion and the voucher off before the branch discount
  promo := aldeem_pos_private.promotion_quote(c, p.id, payload);
  off := coalesce((promo->>'offerAmount')::numeric, 0); vamt := coalesce((promo->>'voucherAmount')::numeric, 0);
  IF off > 0 THEN SELECT body INTO offer FROM aldeem_pos_private.promotion_definitions WHERE cafe_id = c AND id = (promo->>'offerId')::uuid; END IF;
  SELECT coalesce(sum(v::numeric), 0) INTO total FROM jsonb_each_text(gross) g(k, v);
  FOR rw IN SELECT g.k, g.v::numeric AS v FROM jsonb_each_text(gross) g(k, v) LOOP
    part := CASE WHEN off = 0 THEN 0 WHEN offer->>'kind' = 'promotion' THEN CASE WHEN rw.k = offer->>'sku' THEN off ELSE 0 END ELSE off * rw.v / nullif(total, 0) END;
    rest := rest || jsonb_build_object(rw.k, greatest(0, rw.v - coalesce(part, 0)));
  END LOOP;
  SELECT coalesce(sum(v::numeric), 0) INTO rest_total FROM jsonb_each_text(rest) g(k, v);
  FOR rw IN SELECT g.k, g.v::numeric AS v FROM jsonb_each_text(rest) g(k, v) LOOP
    net := net || jsonb_build_object(rw.k, round(greatest(0, rw.v - CASE WHEN vamt > 0 THEN vamt * rw.v / nullif(rest_total, 0) ELSE 0 END), 2));
  END LOOP;
  SELECT public.normalize_customer_phone(bp.phone) INTO v_phone FROM public.bf_parties bp WHERE bp.cafe_id = c AND bp.id = nullif(payload->>'partyId', '')::uuid AND bp.kind = 'customer';
  IF v_phone IS NOT NULL THEN
    staff := EXISTS (SELECT 1 FROM public.erp_hr_employees e WHERE e.cafe_id = c AND e.active AND e.branch_id = p.branch_id
      AND public.normalize_customer_phone(coalesce(e.payload->>'mobile', '')) = v_phone);
  END IF;
  FOR d IN SELECT * FROM aldeem_pricing_private.discounts x WHERE x.cafe_id = c AND x.branch_id = p.branch_id AND x.kind IN ('branch', 'branch_staff')
      AND aldeem_pricing_private.live(x) AND (x.kind = 'branch' OR staff) ORDER BY x.number LOOP
    SELECT coalesce(sum(v::numeric), 0) INTO base FROM jsonb_each_text(net) g(k, v) WHERE aldeem_pricing_private.in_scope(c, d, g.k::uuid);
    amount := round(least(base, CASE WHEN d.mode = 'percent' THEN base * d.value / 100 ELSE d.value END), 2);
    IF amount > best THEN best := amount; chosen := d; END IF;
  END LOOP;
  IF best = 0 THEN RETURN jsonb_build_object('discount', 0, 'signature', ''); END IF;
  -- Spread the discount over the lines it covers so a later return can be read line by line
  SELECT coalesce(sum(v::numeric), 0) INTO base FROM jsonb_each_text(net) g(k, v) WHERE aldeem_pricing_private.in_scope(c, chosen, g.k::uuid);
  alloc := '{}'::jsonb;
  FOR k IN SELECT g.k FROM jsonb_each_text(net) g(k, v) WHERE aldeem_pricing_private.in_scope(c, chosen, g.k::uuid) LOOP
    alloc := alloc || jsonb_build_object(k, round(best * (net->>k)::numeric / nullif(base, 0), 2));
  END LOOP;
  RETURN jsonb_build_object('discount', best, 'discountId', chosen.id, 'name', chosen.name, 'kind', chosen.kind, 'allocation', alloc, 'afterPromotion', true,
    'label', chosen.name || CASE WHEN chosen.kind = 'branch_staff' THEN ' · خصم موظفي الفرع' ELSE '' END,
    'signature', md5(concat_ws('|', p.id, chosen.id, chosen.revision, best, net::text, coalesce(v_phone, ''), coalesce(promo->>'signature', ''))));
END $function$;
REVOKE ALL ON FUNCTION aldeem_pricing_private.sales_quote(uuid, uuid, jsonb) FROM PUBLIC, anon, authenticated, service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
