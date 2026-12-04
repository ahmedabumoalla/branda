-- Khayal Aldeem halala removal at the till (2026-12-04, seller choice «حذف أجزاء العملة»: تشغيل فقط / تشغيل وتعديل / تعديل فقط).
-- A POS sale may carry a rounding amount below one riyal that is added to the invoice discount, so the original sale computes
-- the tax and the journal on the reduced total and the receipt notes the dropped amount. «تشغيل فقط» drops the whole fraction
-- (the invoice total must end on a whole riyal), «تشغيل وتعديل» and «تعديل فقط» accept any amount up to 0.99. The amount is not
-- counted in the seller's discount cap. The owner and users outside the employee register are not restricted.
BEGIN;

CREATE FUNCTION aldeem_pos_private.sale_rounding(c uuid, p_payload jsonb) RETURNS numeric LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO ''
AS $$
DECLARE perms jsonb; r numeric := coalesce((p_payload->>'rounding')::numeric, 0); mode text; total numeric := (p_payload->>'expectedTotal')::numeric;
BEGIN
  IF r = 0 THEN RETURN 0; END IF;
  IF r < 0 OR r > 0.99 OR r <> round(r, 2) THEN RAISE EXCEPTION 'حذف الكسور أقل من ريال واحد وبهللتين على الأكثر' USING ERRCODE = '22023'; END IF;
  perms := aldeem_pos_private.my_seller(c);
  IF perms IS NULL THEN RETURN r; END IF;
  mode := perms->'choices'->>'حذف أجزاء العملة';
  IF coalesce(mode, '') NOT IN ('تشغيل فقط', 'تشغيل وتعديل', 'تعديل فقط') THEN RAISE EXCEPTION 'حذف أجزاء العملة غير مسموح لك في تعريف البائع' USING ERRCODE = '42501'; END IF;
  IF mode = 'تشغيل فقط' AND total IS DISTINCT FROM trunc(total) THEN
    RAISE EXCEPTION 'تعريفك يسقط كسور الريال كاملة دون تعديل قيمتها' USING ERRCODE = '42501';
  END IF;
  RETURN r;
END $$;
REVOKE ALL ON FUNCTION aldeem_pos_private.sale_rounding(uuid, jsonb) FROM PUBLIC, anon, authenticated, service_role;

DO $execute$
DECLARE d text := pg_get_functiondef('public.aldeem_pos_execute(uuid,text,jsonb,uuid)'::regprocedure);
  a1 text := $x$PERFORM aldeem_pos_private.seller_sale_gate(c,p_payload,coalesce((promo->>'discount')::numeric,0)+coalesce((pricing->>'discount')::numeric,0));$x$;
  a2 text := $x$nullif(left(btrim(p_payload->>'note'),240),''),$x$;
BEGIN
  IF (length(d) - length(replace(d, a1, ''))) / length(a1) <> 1 OR (length(d) - length(replace(d, a2, ''))) / length(a2) <> 1 THEN RAISE EXCEPTION 'pos execute anchors changed'; END IF;
  d := replace(d, a1, a1 || $x$
   discount:=discount+aldeem_pos_private.sale_rounding(c,p_payload);$x$);
  d := replace(d, a2, a2 || $x$CASE WHEN coalesce((p_payload->>'rounding')::numeric,0)>0 THEN 'حذف كسور '||round((p_payload->>'rounding')::numeric,2)::text END,$x$);
  EXECUTE d;
END $execute$;
COMMIT;
