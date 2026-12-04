-- Khayal Aldeem return flow under the seller definitions (2026-12-04, «إرجاع الفاتورة بكاملها», «عرض فاتورة البيع في المرتجع»,
-- «إنزال الأصناف في المرتجع»). The seller's return rules were checked only when a refund document is posted, which for an
-- employee happens at the owner's approval (the owner is unrestricted), so they now also apply when the employee files the
-- return request. One check serves both: return permission or exchange, the link to the sale, cash and network refunds, the
-- return period, earlier years and, new, returning the whole invoice in one go, which needs «إرجاع الفاتورة بكاملها». The
-- exchange lookup also returns each line's item code and barcode, so a seller without «إنزال الأصناف في المرتجع» adds the
-- returned items one by one by scanning them instead of loading the whole invoice.
BEGIN;

CREATE FUNCTION aldeem_pos_private.seller_refund_check(c uuid, perms jsonb, sale_id uuid, account uuid, paid numeric, total numeric, exchange boolean) RETURNS void LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO ''
AS $$
DECLARE sale public.bf_documents; kind text; days text;
BEGIN
  IF perms IS NULL THEN RETURN; END IF;
  IF exchange THEN
    IF NOT perms->'flags' ? 'مرتجعات استبدال' THEN RAISE EXCEPTION 'الاستبدال غير مسموح لك في تعريف البائع' USING ERRCODE = '42501'; END IF;
  ELSE
    IF NOT perms->'flags' ? 'إدخال مرتجعات' THEN RAISE EXCEPTION 'تسجيل المرتجعات غير مسموح لك في تعريف البائع' USING ERRCODE = '42501'; END IF;
    IF perms->'flags' ? 'قبول المرتجع لفاتورة بيع فقط' AND sale_id IS NULL THEN RAISE EXCEPTION 'اربط المرتجع بفاتورة البيع الأصلية' USING ERRCODE = '22023'; END IF;
    IF coalesce(paid, 0) > 0 AND account IS NOT NULL THEN
      SELECT a.kind INTO kind FROM public.bf_accounts a WHERE a.cafe_id = c AND a.id = account;
      IF kind = 'cash' AND NOT perms->'flags' ? 'مرتجعات نقدية' THEN RAISE EXCEPTION 'رد المرتجع نقدًا غير مسموح لك في تعريف البائع' USING ERRCODE = '42501'; END IF;
      IF kind IN ('bank', 'pos') AND NOT perms->'flags' ? 'مرتجعات شبكة' THEN RAISE EXCEPTION 'رد المرتجع عبر الشبكة غير مسموح لك في تعريف البائع' USING ERRCODE = '42501'; END IF;
    END IF;
  END IF;
  IF sale_id IS NULL THEN RETURN; END IF;
  SELECT * INTO sale FROM public.bf_documents WHERE cafe_id = c AND id = sale_id;
  IF sale.id IS NULL THEN RETURN; END IF;
  days := btrim(coalesce(perms->'limits'->>'days', ''));
  IF perms->'flags' ? 'تحديد الإرجاع بعدد أيام' AND days ~ '^[0-9]{1,4}$'
    AND (sale.created_at AT TIME ZONE 'Asia/Riyadh')::date + days::int < (now() AT TIME ZONE 'Asia/Riyadh')::date THEN
    RAISE EXCEPTION 'انتهت مهلة الإرجاع المسموحة لك وهي % يوم من تاريخ البيع', days USING ERRCODE = '42501';
  END IF;
  IF NOT perms->'flags' ? 'مرتجع من سنوات سابقة'
    AND extract(year FROM sale.created_at AT TIME ZONE 'Asia/Riyadh') < extract(year FROM now() AT TIME ZONE 'Asia/Riyadh') THEN
    RAISE EXCEPTION 'إرجاع فاتورة من سنة سابقة غير مسموح لك في تعريف البائع' USING ERRCODE = '42501';
  END IF;
  IF NOT perms->'flags' ? 'إرجاع الفاتورة بكاملها' AND sale.total > 0 AND coalesce(total, 0) >= sale.total
    AND NOT EXISTS (SELECT 1 FROM public.bf_documents r WHERE r.cafe_id = c AND r.kind = 'refund' AND r.reference_id = sale.id) THEN
    RAISE EXCEPTION 'إرجاع الفاتورة بكاملها غير مسموح لك في تعريف البائع أرجع بعض أصنافها فقط' USING ERRCODE = '42501';
  END IF;
END $$;

CREATE OR REPLACE FUNCTION aldeem_pos_private.seller_refund_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $$
BEGIN
  IF NEW.kind <> 'refund' OR NEW.cafe_id IS DISTINCT FROM aldeem_people_private.cafe() THEN RETURN NEW; END IF;
  PERFORM aldeem_pos_private.seller_refund_check(NEW.cafe_id, aldeem_pos_private.my_seller(NEW.cafe_id), NEW.reference_id, NEW.account_id, NEW.paid, NEW.total,
    NEW.reference_id IS NOT NULL AND aldeem_pos_private.exchange_open(NEW.cafe_id, NEW.reference_id));
  RETURN NEW;
END $$;

-- An employee's return request is checked when it is filed, under the requesting seller's options
CREATE FUNCTION aldeem_pos_private.seller_refund_request_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $$
BEGIN
  IF NEW.cafe_id IS DISTINCT FROM aldeem_people_private.cafe() OR NEW.status IS DISTINCT FROM 'pending' THEN RETURN NEW; END IF;
  PERFORM aldeem_pos_private.seller_refund_check(NEW.cafe_id, aldeem_pos_private.my_seller(NEW.cafe_id), NEW.document_id,
    nullif(NEW.payload->>'accountId', '')::uuid, NEW.paid, NEW.total, false);
  RETURN NEW;
END $$;
CREATE TRIGGER aldeem_seller_refund_request_guard BEFORE INSERT ON public.bf_refund_requests FOR EACH ROW
  EXECUTE FUNCTION aldeem_pos_private.seller_refund_request_guard();

REVOKE ALL ON FUNCTION aldeem_pos_private.seller_refund_check(uuid, jsonb, uuid, uuid, numeric, numeric, boolean), aldeem_pos_private.seller_refund_guard(),
  aldeem_pos_private.seller_refund_request_guard() FROM PUBLIC, anon, authenticated, service_role;

-- The exchange lookup with each line's item code and barcode
DO $lookup$
DECLARE d text := pg_get_functiondef('public.aldeem_pos_exchange_lookup(uuid,uuid,text)'::regprocedure);
  a1 text := $x$'returned_tax', coalesce((l->>'returned_tax')::numeric, 0))), '[]'::jsonb)
      FROM jsonb_array_elements(brand_finance_private.refund_lines(c, f.id, false)) l)$x$;
BEGIN
  IF (length(d) - length(replace(d, a1, ''))) / length(a1) <> 1 THEN RAISE EXCEPTION 'exchange lookup anchor changed'; END IF;
  EXECUTE replace(d, a1, $x$'returned_tax', coalesce((l->>'returned_tax')::numeric, 0), 'sku', coalesce(i.sku, ''), 'barcode', coalesce(i.barcode, ''))), '[]'::jsonb)
      FROM jsonb_array_elements(brand_finance_private.refund_lines(c, f.id, false)) l LEFT JOIN public.bf_items i ON i.cafe_id = c AND i.id = nullif(l->>'item_id', '')::uuid)$x$);
END $lookup$;
COMMIT;
