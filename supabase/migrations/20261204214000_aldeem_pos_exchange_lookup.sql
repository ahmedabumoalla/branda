-- Khayal Aldeem exchange at the till: the cashier finds the original sale from the POS itself (2026-12-04). The lookup is open
-- to a seller allowed «مرتجعات استبدال» at a point he may enter, searches by invoice number, display number, customer name or
-- phone within the point's branch, and returns each sale's returnable lines from the original refund line reader with the
-- outstanding amount and the counter that issued it. Returns from another counter are flagged so the screen asks for
-- «استبدال من كاونتر آخر»; the exchange itself checks it again.
BEGIN;

CREATE FUNCTION public.aldeem_pos_exchange_lookup(p_cafe uuid, p_point uuid, p_query text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $$
DECLARE c uuid := p_cafe; p aldeem_pos_private.points; q text := btrim(translate(coalesce(p_query, ''), '٠١٢٣٤٥٦٧٨٩', '0123456789')); numeric_query text; result jsonb;
  before_context text := current_setting('aldeem.pos_context', true);
BEGIN
  PERFORM aldeem_pos_private.role_for(c);
  IF length(q) NOT BETWEEN 1 AND 100 THEN RETURN '[]'::jsonb; END IF;
  p := aldeem_pos_private.point(c, p_point); PERFORM aldeem_pos_private.enter(c, p.id);
  IF NOT aldeem_pos_private.seller_has(aldeem_pos_private.my_seller(c), 'مرتجعات استبدال') THEN RAISE EXCEPTION 'الاستبدال غير مسموح لك في تعريف البائع' USING ERRCODE = '42501'; END IF;
  IF q ~ '^#?[[:space:]]*[0-9]+$' THEN numeric_query := coalesce(nullif(ltrim(regexp_replace(q, '^#?[[:space:]]*', ''), '0'), ''), '0'); END IF;
  WITH found AS MATERIALIZED (
    SELECT d.id, d.number, d.party_id, d.created_at, d.total,
      coalesce(nullif(e.display_number, ''), nullif(ci.snapshot->>'displayNumber', ''), d.number::text) AS display_number,
      coalesce(nullif(ci.snapshot#>>'{customer,name}', ''), nullif(a.name, ''), 'عميل نقدي') AS customer_name,
      (SELECT r.point_id FROM aldeem_pos_private.requests r WHERE r.cafe_id = c AND r.document_id = d.id AND r.action = 'sale' LIMIT 1) AS point_id
    FROM public.bf_documents d
    LEFT JOIN public.bf_parties a ON a.cafe_id = d.cafe_id AND a.id = d.party_id
    LEFT JOIN public.bf_invoice_extensions e ON e.cafe_id = d.cafe_id AND e.document_id = d.id
    LEFT JOIN public.bf_company_invoices ci ON ci.cafe_id = d.cafe_id AND ci.document_id = d.id
    WHERE d.cafe_id = c AND d.kind = 'sale' AND e.source_id IS NULL
      AND erp_branch_private.row_allowed(c, p.branch_id, to_jsonb(d), '')
      AND (d.number::text = numeric_query OR lower(coalesce(e.display_number, ci.snapshot->>'displayNumber', '')) = lower(q)
        OR (length(q) >= 3 AND strpos(lower(coalesce(ci.snapshot#>>'{customer,name}', '') || ' ' || coalesce(a.name, '') || ' ' || coalesce(a.phone, '') || ' ' || coalesce(d.customer_phone, '')), lower(q)) > 0))
    ORDER BY d.created_at DESC, d.id DESC LIMIT 10
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', f.id, 'number', f.number, 'displayNumber', f.display_number, 'customerName', f.customer_name,
    'partyId', f.party_id, 'createdAt', f.created_at, 'total', f.total,
    'outstanding', coalesce((brand_finance_private.document_state(c, f.id)->>'outstanding')::numeric, 0),
    'counter', coalesce((SELECT x.name FROM aldeem_pos_private.points x WHERE x.cafe_id = c AND x.id = f.point_id), ''),
    'otherCounter', f.point_id IS DISTINCT FROM p.id,
    'lines', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', l->>'id', 'name', l->>'name', 'quantity', (l->>'quantity')::numeric,
        'returned_quantity', coalesce((l->>'returned_quantity')::numeric, 0), 'unit_price', (l->>'unit_price')::numeric,
        'net', (l->>'net')::numeric, 'tax', (l->>'tax')::numeric, 'returned_net', coalesce((l->>'returned_net')::numeric, 0),
        'returned_tax', coalesce((l->>'returned_tax')::numeric, 0))), '[]'::jsonb)
      FROM jsonb_array_elements(brand_finance_private.refund_lines(c, f.id, false)) l)) ORDER BY f.created_at DESC, f.id DESC), '[]'::jsonb)
  INTO result FROM found f;
  PERFORM set_config('aldeem.pos_context', coalesce(before_context, ''), true);
  RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.aldeem_pos_exchange_lookup(uuid, uuid, text) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.aldeem_pos_exchange_lookup(uuid, uuid, text) TO authenticated;
COMMIT;
