BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '30s';

-- «سداد دفعة» on a supplier's page pays without naming an invoice, and the purchase payment books that as an advance:
-- debit 1315 «دفعات وأرصدة الموردين» for the supplier, credit the chosen bank or cash account. The supplier's balance,
-- statement and documents read only the payable accounts, so the payment vanished from the supplier's page and from
-- the supplier portal: on 2026-12-10 a 50 riyal bank payment to «مورد اختبار البوابة» left the balance at 665 and the
-- statement without the payment. The supplier's account now reads the payable lines and the supplier's advance lines
-- (account 1315) together, so a payment lowers the balance and appears in the statement; an advance applied to an
-- invoice later moves between the two and leaves the balance unchanged. The documents and the portal's payments list
-- also show these payments

CREATE OR REPLACE FUNCTION aldeem_purchase_private.balance(c uuid, s uuid)
 RETURNS numeric
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  SELECT coalesce(sum(j.credit - j.debit), 0) FROM public.bf_journal j JOIN public.bf_accounts a ON a.cafe_id = j.cafe_id AND a.id = j.account_id
  WHERE j.cafe_id = c AND j.party_id = s AND (a.kind = 'payable' OR a.code = '1315');
$function$;

DO $mig$
DECLARE
  def text; n int;
  pay_doc constant text := ' OR kind = ''journal'' AND EXISTS (SELECT 1 FROM public.bf_journal pj JOIN public.bf_accounts pa ON pa.cafe_id = pj.cafe_id AND pa.id = pj.account_id WHERE pj.cafe_id = c AND pj.document_id = bf_documents.id AND pa.code = ''1315'')';
BEGIN
  -- The owner's supplier page: statement lines and documents
  def := pg_get_functiondef('public.aldeem_suppliers_read(text, uuid, jsonb)'::regprocedure);
  n := (length(def) - length(replace(def, 'AND j.party_id = v_s.id AND a.kind = ''payable''', ''))) / length('AND j.party_id = v_s.id AND a.kind = ''payable''');
  IF n <> 1 THEN RAISE EXCEPTION 'aldeem_suppliers_read statement filter found % times', n; END IF;
  def := replace(def, 'AND j.party_id = v_s.id AND a.kind = ''payable''', 'AND j.party_id = v_s.id AND (a.kind = ''payable'' OR a.code = ''1315'')');
  n := (length(def) - length(replace(def, 'party_id = v_s.id AND kind IN (''purchase'', ''refund'', ''expense'')', ''))) / length('party_id = v_s.id AND kind IN (''purchase'', ''refund'', ''expense'')');
  IF n <> 1 THEN RAISE EXCEPTION 'aldeem_suppliers_read documents filter found % times', n; END IF;
  def := replace(def, 'party_id = v_s.id AND kind IN (''purchase'', ''refund'', ''expense'')', 'party_id = v_s.id AND (kind IN (''purchase'', ''refund'', ''expense'', ''settlement'')' || pay_doc || ')');
  EXECUTE def;

  -- The supplier portal: statement lines and payments
  def := pg_get_functiondef('public.aldeem_supplier_portal(text, uuid)'::regprocedure);
  n := (length(def) - length(replace(def, 'AND j.party_id = s AND a.kind = ''payable''', ''))) / length('AND j.party_id = s AND a.kind = ''payable''');
  IF n <> 1 THEN RAISE EXCEPTION 'aldeem_supplier_portal statement filter found % times', n; END IF;
  def := replace(def, 'AND j.party_id = s AND a.kind = ''payable''', 'AND j.party_id = s AND (a.kind = ''payable'' OR a.code = ''1315'')');
  n := (length(def) - length(replace(def, 'party_id = s AND kind IN (''settlement'', ''expense'')', ''))) / length('party_id = s AND kind IN (''settlement'', ''expense'')');
  IF n <> 1 THEN RAISE EXCEPTION 'aldeem_supplier_portal payments filter found % times', n; END IF;
  def := replace(def, 'party_id = s AND kind IN (''settlement'', ''expense'')', 'party_id = s AND (kind IN (''settlement'', ''expense'')' || pay_doc || ')');
  EXECUTE def;
END $mig$;

COMMIT;
