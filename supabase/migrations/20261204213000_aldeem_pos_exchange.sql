-- Khayal Aldeem exchange at the till (2026-12-04, seller options «مرتجعات استبدال», «سند صرف لاستبدال», «استبدال من كاونتر آخر»).
-- One operation returns items from an earlier sale and sells the replacement basket: the original refund posting returns the
-- items with their tax and cost, settles the returned value on the same tender as the replacement (the drawer for cash, the
-- network account for card), and the replacement goes through the same POS sale. The drawer or network therefore moves only
-- by the difference: collected when the replacement is dearer, paid out when it is cheaper (that payout needs «سند صرف
-- لاستبدال»). A sale issued at another counter or outside the POS needs «استبدال من كاونتر آخر». The Aldeem refund guard keeps
-- the return period, earlier years and the link to the sale, and asks for «مرتجعات استبدال» instead of the return and cash or
-- network refund switches. The refund is allowed to the employee only through a one-time row this function writes inside the
-- same transaction, read by the existing direct POS refund hook as an Aldeem-only branch.
BEGIN;

CREATE TABLE aldeem_pos_private.exchange_tokens (
  cafe_id uuid NOT NULL, actor uuid NOT NULL, txid bigint NOT NULL, sale_id uuid NOT NULL,
  PRIMARY KEY (actor, txid, sale_id)
);
ALTER TABLE aldeem_pos_private.exchange_tokens ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON aldeem_pos_private.exchange_tokens FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION aldeem_pos_private.exchange_open(c uuid, sale uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO ''
AS $$ SELECT auth.uid() IS NOT NULL AND EXISTS (SELECT 1 FROM aldeem_pos_private.exchange_tokens t
  WHERE t.cafe_id = c AND t.actor = auth.uid() AND t.txid = txid_current() AND t.sale_id = sale) $$;
REVOKE ALL ON FUNCTION aldeem_pos_private.exchange_open(uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;

-- The direct POS refund hook: unchanged for MIND, and true for an Aldeem exchange that holds its one-time row
DO $hook$
DECLARE d text := pg_get_functiondef('brand_finance_private.mind_pos_direct_refund(uuid,jsonb)'::regprocedure);
  a text := $x$ELSE false END$x$;
BEGIN
  IF (length(d) - length(replace(d, a, ''))) / length(a) <> 1 THEN RAISE EXCEPTION 'direct refund hook anchor changed'; END IF;
  EXECUTE replace(d, a, $x$ELSE aldeem_pos_private.exchange_open(c, nullif(p->>'documentId','')::uuid) END$x$);
END $hook$;

CREATE OR REPLACE FUNCTION aldeem_pos_private.seller_refund_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $$
DECLARE perms jsonb; sale public.bf_documents; kind text; days text; exchange boolean;
BEGIN
  IF NEW.kind <> 'refund' OR NEW.cafe_id IS DISTINCT FROM aldeem_people_private.cafe() THEN RETURN NEW; END IF;
  perms := aldeem_pos_private.my_seller(NEW.cafe_id);
  IF perms IS NULL THEN RETURN NEW; END IF;
  exchange := NEW.reference_id IS NOT NULL AND aldeem_pos_private.exchange_open(NEW.cafe_id, NEW.reference_id);
  IF exchange THEN
    IF NOT perms->'flags' ? 'مرتجعات استبدال' THEN RAISE EXCEPTION 'الاستبدال غير مسموح لك في تعريف البائع' USING ERRCODE = '42501'; END IF;
  ELSE
    IF NOT perms->'flags' ? 'إدخال مرتجعات' THEN RAISE EXCEPTION 'تسجيل المرتجعات غير مسموح لك في تعريف البائع' USING ERRCODE = '42501'; END IF;
    IF perms->'flags' ? 'قبول المرتجع لفاتورة بيع فقط' AND NEW.reference_id IS NULL THEN RAISE EXCEPTION 'اربط المرتجع بفاتورة البيع الأصلية' USING ERRCODE = '22023'; END IF;
    IF coalesce(NEW.paid, 0) > 0 AND NEW.account_id IS NOT NULL THEN
      SELECT a.kind INTO kind FROM public.bf_accounts a WHERE a.cafe_id = NEW.cafe_id AND a.id = NEW.account_id;
      IF kind = 'cash' AND NOT perms->'flags' ? 'مرتجعات نقدية' THEN RAISE EXCEPTION 'رد المرتجع نقدًا غير مسموح لك في تعريف البائع' USING ERRCODE = '42501'; END IF;
      IF kind IN ('bank', 'pos') AND NOT perms->'flags' ? 'مرتجعات شبكة' THEN RAISE EXCEPTION 'رد المرتجع عبر الشبكة غير مسموح لك في تعريف البائع' USING ERRCODE = '42501'; END IF;
    END IF;
  END IF;
  IF NEW.reference_id IS NOT NULL THEN
    SELECT * INTO sale FROM public.bf_documents WHERE cafe_id = NEW.cafe_id AND id = NEW.reference_id;
    IF sale.id IS NOT NULL THEN
      days := btrim(coalesce(perms->'limits'->>'days', ''));
      IF perms->'flags' ? 'تحديد الإرجاع بعدد أيام' AND days ~ '^[0-9]{1,4}$'
        AND (sale.created_at AT TIME ZONE 'Asia/Riyadh')::date + days::int < (now() AT TIME ZONE 'Asia/Riyadh')::date THEN
        RAISE EXCEPTION 'انتهت مهلة الإرجاع المسموحة لك وهي % يوم من تاريخ البيع', days USING ERRCODE = '42501';
      END IF;
      IF NOT perms->'flags' ? 'مرتجع من سنوات سابقة'
        AND extract(year FROM sale.created_at AT TIME ZONE 'Asia/Riyadh') < extract(year FROM now() AT TIME ZONE 'Asia/Riyadh') THEN
        RAISE EXCEPTION 'إرجاع فاتورة من سنة سابقة غير مسموح لك في تعريف البائع' USING ERRCODE = '42501';
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION aldeem_pos_private.seller_refund_guard() FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION aldeem_pos_private.exchange(c uuid, p aldeem_pos_private.points, p_payload jsonb, p_request uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $$
DECLARE perms jsonb := aldeem_pos_private.my_seller(c); sale public.bf_documents; refund public.bf_documents; sh public.bf_shifts; origin uuid; tender uuid;
  refund_id uuid := md5(p_request::text || ':aldeem-exchange-refund')::uuid; sold jsonb; sale_total numeric; payout numeric; drawer numeric;
BEGIN
  IF NOT aldeem_pos_private.seller_has(perms, 'مرتجعات استبدال') THEN RAISE EXCEPTION 'الاستبدال غير مسموح لك في تعريف البائع' USING ERRCODE = '42501'; END IF;
  IF coalesce(p_payload->>'method', '') NOT IN ('cash', 'card') THEN RAISE EXCEPTION 'اختر تسوية الفرق نقدًا أو شبكة' USING ERRCODE = '22023'; END IF;
  IF NOT p.enabled THEN RAISE EXCEPTION 'نقطة البيع متوقفة'; END IF;
  IF p.revision IS DISTINCT FROM (p_payload->>'revision')::integer THEN RAISE EXCEPTION 'تغيرت إعدادات النقطة أعد فتحها قبل الحفظ' USING ERRCODE = '40001'; END IF;
  SELECT s.* INTO sh FROM public.bf_shifts s JOIN aldeem_pos_private.shifts ps ON ps.cafe_id = c AND ps.shift_id = s.id
   WHERE s.cafe_id = c AND ps.point_id = p.id AND s.user_id = auth.uid() AND s.status = 'open';
  IF sh.id IS NULL THEN RAISE EXCEPTION 'افتح وردية باسمك قبل الاستبدال'; END IF;
  SELECT * INTO sale FROM public.bf_documents WHERE cafe_id = c AND id = nullif(p_payload->>'saleId', '')::uuid AND kind = 'sale' FOR UPDATE;
  IF sale.id IS NULL THEN RAISE EXCEPTION 'فاتورة البيع الأصلية غير موجودة' USING ERRCODE = '22023'; END IF;
  SELECT r.point_id INTO origin FROM aldeem_pos_private.requests r WHERE r.cafe_id = c AND r.document_id = sale.id AND r.action = 'sale' LIMIT 1;
  IF origin IS DISTINCT FROM p.id AND NOT aldeem_pos_private.seller_has(perms, 'استبدال من كاونتر آخر') THEN
    RAISE EXCEPTION 'فاتورة البيع صدرت من كاونتر آخر والاستبدال منها غير مسموح لك في تعريف البائع' USING ERRCODE = '42501';
  END IF;
  IF jsonb_typeof(p_payload->'returnLines') IS DISTINCT FROM 'array' OR jsonb_array_length(p_payload->'returnLines') NOT BETWEEN 1 AND 100 THEN
    RAISE EXCEPTION 'حدد الأصناف المرتجعة في الاستبدال' USING ERRCODE = '22023';
  END IF;
  -- the returned value is settled on the replacement's tender, so the till moves only by the difference
  tender := aldeem_pos_private.tender_account(c, p, p_payload);
  INSERT INTO aldeem_pos_private.exchange_tokens VALUES (c, auth.uid(), txid_current(), sale.id);
  PERFORM brand_finance_private.post_refund(c, jsonb_build_object('documentId', sale.id, 'lines', p_payload->'returnLines', 'expectedTotal', p_payload->'returnTotal',
    'accountId', tender, 'shiftId', sh.id, 'note', concat_ws(' · ', 'استبدال في نقطة بيع ' || p.name, nullif(left(btrim(coalesce(p_payload->>'note', '')), 200), ''))), refund_id);
  DELETE FROM aldeem_pos_private.exchange_tokens WHERE actor = auth.uid() AND txid = txid_current() AND sale_id = sale.id;
  SELECT * INTO refund FROM public.bf_documents WHERE cafe_id = c AND id = refund_id;
  sold := public.aldeem_pos_execute(c, 'sale', (p_payload - 'saleId' - 'returnLines' - 'returnTotal') || jsonb_build_object('redeemPoints', 0,
    'note', concat_ws(' · ', 'استبدال الفاتورة رقم ' || sale.number, nullif(left(btrim(coalesce(p_payload->>'note', '')), 200), ''))), md5(p_request::text || ':aldeem-exchange-sale')::uuid);
  SELECT total INTO sale_total FROM public.bf_documents WHERE cafe_id = c AND id = (sold->>'id')::uuid;
  payout := coalesce(refund.paid, 0) - sale_total;
  IF payout > 0 AND NOT aldeem_pos_private.seller_has(perms, 'سند صرف لاستبدال') THEN
    RAISE EXCEPTION 'صرف فرق الاستبدال للعميل غير مسموح لك في تعريف البائع اختر أصنافًا بقيمة المرتجع أو أكثر' USING ERRCODE = '42501';
  END IF;
  IF payout > 0 AND p_payload->>'method' = 'cash' THEN
    SELECT coalesce(sum(debit - credit), 0) INTO drawer FROM public.bf_journal WHERE cafe_id = c AND account_id = tender;
    IF drawer < 0 THEN RAISE EXCEPTION 'نقدية الصندوق لا تكفي لصرف فرق الاستبدال' USING ERRCODE = '22023'; END IF;
  END IF;
  RETURN sold || jsonb_build_object('exchange', true, 'refundId', refund.id, 'refundNumber', refund.number, 'refundTotal', refund.total,
    'refundPaid', refund.paid, 'saleTotal', sale_total, 'difference', sale_total - coalesce(refund.paid, 0), 'originalNumber', sale.number);
END $$;
REVOKE ALL ON FUNCTION aldeem_pos_private.exchange(uuid, aldeem_pos_private.points, jsonb, uuid) FROM PUBLIC, anon, authenticated, service_role;

DO $execute$
DECLARE d text := pg_get_functiondef('public.aldeem_pos_execute(uuid,text,jsonb,uuid)'::regprocedure);
  a1 text := $x$'shift_open','shift_close','cash_move')$x$;
  a2 text := $x$  ELSIF p_action='cash_move' THEN$x$;
BEGIN
  IF (length(d) - length(replace(d, a1, ''))) / length(a1) <> 1 OR (length(d) - length(replace(d, a2, ''))) / length(a2) <> 1 THEN RAISE EXCEPTION 'pos execute anchors changed'; END IF;
  d := replace(d, a1, $x$'shift_open','shift_close','cash_move','exchange')$x$);
  d := replace(d, a2, $x$  ELSIF p_action='exchange' THEN result:=aldeem_pos_private.exchange(c,p,p_payload,p_request);
$x$ || a2);
  EXECUTE d;
END $execute$;
COMMIT;
