-- Item sales by period for «إدارة الورديات» (user's word of 2026-12-08): how much of each item was sold in a shift,
-- today, this week (from Sunday), this month or this year, in Riyadh time. Read only, from the original sales and
-- return documents and their lines. A period nets the returns issued in it; a shift nets the returns of its own sales
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE FUNCTION public.brand_finance_item_sales(p_cafe_id uuid, p_period text, p_shift_id uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO '' AS $function$
DECLARE
  v_local timestamp := now() AT TIME ZONE 'Asia/Riyadh';
  v_from timestamptz;
  v_to timestamptz := now();
  v_items jsonb;
  v_totals jsonb;
BEGIN
  PERFORM brand_finance_private.assert_job_access(p_cafe_id, 'brand_finance_item_sales', NULL);
  IF brand_finance_private.role_for(p_cafe_id) NOT IN ('owner', 'manager', 'accountant', 'auditor') THEN
    RAISE EXCEPTION 'Finance manager required' USING ERRCODE = '42501';
  END IF;
  IF p_period IS NULL OR p_period NOT IN ('shift', 'day', 'week', 'month', 'year') THEN RAISE EXCEPTION 'Invalid period'; END IF;

  IF p_period = 'shift' THEN
    SELECT opened_at, coalesce(closed_at, now()) INTO v_from, v_to FROM public.bf_shifts WHERE cafe_id = p_cafe_id AND id = p_shift_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'Shift unavailable' USING ERRCODE = '42501'; END IF;
  ELSE
    v_from := (CASE p_period
      WHEN 'day' THEN date_trunc('day', v_local)
      -- The Saudi week starts on Sunday
      WHEN 'week' THEN date_trunc('day', v_local) - make_interval(days => extract(dow FROM v_local)::int)
      WHEN 'month' THEN date_trunc('month', v_local)
      ELSE date_trunc('year', v_local) END) AT TIME ZONE 'Asia/Riyadh';
  END IF;

  WITH sales AS MATERIALIZED (
    SELECT d.id, d.created_at FROM public.bf_documents d
    WHERE d.cafe_id = p_cafe_id AND d.kind = 'sale'
      AND CASE WHEN p_period = 'shift' THEN d.shift_id = p_shift_id ELSE d.created_at >= v_from AND d.created_at <= v_to END
  ), returns AS MATERIALIZED (
    SELECT d.id, d.created_at FROM public.bf_documents d
    WHERE d.cafe_id = p_cafe_id AND d.kind = 'refund'
      AND CASE WHEN p_period = 'shift' THEN d.reference_id IN (SELECT id FROM sales) ELSE d.created_at >= v_from AND d.created_at <= v_to END
  ), documents AS (
    SELECT id, created_at, 1 AS direction FROM sales UNION ALL SELECT id, created_at, -1 FROM returns
  ), lines AS MATERIALIZED (
    SELECT l.id, l.document_id, l.name, l.quantity, l.net, l.tax, d.direction, d.created_at,
      coalesce('p:' || l.product_id::text, 'i:' || l.item_id::text, 'n:' || l.name) AS product_key
    FROM documents d JOIN public.bf_document_lines l ON l.cafe_id = p_cafe_id AND l.document_id = d.id
  ), grouped AS (
    SELECT product_key,
      (array_agg(name ORDER BY (direction = 1) DESC, created_at DESC, id DESC))[1] AS name,
      coalesce(sum(quantity) FILTER (WHERE direction = 1), 0) AS sold,
      coalesce(sum(quantity) FILTER (WHERE direction = -1), 0) AS returned,
      sum(quantity * direction) AS quantity,
      sum(net * direction) AS net,
      sum((net + tax) * direction) AS total,
      count(DISTINCT document_id) FILTER (WHERE direction = 1) AS invoices
    FROM lines GROUP BY product_key
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object('key', product_key, 'name', name, 'sold', sold, 'returned', returned, 'quantity', quantity,
      'net', round(net, 2), 'total', round(total, 2), 'invoices', invoices) ORDER BY quantity DESC, total DESC, name) FILTER (WHERE rn <= 500), '[]'::jsonb),
    jsonb_build_object('items', count(*), 'quantity', coalesce(sum(quantity), 0), 'net', round(coalesce(sum(net), 0), 2), 'total', round(coalesce(sum(total), 0), 2))
  INTO v_items, v_totals
  FROM (SELECT g.*, row_number() OVER (ORDER BY quantity DESC, total DESC, name) AS rn FROM grouped g) ranked;

  RETURN jsonb_build_object('period', p_period, 'from', v_from, 'to', v_to, 'items', v_items,
    'totals', v_totals || jsonb_build_object('invoices', (SELECT count(*) FROM public.bf_documents d WHERE d.cafe_id = p_cafe_id AND d.kind = 'sale'
      AND CASE WHEN p_period = 'shift' THEN d.shift_id = p_shift_id ELSE d.created_at >= v_from AND d.created_at <= v_to END)));
END;
$function$;

REVOKE ALL ON FUNCTION public.brand_finance_item_sales(uuid, text, uuid) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.brand_finance_item_sales(uuid, text, uuid) TO authenticated;

COMMIT;
