-- Khayal Aldeem cash receipts and payouts at the till (2026-12-04, seller options «مقبوضات» and «مصروفات»). The cashier records
-- money received into or paid out of the open shift's drawer. Each movement is an original receipt or expense document on the
-- drawer account with the shift attached, posted through the original journal line function and listed in the treasury
-- documents as a voucher, so the shift's expected cash at close, the drawer balance and the journal all include it. The seller
-- needs the matching flag (the owner and users outside the employee register are not restricted).
BEGIN;

CREATE FUNCTION aldeem_pos_private.cash_move(c uuid, p aldeem_pos_private.points, p_payload jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $$
DECLARE perms jsonb := aldeem_pos_private.my_seller(c); sh public.bf_shifts; k text := coalesce(p_payload->>'kind', '');
  amount numeric; category text := coalesce(p_payload->>'category', ''); subcategory text := coalesce(p_payload->>'subcategory', '');
  note text := btrim(coalesce(p_payload->>'note', '')); other uuid; doc uuid := gen_random_uuid(); n bigint; balance numeric;
BEGIN
  IF k NOT IN ('receipt', 'expense') THEN RAISE EXCEPTION 'اختر نوع الحركة قبض أو صرف' USING ERRCODE = '22023'; END IF;
  IF k = 'receipt' AND NOT aldeem_pos_private.seller_has(perms, 'مقبوضات') THEN RAISE EXCEPTION 'تسجيل المقبوضات غير مسموح لك في تعريف البائع' USING ERRCODE = '42501'; END IF;
  IF k = 'expense' AND NOT aldeem_pos_private.seller_has(perms, 'مصروفات') THEN RAISE EXCEPTION 'تسجيل المصروفات غير مسموح لك في تعريف البائع' USING ERRCODE = '42501'; END IF;
  IF NOT p.enabled THEN RAISE EXCEPTION 'نقطة البيع متوقفة'; END IF;
  SELECT s.* INTO sh FROM public.bf_shifts s JOIN aldeem_pos_private.shifts ps ON ps.cafe_id = c AND ps.shift_id = s.id
   WHERE s.cafe_id = c AND ps.point_id = p.id AND s.user_id = auth.uid() AND s.status = 'open' FOR UPDATE OF s;
  IF sh.id IS NULL THEN RAISE EXCEPTION 'افتح وردية باسمك قبل تسجيل حركة الصندوق'; END IF;
  IF coalesce(sh.supervisor_paused, false) THEN RAISE EXCEPTION 'الوردية موقوفة مؤقتًا من المشرف'; END IF;
  amount := (p_payload->>'amount')::numeric;
  IF amount IS NULL OR amount <= 0 OR amount <> round(amount, 2) OR amount > 1000000 THEN RAISE EXCEPTION 'أدخل مبلغًا صحيحًا أكبر من صفر' USING ERRCODE = '22023'; END IF;
  IF length(note) NOT BETWEEN 3 AND 240 THEN RAISE EXCEPTION 'اكتب بيان الحركة في ثلاثة أحرف على الأقل' USING ERRCODE = '22023'; END IF;
  IF (k = 'receipt' AND category NOT IN ('other_income', 'owner_funding')) OR (k = 'expense' AND category <> 'operating_expense') THEN
    RAISE EXCEPTION 'اختر تصنيفًا مناسبًا للحركة' USING ERRCODE = '22023';
  END IF;
  IF subcategory <> '' AND (category <> 'operating_expense' OR subcategory NOT IN ('rent', 'utilities', 'maintenance', 'wages', 'other')) THEN
    RAISE EXCEPTION 'اختر نوع المصروف من القائمة' USING ERRCODE = '22023';
  END IF;
  PERFORM brand_finance_private.terminal_fee_seed(c);
  other := brand_finance_private.account(c, CASE category WHEN 'other_income' THEN '4010' WHEN 'owner_funding' THEN '3000' ELSE '5100' END);
  IF k = 'expense' THEN
    SELECT coalesce(sum(debit - credit), 0) INTO balance FROM public.bf_journal WHERE cafe_id = c AND account_id = sh.account_id;
    IF balance < amount THEN RAISE EXCEPTION 'نقدية الصندوق لا تكفي لهذا المصروف' USING ERRCODE = '22023'; END IF;
  END IF;
  INSERT INTO public.bf_documents (id, cafe_id, kind, shift_id, account_id, total, paid, note, created_by)
  VALUES (doc, c, k, sh.id, sh.account_id, amount, amount, concat_ws(' · ', 'نقطة بيع ' || p.name, note), auth.uid()) RETURNING number INTO n;
  IF k = 'receipt' THEN
    PERFORM brand_finance_private.line(c, doc, sh.account_id, amount, 0);
    PERFORM brand_finance_private.line(c, doc, other, 0, amount);
  ELSE
    PERFORM brand_finance_private.line(c, doc, other, amount, 0);
    PERFORM brand_finance_private.line(c, doc, sh.account_id, 0, amount);
  END IF;
  INSERT INTO public.bf_treasury_documents (cafe_id, document_id, account_id, operation, reference, fee, category, subcategory, cost_center)
  VALUES (c, doc, sh.account_id, 'voucher', '', 0, category, subcategory, '');
  RETURN jsonb_build_object('id', doc, 'number', n, 'kind', k, 'amount', amount, 'shiftId', sh.id);
END $$;
REVOKE ALL ON FUNCTION aldeem_pos_private.cash_move(uuid, aldeem_pos_private.points, jsonb) FROM PUBLIC, anon, authenticated, service_role;

DO $execute$
DECLARE d text := pg_get_functiondef('public.aldeem_pos_execute(uuid,text,jsonb,uuid)'::regprocedure);
  a1 text := $x$p_action NOT IN('point','prices','sale','shift_open','shift_close')$x$;
  a2 text := $x$  ELSIF p_action='shift_close' THEN$x$;
BEGIN
  IF (length(d) - length(replace(d, a1, ''))) / length(a1) <> 1 OR (length(d) - length(replace(d, a2, ''))) / length(a2) <> 1 THEN RAISE EXCEPTION 'pos execute anchors changed'; END IF;
  d := replace(d, a1, $x$p_action NOT IN('point','prices','sale','shift_open','shift_close','cash_move')$x$);
  d := replace(d, a2, $x$  ELSIF p_action='cash_move' THEN result:=aldeem_pos_private.cash_move(c,p,p_payload);
$x$ || a2);
  EXECUTE d;
END $execute$;
COMMIT;
