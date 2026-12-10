BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '30s';

-- Aldeem productive families: the family window showed every part of the family file to anyone who could open it, so a receiving
-- employee saw the statement, settlements and balances. The family read now returns each part only for the pages the viewer
-- holds, and the window shows only those tabs. The family statement also listed one line per posted item, so a receipt of two
-- products appeared twice: it now shows one line per family document (receipt, return, settlement or reversal) with the same
-- totals and running balance, and keeps every finance document id for the trail
CREATE FUNCTION pg_temp.patch(p_fn regprocedure, p_anchor text, p_replacement text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE d text := pg_get_functiondef(p_fn); n int := (length(d) - length(replace(d, p_anchor, ''))) / length(p_anchor);
BEGIN
  IF n <> 1 THEN RAISE EXCEPTION 'anchor in % found % times: %', p_fn, n, left(p_anchor, 90); END IF;
  EXECUTE replace(d, p_anchor, p_replacement);
END $$;

SELECT pg_temp.patch('aldeem_family_private.family_json(uuid, uuid, boolean)'::regprocedure,
  $p$    'statement', coalesce((SELECT jsonb_agg(row ORDER BY at, jid) FROM (
        SELECT j.created_at at, j.id jid, jsonb_build_object('at', j.created_at, 'document', d.id, 'number', d.number, 'kind', d.kind, 'note', coalesce(nullif(j.memo, ''), d.note),
          'debit', j.debit, 'credit', j.credit,
          'balance', sum(j.credit - j.debit) OVER (ORDER BY j.created_at, j.id)) row
        FROM public.bf_journal j JOIN public.bf_documents d ON (d.cafe_id, d.id) = (j.cafe_id, j.document_id)
        WHERE j.cafe_id = c AND j.account_id = aldeem_family_private.payable(c) AND j.party_id = x.supplier_id) q), '[]'::jsonb))$p$,
  $p$    'statement', coalesce((SELECT jsonb_agg(jsonb_build_object('at', s.at, 'document', s.docs[1], 'documents', to_jsonb(s.docs), 'number', s.number, 'kind', s.kind,
        'note', s.note, 'debit', s.debit, 'credit', s.credit, 'balance', s.balance) ORDER BY s.at, s.k)
      FROM (SELECT g.*, sum(g.credit - g.debit) OVER (ORDER BY g.at, g.k) balance FROM (
        SELECT q.k, min(q.at) at, array_agg(DISTINCT q.doc) docs, min(q.number) number, min(q.kind) kind, min(q.note) note, sum(q.debit) debit, sum(q.credit) credit
        FROM (SELECT coalesce(
              (SELECT 'r' || l.receipt_id FROM aldeem_family_private.receipt_lines l JOIN aldeem_pack_private.postings y ON (y.cafe_id, y.doc_id) = (l.cafe_id, l.doc_id) WHERE l.cafe_id = c AND y.finance_id = d.id LIMIT 1),
              (SELECT 't' || l.return_id FROM aldeem_family_private.return_lines l JOIN aldeem_pack_private.postings y ON (y.cafe_id, y.doc_id) = (l.cafe_id, l.doc_id) WHERE l.cafe_id = c AND y.finance_id = d.id LIMIT 1),
              'd' || d.id) k,
            j.created_at at, d.id doc, d.number, d.kind::text kind, coalesce(nullif(j.memo, ''), d.note) note, j.debit, j.credit
          FROM public.bf_journal j JOIN public.bf_documents d ON (d.cafe_id, d.id) = (j.cafe_id, j.document_id)
          WHERE j.cafe_id = c AND j.account_id = aldeem_family_private.payable(c) AND j.party_id = x.supplier_id) q
        GROUP BY q.k) g) s), '[]'::jsonb))$p$);

SELECT pg_temp.patch('public.aldeem_family_read(uuid, text, uuid, jsonb)'::regprocedure,
  $p$    RETURN aldeem_family_private.family_json(c, p_id, aldeem_family_private.ticked(c, 'producer-accounts', 'view')) || jsonb_build_object('sales', aldeem_family_private.sales(c, p_id, from_d, to_d), 'from', from_d, 'to', to_d);$p$,
  $p$    DECLARE v jsonb; acc boolean := aldeem_family_private.ticked(c, 'producer-accounts', 'view');
      rcv boolean := aldeem_family_private.ticked(c, 'producer-receiving', 'view'); ret boolean := aldeem_family_private.ticked(c, 'producer-returns', 'view');
      sal boolean := aldeem_family_private.ticked(c, 'producer-sales', 'view'); stl boolean := aldeem_family_private.ticked(c, 'producer-settlements', 'view');
    BEGIN
      v := aldeem_family_private.family_json(c, p_id, acc) || jsonb_build_object('sales', CASE WHEN acc OR sal THEN aldeem_family_private.sales(c, p_id, from_d, to_d) ELSE '[]'::jsonb END, 'from', from_d, 'to', to_d);
      IF v IS NULL OR acc THEN RETURN v; END IF;
      -- Each part of the family file only for the pages the viewer holds: money (settlements, statement, balances) for settlements staff,
      -- receipts for receiving staff and only in the warehouses they receive in, returns for returns staff
      IF NOT stl THEN v := v || jsonb_build_object('settlements', '[]'::jsonb, 'statement', '[]'::jsonb, 'owed', NULL, 'approvedUnpaid', NULL); END IF;
      IF NOT rcv THEN v := v || jsonb_build_object('receipts', '[]'::jsonb);
      ELSE v := v || jsonb_build_object('receipts', coalesce((SELECT jsonb_agg(e) FROM jsonb_array_elements(v->'receipts') e WHERE (e->>'id')::uuid IN (
          SELECT r.id FROM aldeem_family_private.receipts r WHERE r.cafe_id = c AND r.family_id = p_id AND r.warehouse_id IN (
            SELECT a.warehouse_id FROM aldeem_pack_private.access a JOIN public.erp_hr_employees e2 ON (e2.cafe_id, e2.id) = (a.cafe_id, a.employee_id)
            WHERE a.cafe_id = c AND e2.user_id = auth.uid() AND e2.active AND a.rights && ARRAY['view', 'receipt']))), '[]'::jsonb));
      END IF;
      IF NOT ret THEN v := v || jsonb_build_object('returns', '[]'::jsonb); END IF;
      IF NOT (rcv OR ret) THEN v := v || jsonb_build_object('items', '[]'::jsonb); END IF;
      RETURN v;
    END;$p$);

COMMIT;
