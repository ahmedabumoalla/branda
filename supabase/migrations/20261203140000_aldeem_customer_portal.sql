-- Khayal Aldeem customer portal: a customer signs in with a WhatsApp code to their own page and sees their points, the
-- full points ledger with branch and invoice, their invoices with lines and VAT, and how to earn and redeem.
-- Identity comes only from the verified phone of the signed-in account (auth.users.phone) plus app_metadata aldeem_customer;
-- nothing a browser sends is trusted as a phone. Admission is silent: an unknown phone gets the same answer and no code.
-- Also: a read-only points trail across branches (earned where, redeemed where, and the flow between them, first in first out
-- exactly as erp_points_private.balance spends) for the owner and staff with the franchise settlements or customer points page.
BEGIN;

DO $guard$
BEGIN
  IF md5(pg_get_functiondef('phone_otp_delivery_private.claim_admission(text,text)'::regprocedure)) <> '6f2a9f56e8ad435f91b963ccd041180c' THEN
    RAISE EXCEPTION 'claim_admission changed: review before extending it';
  END IF;
END $guard$;

CREATE SCHEMA aldeem_customer_private;
REVOKE ALL ON SCHEMA aldeem_customer_private FROM PUBLIC, anon, authenticated, service_role;

-- ── Sign-in code ───────────────────────────────────────────────────────────────────────────────────────────
ALTER TABLE public.customer_phone_otp_requests DROP CONSTRAINT customer_phone_otp_requests_purpose_check;
ALTER TABLE public.customer_phone_otp_requests ADD CONSTRAINT customer_phone_otp_requests_purpose_check
  CHECK (purpose = ANY (ARRAY['customer_signup'::text, 'customer_login'::text, 'finance_cashier_login'::text, 'aldeem_employee_login'::text, 'aldeem_customer_login'::text]));
ALTER TABLE public.customer_phone_otp_requests ADD CONSTRAINT customer_phone_otp_requests_aldeem_customer_ip_check
  CHECK (purpose <> 'aldeem_customer_login' OR (finance_ip_hash IS NOT NULL AND finance_ip_hash ~ '^[a-f0-9]{64}$'));

-- A phone that may receive an Aldeem customer code: an active Aldeem customer, or a phone with points or a recorded sale
CREATE FUNCTION public.aldeem_customer_phone_enabled(p_phone text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO ''
AS $$
  WITH c AS (SELECT aldeem_people_private.cafe() id), k AS (SELECT brand_phone_private.normalize((SELECT id FROM c), p_phone) key, public.normalize_customer_phone(p_phone) sa)
  SELECT coalesce(brand_phone_private.valid_mobile(p_phone), false) AND (SELECT key FROM k) IS NOT NULL
    AND EXISTS (SELECT 1 FROM public.cafes x WHERE x.id = (SELECT id FROM c) AND x.deleted_at IS NULL AND x.status IN ('active', 'published'))
    AND (EXISTS (SELECT 1 FROM public.bf_parties p WHERE p.cafe_id = (SELECT id FROM c) AND p.kind = 'customer' AND p.active
           AND (brand_phone_private.normalize(p.cafe_id, p.phone) = (SELECT key FROM k) OR public.normalize_customer_phone(p.phone) = (SELECT sa FROM k)))
      OR EXISTS (SELECT 1 FROM public.erp_points_ledger l WHERE l.cafe_id = (SELECT id FROM c) AND l.phone = (SELECT key FROM k))
      OR EXISTS (SELECT 1 FROM public.bf_sale_customers s WHERE s.cafe_id = (SELECT id FROM c) AND public.normalize_customer_phone(s.phone) = (SELECT sa FROM k)));
$$;

CREATE FUNCTION public.begin_aldeem_customer_otp_request(p_phone_normalized text, p_provider_instance text, p_ip_hash text, p_global_daily_limit integer DEFAULT 20)
RETURNS TABLE(request_id uuid, result text, retry_after_seconds integer) LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $$
DECLARE c uuid := aldeem_people_private.cafe(); v_request uuid; v_latest timestamptz; v_count integer; v_seen boolean;
BEGIN
  IF p_phone_normalized IS NULL OR NOT brand_phone_private.valid_mobile(p_phone_normalized)
     OR p_provider_instance IS NULL OR length(p_provider_instance) NOT BETWEEN 1 AND 200
     OR p_ip_hash IS NULL OR p_ip_hash !~ '^[a-f0-9]{64}$' OR p_global_daily_limit IS NULL OR p_global_daily_limit < 1
     OR NOT public.aldeem_customer_phone_enabled(p_phone_normalized) THEN
    RETURN QUERY SELECT NULL::uuid, 'unavailable'::text, NULL::integer; RETURN;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('aldeem-customer-otp-phone:' || p_phone_normalized, 0));
  PERFORM pg_advisory_xact_lock(hashtextextended('aldeem-customer-otp-ip:' || p_ip_hash, 0));
  PERFORM pg_advisory_xact_lock(hashtextextended('customer-phone-otp-global:' || p_provider_instance, 0));
  SELECT max(r.created_at) INTO v_latest FROM public.customer_phone_otp_requests r WHERE r.purpose = 'aldeem_customer_login' AND r.phone_normalized = p_phone_normalized;
  IF v_latest > now() - interval '60 seconds' THEN
    RETURN QUERY SELECT NULL::uuid, 'cooldown'::text, greatest(1, ceil(extract(epoch FROM v_latest + interval '60 seconds' - now()))::integer); RETURN;
  END IF;
  SELECT count(*) INTO v_count FROM public.customer_phone_otp_requests r WHERE r.purpose = 'aldeem_customer_login' AND r.phone_normalized = p_phone_normalized AND r.created_at >= now() - interval '1 hour';
  IF v_count >= 3 THEN RETURN QUERY SELECT NULL::uuid, 'hourly_limit'::text, NULL::integer; RETURN; END IF;
  SELECT count(*) INTO v_count FROM public.customer_phone_otp_requests r WHERE r.purpose = 'aldeem_customer_login' AND r.finance_ip_hash = p_ip_hash AND r.created_at >= now() - interval '1 hour';
  IF v_count >= 20 THEN RETURN QUERY SELECT NULL::uuid, 'hourly_limit'::text, NULL::integer; RETURN; END IF;
  SELECT count(*) INTO v_count FROM public.customer_phone_otp_requests r WHERE r.purpose = 'aldeem_customer_login' AND r.phone_normalized = p_phone_normalized AND r.created_at >= now() - interval '24 hours';
  IF v_count >= 6 THEN RETURN QUERY SELECT NULL::uuid, 'daily_limit'::text, NULL::integer; RETURN; END IF;
  SELECT EXISTS (SELECT 1 FROM public.customer_phone_otp_requests r WHERE r.provider_instance = p_provider_instance AND r.phone_normalized = p_phone_normalized
    AND r.status IN ('pending', 'accepted') AND r.created_at >= date_trunc('day', now())) INTO v_seen;
  SELECT count(DISTINCT r.phone_normalized) INTO v_count FROM public.customer_phone_otp_requests r
  WHERE r.provider_instance = p_provider_instance AND r.status IN ('pending', 'accepted') AND r.created_at >= date_trunc('day', now());
  IF NOT v_seen AND v_count >= p_global_daily_limit THEN RETURN QUERY SELECT NULL::uuid, 'global_limit'::text, NULL::integer; RETURN; END IF;
  IF EXISTS (SELECT 1 FROM public.customer_phone_otp_requests r WHERE r.phone_normalized = p_phone_normalized AND r.provider_instance = p_provider_instance
    AND r.status = 'pending' AND r.provider_dispatched_at IS NULL AND r.created_at > now() - interval '2 minutes') THEN
    RETURN QUERY SELECT NULL::uuid, 'cooldown'::text, 60; RETURN;
  END IF;
  INSERT INTO public.customer_phone_otp_requests (cafe_id, phone_normalized, purpose, provider_instance, finance_ip_hash)
  VALUES (c, p_phone_normalized, 'aldeem_customer_login', p_provider_instance, p_ip_hash) RETURNING id INTO v_request;
  RETURN QUERY SELECT v_request, 'created'::text, 60;
END $$;

CREATE FUNCTION public.complete_aldeem_customer_otp_request(p_request_id uuid, p_accepted boolean) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $$
BEGIN
  UPDATE public.customer_phone_otp_requests
  SET status = CASE WHEN p_accepted OR provider_dispatched_at IS NOT NULL THEN 'accepted' ELSE 'failed' END, completed_at = now()
  WHERE id = p_request_id AND purpose = 'aldeem_customer_login' AND status = 'pending';
END $$;

-- The code hook admits the customer purpose for Aldeem only
DO $claim$
DECLARE src text := pg_get_functiondef('phone_otp_delivery_private.claim_admission(text,text)'::regprocedure);
  a text := E'AND platform_access_private.service_enabled(c.id,''finance'') AND public.aldeem_employee_phone_enabled(p_phone_normalized))';
BEGIN
  IF (length(src) - length(replace(src, a, ''))) / length(a) <> 1 THEN RAISE EXCEPTION 'claim_admission anchor not found'; END IF;
  src := replace(src, a, a || E'\n   OR\n   (r.purpose=''aldeem_customer_login'' AND r.finance_ip_hash IS NOT NULL AND c.id=aldeem_people_private.cafe() AND c.status IN(''active'',''published'')\n    AND public.aldeem_customer_phone_enabled(p_phone_normalized))');
  EXECUTE src;
END $claim$;

-- ── The signed-in customer ─────────────────────────────────────────────────────────────────────────────────
-- Phone keys of the signed-in Aldeem customer: the ledger key and the Saudi form used on invoices. Raises otherwise
CREATE FUNCTION aldeem_customer_private.me(OUT cafe uuid, OUT ledger_key text, OUT sa_key text) LANGUAGE plpgsql STABLE SET search_path TO ''
AS $$
DECLARE u auth.users%ROWTYPE;
BEGIN
  cafe := aldeem_people_private.cafe();
  SELECT * INTO u FROM auth.users WHERE id = auth.uid();
  IF NOT FOUND OR u.phone IS NULL OR u.phone_confirmed_at IS NULL OR u.deleted_at IS NOT NULL
     OR coalesce(u.raw_app_meta_data->'aldeem_customer', 'false'::jsonb) <> 'true'::jsonb THEN
    RAISE EXCEPTION 'سجّل دخولك برقم جوالك أولًا' USING ERRCODE = '42501';
  END IF;
  ledger_key := brand_phone_private.normalize(cafe, u.phone);
  sa_key := public.normalize_customer_phone(u.phone);
  IF ledger_key IS NULL OR NOT public.aldeem_customer_phone_enabled(u.phone) THEN
    RAISE EXCEPTION 'لا يوجد حساب عميل لهذا الرقم في الديم' USING ERRCODE = '42501';
  END IF;
END $$;

-- The customer's documents: sales and refunds tied to this phone by customer, party or loyalty record
CREATE FUNCTION aldeem_customer_private.documents(c uuid, sa text) RETURNS SETOF uuid LANGUAGE sql STABLE SET search_path TO ''
AS $$
  SELECT d.id FROM public.bf_documents d WHERE d.cafe_id = c AND d.kind IN ('sale', 'refund') AND (
    public.normalize_customer_phone(d.customer_phone) = sa
    OR d.party_id IN (SELECT p.id FROM public.bf_parties p WHERE p.cafe_id = c AND p.kind = 'customer' AND public.normalize_customer_phone(p.phone) = sa)
    OR d.id IN (SELECT s.document_id FROM public.bf_sale_customers s WHERE s.cafe_id = c AND public.normalize_customer_phone(s.phone) = sa));
$$;

CREATE FUNCTION public.aldeem_customer_portal() RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO ''
AS $$
DECLARE m record; cfg jsonb; bal integer; next_exp record;
BEGIN
  SELECT * INTO m FROM aldeem_customer_private.me();
  cfg := erp_points_private.settings(m.cafe);
  bal := erp_points_private.balance(m.cafe, m.ledger_key);
  -- The next points to expire: unspent earnings, oldest first, as the balance spends them
  SELECT g.expires_at at, sum(g.left_points)::integer points INTO next_exp FROM (
    SELECT l.expires_at, l.points - greatest(0, least(l.points, s.n - (sum(l.points) OVER (ORDER BY l.created_at, l.id) - l.points))) left_points
    FROM public.erp_points_ledger l CROSS JOIN (SELECT coalesce(-sum(points), 0) n FROM public.erp_points_ledger WHERE cafe_id = m.cafe AND phone = m.ledger_key AND points < 0) s
    WHERE l.cafe_id = m.cafe AND l.phone = m.ledger_key AND l.points > 0) g
  WHERE g.left_points > 0 AND g.expires_at > now() GROUP BY g.expires_at ORDER BY g.expires_at LIMIT 1;
  RETURN jsonb_build_object(
    'brand', (SELECT name FROM public.cafes WHERE id = m.cafe),
    'name', (SELECT p.name FROM public.bf_parties p WHERE p.cafe_id = m.cafe AND p.kind = 'customer' AND public.normalize_customer_phone(p.phone) = m.sa_key ORDER BY p.active DESC, p.id LIMIT 1),
    'phone', '0' || right(m.sa_key, 9),
    'points', jsonb_build_object('enabled', erp_points_private.active(m.cafe), 'balance', bal, 'value', round(bal * (cfg->>'pointValue')::numeric, 2),
      'earned', (SELECT coalesce(sum(points), 0) FROM public.erp_points_ledger WHERE cafe_id = m.cafe AND phone = m.ledger_key AND points > 0),
      'redeemed', (SELECT coalesce(-sum(points), 0) FROM public.erp_points_ledger WHERE cafe_id = m.cafe AND phone = m.ledger_key AND kind = 'redeem'),
      'nextExpiry', CASE WHEN next_exp.at IS NULL THEN NULL ELSE jsonb_build_object('at', next_exp.at, 'points', next_exp.points) END),
    'rules', jsonb_build_object('earnPerRiyal', cfg->'earnPerRiyal', 'minInvoice', cfg->'minInvoice', 'pointValue', cfg->'pointValue',
      'minRedeemPoints', cfg->'minRedeemPoints', 'maxRedeemPercent', cfg->'maxRedeemPercent', 'expiryDays', cfg->'expiryDays'),
    'invoices', jsonb_build_object('count', (SELECT count(*) FROM aldeem_customer_private.documents(m.cafe, m.sa_key) x(id) JOIN public.bf_documents d ON d.id = x.id AND d.kind = 'sale'),
      'spent', (SELECT coalesce(sum(CASE WHEN d.kind = 'sale' THEN d.total ELSE -d.total END), 0) FROM aldeem_customer_private.documents(m.cafe, m.sa_key) x(id) JOIN public.bf_documents d ON d.id = x.id)));
END $$;

CREATE FUNCTION public.aldeem_customer_points_ledger(p_offset integer DEFAULT 0) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO ''
AS $$
DECLARE m record;
BEGIN
  SELECT * INTO m FROM aldeem_customer_private.me();
  RETURN jsonb_build_object(
    'total', (SELECT count(*) FROM public.erp_points_ledger WHERE cafe_id = m.cafe AND phone = m.ledger_key),
    'rows', coalesce((SELECT jsonb_agg(jsonb_build_object('id', x.id, 'kind', x.kind, 'points', x.points, 'amount', x.amount, 'note', x.note, 'at', x.created_at, 'expiresAt', x.expires_at,
        'branch', x.branch, 'document', x.document_id, 'number', x.number) ORDER BY x.created_at DESC, x.id DESC)
      FROM (SELECT l.*, b.name branch, d.number FROM public.erp_points_ledger l
        LEFT JOIN public.branches b ON b.id = l.branch_id AND b.cafe_id = l.cafe_id
        LEFT JOIN public.bf_documents d ON d.id = l.document_id AND d.cafe_id = l.cafe_id
        WHERE l.cafe_id = m.cafe AND l.phone = m.ledger_key ORDER BY l.created_at DESC, l.id DESC
        OFFSET greatest(coalesce(p_offset, 0), 0) LIMIT 50) x), '[]'::jsonb));
END $$;

CREATE FUNCTION public.aldeem_customer_invoices(p_offset integer DEFAULT 0) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO ''
AS $$
DECLARE m record;
BEGIN
  SELECT * INTO m FROM aldeem_customer_private.me();
  RETURN jsonb_build_object(
    'total', (SELECT count(*) FROM aldeem_customer_private.documents(m.cafe, m.sa_key)),
    'rows', coalesce((SELECT jsonb_agg(jsonb_build_object('id', x.id, 'number', x.number, 'kind', x.kind, 'at', x.created_at, 'total', x.total, 'tax', x.tax, 'branch', x.branch) ORDER BY x.created_at DESC, x.id DESC)
      FROM (SELECT d.id, d.number, d.kind, d.created_at, d.total, d.tax, b.name branch FROM public.bf_documents d
        LEFT JOIN public.erp_branch_documents bd ON bd.cafe_id = d.cafe_id AND bd.document_id = d.id
        LEFT JOIN public.branches b ON b.id = bd.branch_id AND b.cafe_id = d.cafe_id
        WHERE d.id IN (SELECT * FROM aldeem_customer_private.documents(m.cafe, m.sa_key)) ORDER BY d.created_at DESC, d.id DESC
        OFFSET greatest(coalesce(p_offset, 0), 0) LIMIT 30) x), '[]'::jsonb));
END $$;

CREATE FUNCTION public.aldeem_customer_invoice(p_document uuid) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO ''
AS $$
DECLARE m record; d public.bf_documents%ROWTYPE; b uuid;
BEGIN
  SELECT * INTO m FROM aldeem_customer_private.me();
  SELECT * INTO d FROM public.bf_documents WHERE cafe_id = m.cafe AND id = p_document;
  IF NOT FOUND OR NOT EXISTS (SELECT 1 FROM aldeem_customer_private.documents(m.cafe, m.sa_key) x(id) WHERE x.id = p_document) THEN
    RAISE EXCEPTION 'الفاتورة غير متاحة' USING ERRCODE = '42501';
  END IF;
  SELECT branch_id INTO b FROM public.erp_branch_documents WHERE cafe_id = m.cafe AND document_id = d.id;
  RETURN jsonb_build_object('id', d.id, 'number', d.number, 'kind', d.kind, 'at', d.created_at,
    'subtotal', d.subtotal, 'discount', d.discount, 'tax', d.tax, 'total', d.total, 'vatRate', d.vat_rate, 'taxInclusive', d.tax_inclusive,
    'seller', jsonb_build_object('name', (SELECT name FROM public.cafes WHERE id = m.cafe), 'branch', (SELECT name FROM public.branches WHERE id = b AND cafe_id = m.cafe),
      'taxNumber', (SELECT nullif(tax_number, '') FROM public.erp_branch_details WHERE cafe_id = m.cafe AND branch_id = b)),
    'points', (SELECT coalesce(jsonb_agg(jsonb_build_object('kind', l.kind, 'points', l.points, 'amount', l.amount) ORDER BY l.created_at), '[]'::jsonb)
      FROM public.erp_points_ledger l WHERE l.cafe_id = m.cafe AND l.document_id = d.id AND l.phone = m.ledger_key),
    'lines', coalesce((SELECT jsonb_agg(jsonb_build_object('name', l.name, 'quantity', l.quantity, 'unit', l.unit_label, 'price', l.unit_price, 'net', l.net, 'tax', l.tax, 'vatRate', l.vat_rate) ORDER BY l.id)
      FROM public.bf_document_lines l WHERE l.cafe_id = m.cafe AND l.document_id = d.id), '[]'::jsonb));
END $$;

-- ── Points trail across branches ───────────────────────────────────────────────────────────────────────────
CREATE FUNCTION public.aldeem_points_trail(p_from date, p_to date) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO ''
AS $$
DECLARE c uuid := aldeem_people_private.cafe(); f timestamptz; t timestamptz;
BEGIN
  IF auth.uid() IS NULL OR NOT (aldeem_pack_private.ticked(c, 'franchise-settlements', 'view') OR aldeem_pack_private.ticked(c, 'customer-points', 'view'))
    THEN RAISE EXCEPTION 'لا تملك صلاحية هذا التقرير' USING ERRCODE = '42501'; END IF;
  IF p_from IS NULL OR p_to IS NULL OR p_from > p_to OR p_to - p_from > 400 THEN RAISE EXCEPTION 'اختر فترة صحيحة لا تتجاوز ٤٠٠ يوم'; END IF;
  f := p_from::timestamp AT TIME ZONE 'Asia/Riyadh'; t := (p_to + 1)::timestamp AT TIME ZONE 'Asia/Riyadh';
  RETURN jsonb_build_object(
    'branches', coalesce((SELECT jsonb_agg(jsonb_build_object('branch', x.branch_id, 'name', coalesce(b.name, 'بدون فرع'), 'earned', x.earned, 'redeemed', x.redeemed,
        'redeemedValue', x.redeemed_value, 'adjusted', x.adjusted, 'customers', x.customers) ORDER BY x.earned DESC)
      FROM (SELECT l.branch_id, sum(l.points) FILTER (WHERE l.kind = 'earn') earned, -sum(l.points) FILTER (WHERE l.kind = 'redeem') redeemed,
          sum(l.amount) FILTER (WHERE l.kind = 'redeem') redeemed_value, sum(l.points) FILTER (WHERE l.kind IN ('adjust', 'reverse')) adjusted, count(DISTINCT l.phone) customers
        FROM public.erp_points_ledger l WHERE l.cafe_id = c AND l.created_at >= f AND l.created_at < t GROUP BY l.branch_id) x
      LEFT JOIN public.branches b ON b.id = x.branch_id AND b.cafe_id = c), '[]'::jsonb),
    -- Each redemption in the period is matched, first in first out, to the earnings it spent: earned at one branch, spent at another
    'flows', coalesce((SELECT jsonb_agg(jsonb_build_object('from', q.earn_branch, 'fromName', coalesce(eb.name, 'بدون فرع'), 'to', q.redeem_branch, 'toName', coalesce(rb.name, 'بدون فرع'), 'points', q.points) ORDER BY q.points DESC)
      FROM (SELECT e.branch_id earn_branch, r.branch_id redeem_branch, sum(greatest(0, least(e.hi, r.hi) - greatest(e.lo, r.lo)))::integer points
        FROM (SELECT phone, branch_id, sum(points) OVER w - points lo, sum(points) OVER w hi FROM public.erp_points_ledger
              WHERE cafe_id = c AND points > 0 WINDOW w AS (PARTITION BY phone ORDER BY created_at, id)) e
        JOIN (SELECT phone, branch_id, created_at, sum(-points) OVER w - (-points) lo, sum(-points) OVER w hi FROM public.erp_points_ledger
              WHERE cafe_id = c AND points < 0 WINDOW w AS (PARTITION BY phone ORDER BY created_at, id)) r
          ON r.phone = e.phone AND e.lo < r.hi AND r.lo < e.hi
        WHERE r.created_at >= f AND r.created_at < t GROUP BY 1, 2) q
      LEFT JOIN public.branches eb ON eb.id = q.earn_branch AND eb.cafe_id = c
      LEFT JOIN public.branches rb ON rb.id = q.redeem_branch AND rb.cafe_id = c WHERE q.points > 0), '[]'::jsonb),
    'outstanding', (SELECT coalesce(sum(erp_points_private.balance(c, p.phone)), 0) FROM (SELECT DISTINCT phone FROM public.erp_points_ledger WHERE cafe_id = c) p));
END $$;

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA aldeem_customer_private FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.aldeem_customer_phone_enabled(text), public.begin_aldeem_customer_otp_request(text, text, text, integer),
  public.complete_aldeem_customer_otp_request(uuid, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.aldeem_customer_phone_enabled(text), public.begin_aldeem_customer_otp_request(text, text, text, integer),
  public.complete_aldeem_customer_otp_request(uuid, boolean) TO service_role;
REVOKE ALL ON FUNCTION public.aldeem_customer_portal(), public.aldeem_customer_points_ledger(integer), public.aldeem_customer_invoices(integer),
  public.aldeem_customer_invoice(uuid), public.aldeem_points_trail(date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.aldeem_customer_portal(), public.aldeem_customer_points_ledger(integer), public.aldeem_customer_invoices(integer),
  public.aldeem_customer_invoice(uuid), public.aldeem_points_trail(date, date) TO authenticated;
COMMIT;
