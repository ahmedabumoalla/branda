-- «تقارير الورديات» (user's word of 2026-12-08): every sale and return of the brand in a chosen period, across all
-- shifts. Read only, from the original documents, their lines and their payments.
-- Payment method: the paid part by the kind of the account it went to (cash, card, bank), the unpaid part is credit.
-- A line's amount is split across its invoice's methods in proportion to them.
-- Source: a hospital order placed from the menu or at the counter (hospital_orders.finance_document_id), a named order
-- source (bf_invoice_order_sources), otherwise the point of sale. A return takes the source of the sale it returns
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE FUNCTION public.brand_finance_period_sales(p_cafe_id uuid, p_from date, p_to date, p_offset integer DEFAULT 0)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO '' AS $function$
DECLARE
  v_from timestamptz;
  v_to timestamptz;
  v_offset integer := greatest(0, least(coalesce(p_offset, 0), 100000));
  v_result jsonb;
BEGIN
  PERFORM brand_finance_private.assert_job_access(p_cafe_id, 'brand_finance_period_sales', NULL);
  IF brand_finance_private.role_for(p_cafe_id) NOT IN ('owner', 'manager', 'accountant', 'auditor') THEN
    RAISE EXCEPTION 'Finance manager required' USING ERRCODE = '42501';
  END IF;
  IF p_from IS NULL OR p_to IS NULL OR p_to < p_from OR p_to - p_from > 370 THEN RAISE EXCEPTION 'Invalid period'; END IF;
  v_from := p_from::timestamp AT TIME ZONE 'Asia/Riyadh';
  v_to := (p_to + 1)::timestamp AT TIME ZONE 'Asia/Riyadh';

  WITH docs AS MATERIALIZED (
    SELECT (brand_finance_private.payment_document(d)).* FROM public.bf_documents d
    WHERE d.cafe_id = p_cafe_id AND d.kind IN ('sale', 'refund') AND d.created_at >= v_from AND d.created_at < v_to
  ), tagged AS MATERIALIZED (
    SELECT d.id, d.kind, d.number, d.created_at, d.created_by, d.shift_id, d.total, coalesce(d.paid, 0) AS paid,
      CASE WHEN d.kind = 'sale' THEN 1 ELSE -1 END AS direction,
      coalesce(a.kind, '') AS account_kind, coalesce(src.source, 'pos') AS source
    FROM docs d
    LEFT JOIN public.bf_accounts a ON a.cafe_id = p_cafe_id AND a.id = d.account_id
    LEFT JOIN LATERAL (
      SELECT x.source FROM (
        SELECT CASE h.source WHEN 'menu' THEN 'hospital_menu' ELSE 'hospital_counter' END AS source, 1 AS rank
        FROM public.hospital_orders h
        WHERE h.cafe_id = p_cafe_id AND h.finance_document_id = CASE WHEN d.kind = 'sale' THEN d.id ELSE d.reference_id END
        UNION ALL
        SELECT 'order:' || left(o.source_name, 60), 2 FROM public.bf_invoice_order_sources o
        WHERE o.cafe_id = p_cafe_id AND o.document_id = CASE WHEN d.kind = 'sale' THEN d.id ELSE d.reference_id END
      ) x ORDER BY x.rank LIMIT 1
    ) src ON true
  ), shares AS MATERIALIZED (
    SELECT t.id, m.method, m.amount FROM tagged t
    CROSS JOIN LATERAL (VALUES
      (CASE t.account_kind WHEN 'cash' THEN 'cash' WHEN 'pos' THEN 'card' WHEN 'bank' THEN 'bank' WHEN 'receivable' THEN 'credit' ELSE 'other' END, least(t.paid, t.total)),
      ('credit', greatest(t.total - t.paid, 0))
    ) m(method, amount)
    WHERE m.amount > 0
  ), lines AS MATERIALIZED (
    SELECT t.id AS doc_id, t.direction, t.total AS doc_total, t.source, t.created_at, l.id AS line_id, l.name, l.quantity, l.net + l.tax AS amount,
      coalesce('p:' || l.product_id::text, 'i:' || l.item_id::text, 'n:' || l.name) AS key
    FROM tagged t JOIN public.bf_document_lines l ON l.cafe_id = p_cafe_id AND l.document_id = t.id
  ), product_methods AS (
    SELECT key, jsonb_object_agg(method, round(amount, 2)) AS methods FROM (
      SELECT l.key, s.method, sum(l.amount * l.direction * s.amount / l.doc_total) AS amount
      FROM lines l JOIN shares s ON s.id = l.doc_id WHERE l.doc_total > 0 GROUP BY 1, 2
    ) x GROUP BY key
  ), product_sources AS (
    SELECT key, jsonb_object_agg(source, jsonb_build_object('quantity', quantity, 'amount', round(amount, 2))) AS sources FROM (
      SELECT key, source, sum(quantity * direction) AS quantity, sum(amount * direction) AS amount FROM lines GROUP BY 1, 2
    ) x GROUP BY key
  ), products AS (
    SELECT l.key, (array_agg(l.name ORDER BY (l.direction = 1) DESC, l.created_at DESC, l.line_id DESC))[1] AS name,
      coalesce(sum(l.quantity) FILTER (WHERE l.direction = 1), 0) AS sold,
      coalesce(sum(l.quantity) FILTER (WHERE l.direction = -1), 0) AS returned,
      sum(l.quantity * l.direction) AS quantity, sum(l.amount * l.direction) AS amount
    FROM lines l GROUP BY l.key
  ), ranked AS (
    SELECT p.*, row_number() OVER (ORDER BY p.quantity DESC, p.amount DESC, p.name) AS rn FROM products p
  ), order_page AS (
    SELECT t.* FROM tagged t ORDER BY t.created_at DESC, t.id DESC OFFSET v_offset LIMIT 50
  )
  SELECT jsonb_build_object(
    'from', p_from, 'to', p_to,
    'totals', (SELECT jsonb_build_object(
      'sales', round(coalesce(sum(total) FILTER (WHERE direction = 1), 0), 2),
      'returns', round(coalesce(sum(total) FILTER (WHERE direction = -1), 0), 2),
      'net', round(coalesce(sum(total * direction), 0), 2),
      'orders', count(*) FILTER (WHERE direction = 1), 'refunds', count(*) FILTER (WHERE direction = -1)) FROM tagged),
    'methods', coalesce((SELECT jsonb_object_agg(method, amount) FROM (
      SELECT s.method, round(sum(s.amount * t.direction), 2) AS amount FROM shares s JOIN tagged t ON t.id = s.id GROUP BY s.method) x), '{}'::jsonb),
    'sources', coalesce((SELECT jsonb_agg(jsonb_build_object('source', source, 'orders', orders, 'refunds', refunds, 'amount', amount) ORDER BY amount DESC) FROM (
      SELECT source, count(*) FILTER (WHERE direction = 1) AS orders, count(*) FILTER (WHERE direction = -1) AS refunds, round(sum(total * direction), 2) AS amount
      FROM tagged GROUP BY source) x), '[]'::jsonb),
    'productCount', (SELECT count(*) FROM products),
    'products', coalesce((SELECT jsonb_agg(jsonb_build_object('key', r.key, 'name', r.name, 'sold', r.sold, 'returned', r.returned, 'quantity', r.quantity,
        'amount', round(r.amount, 2), 'methods', coalesce(m.methods, '{}'::jsonb), 'sources', coalesce(s.sources, '{}'::jsonb)) ORDER BY r.rn)
      FROM ranked r LEFT JOIN product_methods m ON m.key = r.key LEFT JOIN product_sources s ON s.key = r.key WHERE r.rn <= 500), '[]'::jsonb),
    'orderCount', (SELECT count(*) FROM tagged), 'offset', v_offset, 'limit', 50,
    'orders', coalesce((SELECT jsonb_agg(jsonb_build_object('id', o.id, 'kind', o.kind, 'number', o.number, 'at', o.created_at, 'source', o.source,
        'total', o.total, 'methods', coalesce((SELECT jsonb_object_agg(s.method, s.amount) FROM shares s WHERE s.id = o.id), '{}'::jsonb),
        'employee', coalesce(brand_finance_private.cash_employee_name(p_cafe_id, o.created_by), ''),
        'shift', sh.shift_number) ORDER BY o.created_at DESC, o.id DESC)
      FROM order_page o LEFT JOIN public.bf_shifts sh ON sh.cafe_id = p_cafe_id AND sh.id = o.shift_id), '[]'::jsonb)
  ) INTO v_result;
  RETURN v_result;
END;
$function$;

REVOKE ALL ON FUNCTION public.brand_finance_period_sales(uuid, date, date, integer) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.brand_finance_period_sales(uuid, date, date, integer) TO authenticated;

COMMIT;
