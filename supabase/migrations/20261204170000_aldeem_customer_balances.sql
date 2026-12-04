-- Khayal Aldeem customer balances are real (2026-12-04, user's word «لا تخلي شي للعرض فقط»). The customer lookup returned
-- 0 for every balance and «أرصدة العملاء» opened the plain customer list. The balance is now the customer's receivable in the
-- ledger (the same figure the invoice credit check uses), and a balances register lists each customer's due amount, credit
-- limit, what is still available on credit and whether an invoice is past its payment term.
BEGIN;

CREATE OR REPLACE FUNCTION erp_customer_private.aldeem_receivable(c uuid, customer uuid) RETURNS numeric LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO ''
AS $$
  SELECT coalesce(sum(j.debit - j.credit), 0) FROM public.bf_journal j
  JOIN public.bf_accounts a ON a.cafe_id = j.cafe_id AND a.id = j.account_id
  WHERE j.cafe_id = c AND j.party_id = customer AND a.kind = 'receivable';
$$;
REVOKE ALL ON FUNCTION erp_customer_private.aldeem_receivable(uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;

DO $lookup$
DECLARE d text := pg_get_functiondef('public.aldeem_customer_lookup(uuid,text,uuid[])'::regprocedure);
  a text := $x$p.active,0 AS balance,$x$;
BEGIN
  IF (length(d) - length(replace(d, a, ''))) / length(a) <> 1 THEN RAISE EXCEPTION 'customer lookup anchor changed'; END IF;
  EXECUTE replace(d, a, $x$p.active,erp_customer_private.aldeem_receivable(p.cafe_id,p.id) AS balance,$x$);
END $lookup$;

CREATE FUNCTION public.aldeem_customer_balances(p_query text DEFAULT '', p_filter text DEFAULT 'due', p_offset int DEFAULT 0)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO ''
AS $$
DECLARE c uuid := aldeem_people_private.cafe(); q text := lower(btrim(coalesce(p_query, ''))); result jsonb;
BEGIN
  IF c IS NULL OR NOT aldeem_people_private.section_allowed(c, ARRAY['customer-balances'], ARRAY['view']) THEN
    RAISE EXCEPTION 'هذه الصفحة ليست ضمن صلاحياتك' USING ERRCODE = '42501';
  END IF;
  IF p_filter NOT IN ('all', 'due', 'credit', 'overdue') OR p_offset NOT BETWEEN 0 AND 1000000 OR length(q) > 100 THEN RAISE EXCEPTION 'طلب غير صالح'; END IF;
  WITH ledger AS (
    SELECT j.party_id, sum(j.debit - j.credit) AS balance FROM public.bf_journal j
    JOIN public.bf_accounts a ON a.cafe_id = j.cafe_id AND a.id = j.account_id
    WHERE j.cafe_id = c AND a.kind = 'receivable' AND j.party_id IS NOT NULL GROUP BY j.party_id
  ), people AS (
    SELECT p.id, p.name, p.phone, coalesce(l.balance, 0) AS balance,
      coalesce(p.details->>'creditEnabled', 'false') = 'true' AS enabled,
      CASE WHEN coalesce(p.details->>'creditLimit', '') ~ '^[0-9]{1,13}(\.[0-9]{1,2})?$' THEN (p.details->>'creditLimit')::numeric ELSE 0 END AS ceiling,
      CASE WHEN coalesce(p.details->>'creditDays', '') ~ '^[0-9]{1,4}$' THEN (p.details->>'creditDays')::int ELSE 0 END AS days,
      coalesce(profile.code, p.details->>'customerCode', '') AS code
    FROM public.bf_parties p LEFT JOIN ledger l ON l.party_id = p.id
    LEFT JOIN public.erp_customer_profiles profile ON profile.cafe_id = p.cafe_id AND profile.id = p.id
    WHERE p.cafe_id = c AND p.kind = 'customer'
      AND (q = '' OR lower(p.name) LIKE '%' || q || '%' OR coalesce(p.phone, '') LIKE '%' || q || '%' OR lower(coalesce(profile.code, '')) LIKE '%' || q || '%')
  ), graded AS (
    SELECT people.*, enabled AND balance > 0 AND EXISTS (
      SELECT 1 FROM public.bf_documents d WHERE d.cafe_id = c AND d.party_id = people.id AND d.kind = 'sale'
        AND (d.created_at AT TIME ZONE 'Asia/Riyadh')::date + people.days < (now() AT TIME ZONE 'Asia/Riyadh')::date
        AND coalesce((brand_finance_private.document_state(c, d.id)->>'outstanding')::numeric, 0) > 0) AS overdue
    FROM people WHERE p_filter = 'all' OR (p_filter = 'due' AND balance > 0) OR (p_filter = 'credit' AND enabled) OR (p_filter = 'overdue' AND enabled AND balance > 0)
  ), matched AS (SELECT * FROM graded WHERE p_filter <> 'overdue' OR overdue)
  SELECT jsonb_build_object(
    'summary', (SELECT jsonb_build_object('customers', count(*), 'due', coalesce(sum(balance) FILTER (WHERE balance > 0), 0), 'dueCustomers', count(*) FILTER (WHERE balance > 0),
      'advance', coalesce(-sum(balance) FILTER (WHERE balance < 0), 0), 'overdue', count(*) FILTER (WHERE overdue), 'overdueAmount', coalesce(sum(balance) FILTER (WHERE overdue), 0)) FROM matched),
    'rows', coalesce((SELECT jsonb_agg(jsonb_build_object('id', m.id, 'name', m.name, 'phone', m.phone, 'code', m.code, 'balance', m.balance, 'enabled', m.enabled,
        'limit', m.ceiling, 'days', m.days, 'available', CASE WHEN m.enabled AND NOT m.overdue THEN greatest(m.ceiling - greatest(m.balance, 0), 0) ELSE 0 END, 'overdue', m.overdue,
        'lastSale', (SELECT max(d.created_at) FROM public.bf_documents d WHERE d.cafe_id = c AND d.party_id = m.id AND d.kind = 'sale')) ORDER BY m.balance DESC, m.name)
      FROM (SELECT * FROM matched ORDER BY balance DESC, name OFFSET p_offset LIMIT 50) m), '[]'::jsonb),
    'more', (SELECT count(*) > p_offset + 50 FROM matched))
  INTO result;
  RETURN result;
END $$;

REVOKE ALL ON FUNCTION public.aldeem_customer_balances(text, text, int) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.aldeem_customer_balances(text, text, int) TO authenticated;
COMMIT;
