BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '30s';

-- Aldeem productive families: a paid settlement had no way back, so a payment made from the wrong treasury stayed on the
-- books. «عكس السداد» posts a reversing finance document (the treasury is debited back and the family's payable credited
-- again) and returns the settlement to «معتمدة بانتظار السداد», where it can be paid correctly or cancelled. The original
-- payment document stays, and the family log keeps both document ids. The receiving options also carry each cash treasury's
-- balance so the payment window shows what it holds
CREATE FUNCTION pg_temp.patch(p_fn regprocedure, p_anchor text, p_replacement text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE d text := pg_get_functiondef(p_fn); n int := (length(d) - length(replace(d, p_anchor, ''))) / length(p_anchor);
BEGIN
  IF n <> 1 THEN RAISE EXCEPTION 'anchor in % found % times: %', p_fn, n, left(p_anchor, 90); END IF;
  EXECUTE replace(d, p_anchor, p_replacement);
END $$;

SELECT pg_temp.patch('public.aldeem_family_write(uuid, uuid, text, jsonb)'::regprocedure,
  $p$'settle', 'pay', 'cancel_settlement')$p$,
  $p$'settle', 'pay', 'cancel_settlement', 'reverse_payment')$p$);

SELECT pg_temp.patch('public.aldeem_family_write(uuid, uuid, text, jsonb)'::regprocedure,
  $p$  ELSIF p_action IN ('pay', 'cancel_settlement') THEN
$p$,
  $p$  ELSIF p_action = 'reverse_payment' THEN
    IF NOT aldeem_family_private.ticked(c, 'producer-settlements', 'pay') THEN RAISE EXCEPTION 'لا تملك صلاحية السداد' USING ERRCODE = '42501'; END IF;
    SELECT * INTO st FROM aldeem_family_private.settlements WHERE cafe_id = c AND id = (p->>'id')::uuid FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'التسوية غير موجودة'; END IF;
    IF st.revision IS DISTINCT FROM (p->>'revision')::int THEN RAISE EXCEPTION 'تغيرت التسوية أعد فتحها' USING ERRCODE = '40001'; END IF;
    IF st.status <> 'paid' OR st.finance_id IS NULL OR st.account_id IS NULL THEN RAISE EXCEPTION 'التسوية ليست مسددة'; END IF;
    SELECT * INTO f FROM public.erp_families WHERE id = st.family_id;
    fid := gen_random_uuid();
    INSERT INTO public.bf_documents (id, cafe_id, kind, party_id, account_id, total, paid, note, created_by)
      VALUES (fid, c, 'settlement', f.supplier_id, st.account_id, st.amount, st.amount, left('عكس سداد أسرة منتجة · تسوية رقم ' || st.number, 1000), auth.uid());
    PERFORM brand_finance_private.line(c, fid, st.account_id, st.amount, 0);
    PERFORM brand_finance_private.line(c, fid, aldeem_family_private.payable(c), 0, st.amount, f.supplier_id);
    INSERT INTO public.erp_family_events (cafe_id, family_id, action, payload, actor) VALUES (c, st.family_id, 'aldeem_payment_reversed',
      jsonb_build_object('settlement', st.id, 'amount', st.amount, 'paymentId', st.finance_id, 'reversalId', fid, 'account', st.account_id, 'paidBy', st.paid_by, 'paidAt', st.paid_at), auth.uid());
    UPDATE aldeem_family_private.settlements SET status = 'approved', paid_by = NULL, paid_at = NULL, account_id = NULL, finance_id = NULL, revision = revision + 1
      WHERE cafe_id = c AND id = st.id;
    result := st.id;

  ELSIF p_action IN ('pay', 'cancel_settlement') THEN
$p$);

SELECT pg_temp.patch('public.aldeem_family_read(uuid, text, uuid, jsonb)'::regprocedure,
  $p$jsonb_build_object('id', a.id, 'name', a.name, 'code', a.code, 'kind', a.kind) ORDER BY a.kind, a.code)$p$,
  $p$jsonb_build_object('id', a.id, 'name', a.name, 'code', a.code, 'kind', a.kind,
          'balance', CASE WHEN a.kind = 'cash' THEN (SELECT coalesce(sum(j.debit - j.credit), 0) FROM public.bf_journal j WHERE j.cafe_id = c AND j.account_id = a.id) END) ORDER BY a.kind, a.code)$p$);

COMMIT;
