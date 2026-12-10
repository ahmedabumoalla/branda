BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '30s';

-- Aldeem productive families: paying a family settlement from a treasury that does not hold the amount left the treasury
-- negative, and the finance engine then refused every sale and invoice of the account («الرصيد النقدي أو رصيد العهدة غير كاف»).
-- A payment from a cash treasury is now refused in Arabic with the available balance, the same rule the finance engine keeps
-- for physical cash. Bank accounts keep their timing balances
CREATE FUNCTION pg_temp.patch(p_fn regprocedure, p_anchor text, p_replacement text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE d text := pg_get_functiondef(p_fn); n int := (length(d) - length(replace(d, p_anchor, ''))) / length(p_anchor);
BEGIN
  IF n <> 1 THEN RAISE EXCEPTION 'anchor in % found % times: %', p_fn, n, left(p_anchor, 90); END IF;
  EXECUTE replace(d, p_anchor, p_replacement);
END $$;

SELECT pg_temp.patch('public.aldeem_family_write(uuid, uuid, text, jsonb)'::regprocedure,
  $p$        THEN RAISE EXCEPTION 'اختر خزينة أو بنكًا للسداد'; END IF;
$p$,
  $p$        THEN RAISE EXCEPTION 'اختر خزينة أو بنكًا للسداد'; END IF;
      IF EXISTS (SELECT 1 FROM public.bf_accounts WHERE cafe_id = c AND id = acct AND kind = 'cash') THEN
        SELECT coalesce(sum(debit - credit), 0) INTO v FROM public.bf_journal WHERE cafe_id = c AND account_id = acct;
        IF v + 0.005 < st.amount THEN
          RAISE EXCEPTION 'رصيد الخزينة لا يكفي لسداد التسوية · المتاح % ر.س', to_char(greatest(v, 0), 'FM999999990.00');
        END IF;
      END IF;
$p$);

COMMIT;
