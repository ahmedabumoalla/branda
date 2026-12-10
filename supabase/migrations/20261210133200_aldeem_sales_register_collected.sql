-- Aldeem sales register: «المدفوع» and the partial grade counted only the amount paid at checkout, so a credit invoice
-- settled later from «تسجيل دفعة» showed 0.00 paid in the table, Excel and print, and a partly settled one was graded
-- unpaid. Starts from the live definition (branch scope of 20261210126200 kept) and only changes the paid figure
BEGIN;
SET LOCAL lock_timeout='2s';
SET LOCAL statement_timeout='30s';

CREATE OR REPLACE FUNCTION public.aldeem_sales_register(p_source text DEFAULT 'all'::text, p_status text DEFAULT 'all'::text, p_search text DEFAULT ''::text, p_from date DEFAULT NULL::date, p_to date DEFAULT NULL::date, p_offset integer DEFAULT 0)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE c uuid := aldeem_people_private.cafe(); q text := lower(btrim(coalesce(p_search, ''))); result jsonb;
  -- A branch-bound employee lists only the invoices of his branch, the owner and account-wide roles every branch (erp_enterprise_private.branch_for)
  scoped uuid := CASE WHEN c IS NULL THEN NULL ELSE erp_enterprise_private.branch_for(c, erp_enterprise_private.role_for(c)) END;
BEGIN
  IF c IS NULL OR NOT aldeem_people_private.section_allowed(c, ARRAY['sales-invoices'], ARRAY['view']) THEN
    RAISE EXCEPTION 'هذه الصفحة ليست ضمن صلاحياتك' USING ERRCODE = '42501';
  END IF;
  IF p_source NOT IN ('all', 'pos', 'finance') OR p_status NOT IN ('all', 'paid', 'partial', 'unpaid', 'refunded') OR p_offset NOT BETWEEN 0 AND 10000000 OR length(q) > 120 THEN
    RAISE EXCEPTION 'طلب غير صالح';
  END IF;
  WITH base AS (
    SELECT d.*, s.state, p.name AS party_name, p.phone AS party_phone
    FROM public.bf_documents d
    LEFT JOIN public.bf_parties p ON p.cafe_id = d.cafe_id AND p.id = d.party_id
    CROSS JOIN LATERAL (SELECT brand_finance_private.document_state(c, d.id) AS state) s
    WHERE d.cafe_id = c AND d.kind = 'sale'
      AND (scoped IS NULL OR EXISTS (SELECT 1 FROM public.erp_branch_documents bd WHERE bd.cafe_id = c AND bd.document_id = d.id AND bd.branch_id = scoped))
      AND coalesce(s.state->>'document_type', 'invoice') <> 'debit'
      AND (p_source = 'all' OR (p_source = 'pos') = (d.shift_id IS NOT NULL))
      AND (p_from IS NULL OR d.created_at >= (p_from::timestamp AT TIME ZONE 'Asia/Riyadh'))
      AND (p_to IS NULL OR d.created_at < ((p_to + 1)::timestamp AT TIME ZONE 'Asia/Riyadh'))
      AND (q = '' OR d.number::text LIKE '%' || q || '%' OR lower(coalesce(s.state->>'display_number', '')) LIKE '%' || q || '%'
        OR lower(coalesce(p.name, '')) LIKE '%' || q || '%' OR coalesce(d.customer_phone, '') LIKE '%' || q || '%' OR coalesce(p.phone, '') LIKE '%' || q || '%')
  ), graded AS (
    SELECT g.*, CASE WHEN (g.state->>'refunded')::boolean THEN 'refunded'
      WHEN (g.state->>'outstanding')::numeric <= 0 THEN 'paid'
      WHEN g.collected > 0 THEN 'partial' ELSE 'unpaid' END AS grade
    -- Collected = paid at checkout plus later payments (settlements), net of refunds: total less refunds less what is still due
    FROM (SELECT b.*, greatest(b.total - coalesce((b.state->>'refunded_total')::numeric, 0) + coalesce((b.state->>'refunded_paid')::numeric, 0)
      - coalesce((b.state->>'outstanding')::numeric, 0), 0) AS collected FROM base b) g
  ), matched AS (SELECT * FROM graded WHERE p_status = 'all' OR grade = p_status)
  SELECT jsonb_build_object(
    'summary', (SELECT jsonb_build_object('count', count(*), 'total', coalesce(sum(total), 0), 'paid', coalesce(sum(collected), 0),
        'outstanding', coalesce(sum((state->>'outstanding')::numeric), 0), 'refunded', coalesce(sum((state->>'refunded_total')::numeric), 0),
        'pos', count(*) FILTER (WHERE shift_id IS NOT NULL), 'unpaid', count(*) FILTER (WHERE grade IN ('unpaid', 'partial'))) FROM matched),
    'rows', coalesce((SELECT jsonb_agg(to_jsonb(m) - 'cafe_id' - 'created_by' - 'state' - 'grade' - 'party_name' - 'party_phone' - 'collected' || m.state
        || jsonb_build_object('lines', brand_finance_private.refund_lines(c, m.id, true), 'customer_name', m.party_name, 'customer_party_phone', m.party_phone, 'grade', m.grade,
          'paid', m.collected, 'paid_at_checkout', (m.state->>'paid')::numeric)
        ORDER BY m.created_at DESC, m.id)
      FROM (SELECT * FROM matched ORDER BY created_at DESC, id OFFSET p_offset LIMIT 50) m), '[]'::jsonb),
    'more', (SELECT count(*) > p_offset + 50 FROM matched))
  INTO result;
  RETURN result;
END $function$;

COMMIT;
