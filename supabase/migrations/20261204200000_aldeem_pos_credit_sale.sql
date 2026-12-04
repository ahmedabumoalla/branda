-- Khayal Aldeem credit sales at the till (2026-12-04, seller option «مبيعات آجلة»). A POS sale may now be «آجل»: it goes
-- through the same finance sale with no tender account, so the whole total is posted to the customer's receivable, and the
-- existing Aldeem credit check (credit enabled for the customer, limit, overdue invoices) decides at commit. The seller needs
-- «مبيعات آجلة» and a selected customer.
BEGIN;

DO $execute$
DECLARE d text := pg_get_functiondef('public.aldeem_pos_execute(uuid,text,jsonb,uuid)'::regprocedure);
  a1 text := $x$IF coalesce(p_payload->>'method','') NOT IN('cash','card')$x$;
  a2 text := $x$'accountId',aldeem_pos_private.tender_account(c,p,p_payload)$x$;
BEGIN
  IF (length(d) - length(replace(d, a1, ''))) / length(a1) <> 1 OR (length(d) - length(replace(d, a2, ''))) / length(a2) <> 1 THEN RAISE EXCEPTION 'pos execute anchors changed'; END IF;
  d := replace(d, a1, $x$IF coalesce(p_payload->>'method','') NOT IN('cash','card','credit')$x$);
  -- a credit sale still validates the seller through the tender check, then carries no tender account
  d := replace(d, a2, $x$'accountId',CASE WHEN p_payload->>'method'='credit' THEN (SELECT NULL::uuid FROM (SELECT aldeem_pos_private.tender_account(c,p,(p_payload-'networkId')||'{"method":"cash"}'::jsonb)) checked) ELSE aldeem_pos_private.tender_account(c,p,p_payload) END$x$);
  EXECUTE d;
END $execute$;

CREATE OR REPLACE FUNCTION aldeem_pos_private.seller_sale_gate(c uuid, p_payload jsonb, offer_discount numeric) RETURNS void LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO ''
AS $$
DECLARE perms jsonb := aldeem_pos_private.my_seller(c); gross numeric; cap text;
BEGIN
  IF p_payload->>'method' = 'credit' AND nullif(p_payload->>'partyId', '') IS NULL THEN RAISE EXCEPTION 'اختر العميل قبل البيع الآجل' USING ERRCODE = '22023'; END IF;
  IF perms IS NULL THEN RETURN; END IF;
  IF p_payload->>'method' = 'cash' AND NOT perms->'flags' ? 'مبيعات نقدية' THEN RAISE EXCEPTION 'البيع النقدي غير مسموح لك في تعريف البائع' USING ERRCODE = '42501'; END IF;
  IF p_payload->>'method' = 'card' AND NOT perms->'flags' ? 'إدخال الشبكات' THEN RAISE EXCEPTION 'الدفع بالشبكة غير مسموح لك في تعريف البائع' USING ERRCODE = '42501'; END IF;
  IF p_payload->>'method' = 'credit' AND NOT perms->'flags' ? 'مبيعات آجلة' THEN RAISE EXCEPTION 'البيع الآجل غير مسموح لك في تعريف البائع' USING ERRCODE = '42501'; END IF;
  IF p_payload->>'method' = 'card' AND perms->'flags' ? 'رقم المصادقة إجباري' AND nullif(btrim(coalesce(p_payload->>'cardAuthorization', '')), '') IS NULL THEN
    RAISE EXCEPTION 'أدخل رقم المصادقة الظاهر على إيصال الشبكة' USING ERRCODE = '22023';
  END IF;
  IF perms->'choices'->>'إدخال بيانات العميل' = 'إجباري' AND nullif(p_payload->>'partyId', '') IS NULL THEN RAISE EXCEPTION 'اختر العميل قبل إتمام الفاتورة' USING ERRCODE = '22023'; END IF;
  IF perms->'flags' ? 'بائع الصالة إجباري' AND nullif(p_payload->>'sellerId', '') IS NULL THEN RAISE EXCEPTION 'اختر بائع الصالة قبل إتمام الفاتورة' USING ERRCODE = '22023'; END IF;
  IF nullif(btrim(coalesce(p_payload->>'voucherCode', '')), '') IS NOT NULL AND NOT (perms->'flags' ? 'استخدام العروض' OR perms->'flags' ? 'استخدام كروت الحسم') THEN
    RAISE EXCEPTION 'استخدام القسائم والعروض غير مسموح لك في تعريف البائع' USING ERRCODE = '42501';
  END IF;
  cap := btrim(coalesce(perms->'limits'->>'percent', ''));
  IF cap ~ '^[0-9]{1,3}(\.[0-9]{1,2})?$' AND offer_discount > 0 THEN
    SELECT coalesce(sum((x->>'quantity')::numeric * (x->>'expectedUnitPrice')::numeric), 0) INTO gross FROM jsonb_array_elements(p_payload->'lines') x;
    IF gross > 0 AND offer_discount > round(gross * cap::numeric / 100, 2) + 0.005 THEN
      RAISE EXCEPTION 'الخصم يتجاوز الحد المسموح لك وهو % بالمئة', cap USING ERRCODE = '42501';
    END IF;
  END IF;
END $$;
REVOKE ALL ON FUNCTION aldeem_pos_private.seller_sale_gate(uuid, jsonb, numeric) FROM PUBLIC, anon, authenticated, service_role;
COMMIT;
