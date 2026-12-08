-- 2026-12-08, the owner's word: a brand with several plans renewed by its saved card is charged once for their
-- total, not once per plan. The plans due together become one checkout group of requests and one charge, approved
-- all together or refunded whole. A failure fails them together and they are tried again together, so a plan is
-- never renewed by another plan's payment
BEGIN;

ALTER TABLE subscription_card_private.renewal_attempts ADD COLUMN IF NOT EXISTS checkout_group uuid;
CREATE INDEX IF NOT EXISTS subscription_card_renewal_attempts_group ON subscription_card_private.renewal_attempts (checkout_group, created_at, id)
  WHERE checkout_group IS NOT NULL;

-- A group payment may now be a renewal charge of the saved card
CREATE OR REPLACE FUNCTION public.approve_card_paid_checkout(p_group uuid, p_payment jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_cafe_id uuid;
  v_request public.subscription_payment_requests%ROWTYPE;
  v_ids uuid[] := '{}';
  v_starts timestamptz[] := '{}';
  v_start timestamptz;
  v_subscriptions uuid[] := '{}';
  v_count integer;
  v_open integer;
  v_free integer;
  v_sum_halalas bigint;
  v_lead uuid;
  v_payment_id text := p_payment->>'paymentId';
  v_token text := nullif(p_payment->>'token', '');
  v_brand text := left(coalesce(p_payment->>'brand', ''), 20);
  v_last text := coalesce(substring(p_payment->>'lastFour' from '^[0-9]{4}$'), '');
  v_known subscription_card_private.payments%ROWTYPE;
  v_old_token text;
  v_label text;
  v_requested_by uuid;
  v_kind text := coalesce(p_payment->>'kind', 'checkout');
  v_attempt subscription_card_private.renewal_attempts%ROWTYPE;
  i integer;
BEGIN
  IF p_group IS NULL OR p_payment IS NULL OR jsonb_typeof(p_payment) <> 'object' OR octet_length(p_payment::text) > 4000
     OR coalesce(p_payment->>'provider', '') <> 'moyasar'
     OR coalesce(v_payment_id, '') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     OR v_kind NOT IN ('checkout', 'renewal')
     -- A renewal of several plans is one charge of the saved card: its id is the group's first try, and no card is saved by it
     OR (v_kind = 'renewal' AND (coalesce(p_payment->>'attemptId', '') <> v_payment_id OR v_token IS NOT NULL))
     OR coalesce(p_payment->>'amountHalalas', '') !~ '^[0-9]{1,12}$'
     OR (v_token IS NOT NULL AND v_token !~ '^token_[A-Za-z0-9]{8,80}$') THEN
    RAISE EXCEPTION 'Invalid card payment';
  END IF;

  -- Same lock order as checkout, bank approval and assignment: brand, requests, subscriptions
  SELECT cafe_id, id INTO v_cafe_id, v_lead FROM public.subscription_payment_requests WHERE checkout_group = p_group ORDER BY created_at, id LIMIT 1;
  IF NOT FOUND THEN RETURN jsonb_build_object('approved', false, 'reason', 'request_missing'); END IF;
  PERFORM 1 FROM public.cafes WHERE id = v_cafe_id AND deleted_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('approved', false, 'reason', 'brand_unavailable', 'requestId', v_lead); END IF;
  PERFORM 1 FROM public.subscription_payment_requests WHERE checkout_group = p_group ORDER BY created_at, id FOR UPDATE;
  IF EXISTS (SELECT 1 FROM public.subscription_payment_requests WHERE checkout_group = p_group AND cafe_id <> v_cafe_id) THEN
    RETURN jsonb_build_object('approved', false, 'reason', 'request_missing', 'requestId', v_lead);
  END IF;

  -- One gateway payment settles one group, once
  SELECT * INTO v_known FROM subscription_card_private.payments WHERE provider_payment_id = v_payment_id;
  IF FOUND THEN
    IF v_known.status = 'paid' AND v_known.checkout_group = p_group THEN
      RETURN jsonb_build_object('approved', true, 'already', true, 'requestId', v_lead,
        'subscriptionIds', (SELECT coalesce(jsonb_agg(approved_subscription_id ORDER BY created_at, id), '[]'::jsonb)
          FROM public.subscription_payment_requests WHERE checkout_group = p_group AND status = 'approved'));
    END IF;
    RETURN jsonb_build_object('approved', false, 'already', true, 'requestId', v_lead,
      'reason', CASE WHEN v_known.status = 'paid' THEN 'payment_used' ELSE 'payment_refunded' END);
  END IF;

  SELECT count(*), count(*) FILTER (WHERE status IN ('awaiting_receipt', 'pending_review')), count(*) FILTER (WHERE amount_sar <= 0),
    coalesce(sum(round(amount_sar * 100)::bigint), 0)
  INTO v_count, v_open, v_free, v_sum_halalas
  FROM public.subscription_payment_requests WHERE checkout_group = p_group;
  -- Every plan of the group must still be waiting for this payment: one closed means the payment is not for this group
  IF v_open <> v_count THEN RETURN jsonb_build_object('approved', false, 'reason', 'request_closed', 'requestId', v_lead); END IF;
  IF v_free > 0 OR v_sum_halalas <= 0 THEN RETURN jsonb_build_object('approved', false, 'reason', 'nothing_due', 'requestId', v_lead); END IF;
  IF upper(coalesce(p_payment->>'currency', '')) <> 'SAR' OR (p_payment->>'amountHalalas')::bigint <> v_sum_halalas THEN
    RETURN jsonb_build_object('approved', false, 'reason', 'amount_mismatch', 'requestId', v_lead);
  END IF;
  IF public.brand_account_not_cancelled(v_cafe_id) IS NOT TRUE THEN
    RETURN jsonb_build_object('approved', false, 'reason', 'brand_unavailable', 'requestId', v_lead);
  END IF;
  PERFORM 1 FROM public.platform_plans WHERE id IN (SELECT plan_id FROM public.subscription_payment_requests WHERE checkout_group = p_group) ORDER BY id FOR SHARE;
  IF EXISTS (SELECT 1 FROM public.subscription_payment_requests r WHERE r.checkout_group = p_group
    AND NOT EXISTS (SELECT 1 FROM public.platform_plans p WHERE p.id = r.plan_id AND p.active)) THEN
    RETURN jsonb_build_object('approved', false, 'reason', 'plan_unavailable', 'requestId', v_lead);
  END IF;

  -- A renewal charge pays exactly the tries the worker opened for this group: every plan has its open try, and the
  -- payment's id is the group's first try. Anything else is refunded by the caller
  IF v_kind = 'renewal' THEN
    IF EXISTS (SELECT 1 FROM public.subscription_payment_requests r WHERE r.checkout_group = p_group
         AND NOT EXISTS (SELECT 1 FROM subscription_card_private.renewal_attempts a
           WHERE a.request_id = r.id AND a.checkout_group = p_group AND a.status = 'charging'))
       OR (SELECT a.id FROM subscription_card_private.renewal_attempts a WHERE a.checkout_group = p_group
           ORDER BY a.created_at, a.id LIMIT 1) IS DISTINCT FROM v_payment_id::uuid THEN
      RAISE EXCEPTION 'Renewal attempt is not open';
    END IF;
    PERFORM 1 FROM subscription_card_private.renewal_attempts WHERE checkout_group = p_group ORDER BY created_at, id FOR UPDATE;
  END IF;

  -- Every start before any approval (see above)
  FOR v_request IN SELECT * FROM public.subscription_payment_requests WHERE checkout_group = p_group ORDER BY created_at, id LOOP
    SELECT greatest(now(), coalesce(max(expires_at), now())) INTO v_start
      FROM public.subscriptions WHERE cafe_id = v_cafe_id AND plan_id = v_request.plan_id
        AND status IN ('active', 'trialing') AND expires_at > now();
    -- A renewal continues from the end of the period it renews, never a period further (as on the single path)
    IF v_kind = 'renewal' AND v_start > now() THEN
      SELECT * INTO v_attempt FROM subscription_card_private.renewal_attempts WHERE request_id = v_request.id AND checkout_group = p_group;
      v_start := least(v_start, greatest(v_attempt.renews_from, now() - interval '5 days'));
    END IF;
    v_ids := v_ids || v_request.id;
    v_starts := v_starts || v_start;
  END LOOP;

  v_label := trim(both ' ' from concat(
    CASE lower(v_brand) WHEN 'mada' THEN 'مدى' WHEN 'visa' THEN 'Visa' WHEN 'master' THEN 'Mastercard'
      WHEN 'mastercard' THEN 'Mastercard' WHEN 'amex' THEN 'American Express' ELSE 'بطاقة بنكية' END,
    CASE WHEN v_last <> '' THEN ' ' || v_last ELSE '' END));

  -- All or nothing. A price snapshot that no longer holds (an upgrade source changed, a plan withdrawn meanwhile) or
  -- an end date the brand's plans cannot share rolls back every approval of the group, and the caller refunds the
  -- whole payment. Any other error (a busy row, a lost connection) is raised: the payment stays paid and is settled
  -- by the next caller
  BEGIN
    FOR i IN 1 .. cardinality(v_ids) LOOP
      v_subscriptions := v_subscriptions || subscription_card_private.approve_checkout_member(v_ids[i], p_group, v_starts[i], v_label, v_payment_id);
    END LOOP;
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM IN ('Upgrade source changed', 'Upgrade plan changed', 'Invalid upgrade credit', 'Plan unavailable',
                   'Request is not ready for approval', 'brand_subscription_invalid_deadline') THEN
      RETURN jsonb_build_object('approved', false, 'reason', 'checkout_changed', 'requestId', v_lead, 'detail', left(SQLERRM, 80));
    END IF;
    RAISE;
  END;

  INSERT INTO subscription_card_private.payments (provider_payment_id, request_id, checkout_group, cafe_id, kind, status, amount_halalas, currency, brand, last_four)
  VALUES (v_payment_id, v_lead, p_group, v_cafe_id, v_kind, 'paid', v_sum_halalas, 'SAR', v_brand, v_last);

  IF v_kind = 'renewal' THEN
    UPDATE subscription_card_private.renewal_attempts SET status = 'paid', message = NULL, updated_at = now() WHERE checkout_group = p_group;
    UPDATE subscription_card_private.cards SET failure_count = 0, last_failure_at = NULL, last_failure_message = NULL, updated_at = now()
      WHERE cafe_id = v_cafe_id;
  END IF;

  IF v_token IS NOT NULL THEN
    -- The payer left «جدد اشتراكي تلقائيًا» ticked: this card replaces any earlier one and renews each plan from now on
    SELECT requested_by INTO v_requested_by FROM public.subscription_payment_requests WHERE id = v_lead;
    SELECT token INTO v_old_token FROM subscription_card_private.cards WHERE cafe_id = v_cafe_id FOR UPDATE;
    INSERT INTO subscription_card_private.cards (cafe_id, token, brand, last_four, exp_month, exp_year, auto_renew, saved_by)
    VALUES (v_cafe_id, v_token, v_brand, v_last,
      substring(p_payment->>'expMonth' from '^(?:[1-9]|1[0-2])$')::smallint,
      substring(p_payment->>'expYear' from '^20[0-9]{2}$')::smallint, true, v_requested_by)
    ON CONFLICT (cafe_id) DO UPDATE SET token = EXCLUDED.token, brand = EXCLUDED.brand, last_four = EXCLUDED.last_four,
      exp_month = EXCLUDED.exp_month, exp_year = EXCLUDED.exp_year, auto_renew = true, saved_by = EXCLUDED.saved_by,
      failure_count = 0, last_failure_at = NULL, last_failure_message = NULL, stopped_at = NULL, updated_at = now();
    IF v_old_token = v_token THEN v_old_token := NULL; END IF;
  END IF;

  PERFORM public.write_audit_log(v_cafe_id, 'card_paid_subscription_checkout', 'subscription_payment_requests', v_lead,
    jsonb_build_object('checkout_group', p_group, 'request_ids', to_jsonb(v_ids), 'subscription_ids', to_jsonb(v_subscriptions),
      'amount_halalas', v_sum_halalas, 'provider', 'moyasar', 'provider_payment_id', v_payment_id, 'kind', v_kind));

  RETURN jsonb_build_object('approved', true, 'requestId', v_lead, 'subscriptionId', v_subscriptions[1],
    'subscriptionIds', to_jsonb(v_subscriptions), 'replacedToken', v_old_token);
END;
$function$;

-- Plans of one brand due together are claimed together: one request per plan under one checkout group, and one charge
-- of the saved card for their total. A brand with one due plan keeps the single request it had
CREATE OR REPLACE FUNCTION public.claim_card_subscription_renewals(p_limit integer DEFAULT 5)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_limit integer := greatest(1, least(coalesce(p_limit, 5), 20));
  v_out jsonb := '[]'::jsonb;
  v_cafe uuid;
  v_ids uuid[];
  v_attempt subscription_card_private.renewal_attempts%ROWTYPE;
  v_group uuid;
  v_request uuid;
  v_lead_attempt uuid;
  v_lead_request uuid;
  v_sum bigint;
  v_row record;
  v_count integer := 0;
BEGIN
  INSERT INTO subscription_card_private.renewal_attempts (subscription_id, cafe_id, renews_from, amount_sar)
  SELECT x.subscription_id, x.cafe_id, x.expires_at, x.amount_sar
  FROM subscription_card_private.renewable(NULL) x
  JOIN subscription_card_private.cards c ON c.cafe_id = x.cafe_id AND c.auto_renew
  JOIN public.cafes cafe ON cafe.id = x.cafe_id AND cafe.deleted_at IS NULL
  WHERE x.expires_at <= now() + interval '2 hours' AND x.expires_at > now() - interval '3 days'
    AND public.brand_account_not_cancelled(x.cafe_id)
    AND NOT EXISTS (SELECT 1 FROM subscription_card_private.renewal_attempts a
      WHERE a.subscription_id = x.subscription_id AND a.created_at > now() - interval '10 days')
  ON CONFLICT (subscription_id, renews_from, try_number) DO NOTHING;

  FOR v_cafe IN
    SELECT a.cafe_id FROM subscription_card_private.renewal_attempts a
    WHERE a.status = 'queued' AND a.available_at <= now()
    GROUP BY a.cafe_id ORDER BY min(a.available_at), a.cafe_id LIMIT v_limit * 4
  LOOP
    EXIT WHEN v_count >= v_limit;
    PERFORM 1 FROM public.cafes WHERE id = v_cafe AND deleted_at IS NULL FOR UPDATE SKIP LOCKED;
    IF NOT FOUND THEN CONTINUE; END IF;
    SELECT array_agg(id ORDER BY created_at, id) INTO v_ids FROM (
      SELECT id, created_at FROM subscription_card_private.renewal_attempts
      WHERE cafe_id = v_cafe AND status = 'queued' AND available_at <= now() ORDER BY created_at, id FOR UPDATE) q;
    IF v_ids IS NULL THEN CONTINUE; END IF;
    -- Each plan must still be this card's to renew: the owner may have stopped, removed the card or paid another way
    IF NOT EXISTS (SELECT 1 FROM subscription_card_private.cards c WHERE c.cafe_id = v_cafe AND c.auto_renew)
       OR public.brand_account_not_cancelled(v_cafe) IS NOT TRUE THEN
      UPDATE subscription_card_private.renewal_attempts SET status = 'failed', message = 'no longer renewable by card', updated_at = now() WHERE id = ANY(v_ids);
      CONTINUE;
    END IF;
    UPDATE subscription_card_private.renewal_attempts SET status = 'failed', message = 'no longer renewable by card', updated_at = now()
      WHERE id = ANY(v_ids) AND subscription_id NOT IN (SELECT x.subscription_id FROM subscription_card_private.renewable(v_cafe) x);
    SELECT array_agg(id ORDER BY created_at, id) INTO v_ids FROM subscription_card_private.renewal_attempts WHERE id = ANY(v_ids) AND status = 'queued';
    IF v_ids IS NULL THEN CONTINUE; END IF;
    -- A brand holds one open checkout: the owner's own request goes first
    IF EXISTS (SELECT 1 FROM public.subscription_payment_requests o WHERE o.cafe_id = v_cafe AND o.status IN ('awaiting_receipt', 'pending_review')) THEN
      CONTINUE;
    END IF;
    v_group := CASE WHEN cardinality(v_ids) > 1 THEN gen_random_uuid() END;
    v_lead_attempt := NULL; v_lead_request := NULL; v_sum := 0;
    FOR v_attempt IN SELECT * FROM subscription_card_private.renewal_attempts WHERE id = ANY(v_ids) ORDER BY created_at, id LOOP
      INSERT INTO public.subscription_payment_requests (cafe_id, plan_id, requested_by, plan_name, base_amount_sar,
        discount_amount_sar, tax_amount_sar, amount_sar, duration_unit, duration_count, payment_method, branch_id, status, receipt_channel,
        annual_discount_amount_sar, coupon_discount_amount_sar, upgrade_credit_amount_sar, upgrade_credit_snapshot,
        upgrade_extra_credit_amount_sar, upgrade_extension_seconds, checkout_group)
      SELECT x.cafe_id, x.plan_id, x.requested_by, x.plan_name, x.base_amount_sar,
        x.annual_discount_amount_sar, round(x.amount_sar - x.amount_sar / 1.15, 2), x.amount_sar, 'month', x.duration_count, 'card_moyasar', NULL, 'awaiting_receipt', 'upload',
        x.annual_discount_amount_sar, 0, 0, '[]'::jsonb, 0, 0, v_group
      FROM subscription_card_private.renewable(v_cafe) x WHERE x.subscription_id = v_attempt.subscription_id
      RETURNING id INTO v_request;
      UPDATE subscription_card_private.renewal_attempts SET status = 'charging', request_id = v_request, checkout_group = v_group, updated_at = now()
        WHERE id = v_attempt.id;
      v_lead_attempt := coalesce(v_lead_attempt, v_attempt.id);
      v_lead_request := coalesce(v_lead_request, v_request);
      v_sum := v_sum + (SELECT round(r.amount_sar * 100)::bigint FROM public.subscription_payment_requests r WHERE r.id = v_request);
    END LOOP;
    v_out := v_out || jsonb_build_object('attemptId', v_lead_attempt, 'requestId', v_lead_request, 'checkoutGroup', v_group, 'cafeId', v_cafe,
      'amountHalalas', v_sum, 'resumed', false, 'token', (SELECT c.token FROM subscription_card_private.cards c WHERE c.cafe_id = v_cafe));
    v_count := v_count + 1;
  END LOOP;

  -- A charge cut off midway is read back by its id (a group's first try), never charged again blindly
  FOR v_row IN
    SELECT a.id, a.cafe_id, a.request_id, a.checkout_group
    FROM subscription_card_private.renewal_attempts a
    WHERE a.status = 'charging' AND a.updated_at < now() - interval '3 minutes'
      AND (a.checkout_group IS NULL OR a.id = (SELECT b.id FROM subscription_card_private.renewal_attempts b
        WHERE b.checkout_group = a.checkout_group ORDER BY b.created_at, b.id LIMIT 1))
    ORDER BY a.updated_at LIMIT v_limit FOR UPDATE SKIP LOCKED
  LOOP
    UPDATE subscription_card_private.renewal_attempts SET updated_at = now()
      WHERE id = v_row.id OR (v_row.checkout_group IS NOT NULL AND checkout_group = v_row.checkout_group AND status = 'charging');
    v_out := v_out || jsonb_build_object('attemptId', v_row.id, 'requestId', v_row.request_id, 'checkoutGroup', v_row.checkout_group, 'cafeId', v_row.cafe_id,
      'amountHalalas', CASE WHEN v_row.checkout_group IS NULL
        THEN (SELECT round(r.amount_sar * 100)::bigint FROM public.subscription_payment_requests r WHERE r.id = v_row.request_id)
        ELSE (SELECT sum(round(r.amount_sar * 100)::bigint) FROM public.subscription_payment_requests r WHERE r.checkout_group = v_row.checkout_group) END,
      'resumed', true,
      'token', (SELECT c.token FROM subscription_card_private.cards c WHERE c.cafe_id = v_row.cafe_id AND c.auto_renew));
  END LOOP;
  RETURN v_out;
END;
$function$;

-- A failed charge fails every plan of its group together, counts once on the card, and each plan is tried again
-- together 20 hours later
CREATE OR REPLACE FUNCTION public.fail_card_subscription_renewal(p_attempt_id uuid, p_message text, p_retry boolean DEFAULT true)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE v_attempt subscription_card_private.renewal_attempts%ROWTYPE; v_member subscription_card_private.renewal_attempts%ROWTYPE;
BEGIN
  PERFORM 1 FROM public.cafes WHERE id = (SELECT cafe_id FROM subscription_card_private.renewal_attempts WHERE id = p_attempt_id) FOR UPDATE;
  SELECT * INTO v_attempt FROM subscription_card_private.renewal_attempts WHERE id = p_attempt_id FOR UPDATE;
  IF NOT FOUND OR v_attempt.status <> 'charging' THEN RETURN; END IF;
  FOR v_member IN
    SELECT * FROM subscription_card_private.renewal_attempts
    WHERE status = 'charging' AND (id = p_attempt_id OR (v_attempt.checkout_group IS NOT NULL AND checkout_group = v_attempt.checkout_group))
    ORDER BY created_at, id FOR UPDATE
  LOOP
    UPDATE subscription_card_private.renewal_attempts SET status = 'failed', message = left(coalesce(p_message, ''), 300), updated_at = now() WHERE id = v_member.id;
    UPDATE public.subscription_payment_requests SET status = 'cancelled',
      admin_response = 'تعذر خصم التجديد التلقائي من البطاقة المحفوظة', updated_at = now()
    WHERE id = v_member.request_id AND status = 'awaiting_receipt' AND payment_method = 'card_moyasar';
    IF coalesce(p_retry, true) AND v_member.try_number < 3 THEN
      INSERT INTO subscription_card_private.renewal_attempts (subscription_id, cafe_id, renews_from, amount_sar, try_number, available_at)
      VALUES (v_member.subscription_id, v_member.cafe_id, v_member.renews_from, v_member.amount_sar, v_member.try_number + 1, now() + interval '20 hours')
      ON CONFLICT (subscription_id, renews_from, try_number) DO NOTHING;
    END IF;
  END LOOP;
  UPDATE subscription_card_private.cards SET failure_count = failure_count + 1, last_failure_at = now(),
    last_failure_message = left(coalesce(p_message, ''), 300), updated_at = now()
  WHERE cafe_id = v_attempt.cafe_id;
END;
$function$;

-- «جدد» on WhatsApp: every plan of the brand that is due is tried again now, together in one charge
CREATE OR REPLACE FUNCTION public.agent_request_card_renewal(p_cafe_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_open subscription_card_private.renewal_attempts%ROWTYPE;
  v_failed subscription_card_private.renewal_attempts%ROWTYPE;
  v_member subscription_card_private.renewal_attempts%ROWTYPE;
  v_due record;
  v_id uuid;
  v_first uuid;
BEGIN
  IF p_cafe_id IS NULL THEN RETURN jsonb_build_object('result', 'nothing_due'); END IF;
  PERFORM 1 FROM public.cafes WHERE id = p_cafe_id AND deleted_at IS NULL FOR UPDATE;
  IF NOT FOUND OR public.brand_account_not_cancelled(p_cafe_id) IS NOT TRUE THEN RETURN jsonb_build_object('result', 'nothing_due'); END IF;
  IF NOT EXISTS (SELECT 1 FROM subscription_card_private.cards WHERE cafe_id = p_cafe_id AND token IS NOT NULL) THEN
    RETURN jsonb_build_object('result', 'no_card');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM subscription_card_private.cards WHERE cafe_id = p_cafe_id AND auto_renew) THEN
    RETURN jsonb_build_object('result', 'auto_renew_off');
  END IF;

  SELECT * INTO v_open FROM subscription_card_private.renewal_attempts
    WHERE cafe_id = p_cafe_id AND status IN ('queued', 'charging') ORDER BY created_at, id LIMIT 1 FOR UPDATE;
  IF FOUND THEN
    UPDATE subscription_card_private.renewal_attempts SET available_at = now(), updated_at = now() WHERE cafe_id = p_cafe_id AND status = 'queued';
    RETURN jsonb_build_object('result', 'queued', 'attemptId', v_open.id);
  END IF;

  SELECT * INTO v_failed FROM subscription_card_private.renewal_attempts
    WHERE cafe_id = p_cafe_id AND status = 'failed' AND updated_at > now() - interval '4 days' ORDER BY updated_at DESC, created_at, id LIMIT 1;
  IF FOUND THEN
    IF v_failed.try_number >= 3 THEN RETURN jsonb_build_object('result', 'exhausted'); END IF;
    FOR v_member IN
      SELECT * FROM subscription_card_private.renewal_attempts
      WHERE status = 'failed' AND (id = v_failed.id OR (v_failed.checkout_group IS NOT NULL AND checkout_group = v_failed.checkout_group))
      ORDER BY created_at, id
    LOOP
      CONTINUE WHEN NOT EXISTS (SELECT 1 FROM subscription_card_private.renewable(p_cafe_id) x WHERE x.subscription_id = v_member.subscription_id);
      v_id := NULL;
      INSERT INTO subscription_card_private.renewal_attempts (subscription_id, cafe_id, renews_from, amount_sar, try_number, available_at)
      VALUES (v_member.subscription_id, p_cafe_id, v_member.renews_from, v_member.amount_sar, v_member.try_number + 1, now())
      ON CONFLICT (subscription_id, renews_from, try_number) DO NOTHING
      RETURNING id INTO v_id;
      v_first := coalesce(v_first, v_id);
    END LOOP;
    IF v_first IS NULL THEN RETURN jsonb_build_object('result', 'exhausted'); END IF;
    RETURN jsonb_build_object('result', 'queued', 'attemptId', v_first);
  END IF;

  -- No try yet: every renewable plan ending within three days, or ended in the last three, is charged now together
  FOR v_due IN
    SELECT x.* FROM subscription_card_private.renewable(p_cafe_id) x
    WHERE x.expires_at <= now() + interval '3 days' AND x.expires_at > now() - interval '3 days'
      AND NOT EXISTS (SELECT 1 FROM subscription_card_private.renewal_attempts a WHERE a.subscription_id = x.subscription_id AND a.created_at > now() - interval '10 days')
    ORDER BY x.expires_at, x.subscription_id
  LOOP
    v_id := NULL;
    INSERT INTO subscription_card_private.renewal_attempts (subscription_id, cafe_id, renews_from, amount_sar, try_number, available_at)
    VALUES (v_due.subscription_id, p_cafe_id, v_due.expires_at, v_due.amount_sar, 1, now())
    ON CONFLICT (subscription_id, renews_from, try_number) DO NOTHING
    RETURNING id INTO v_id;
    v_first := coalesce(v_first, v_id);
  END LOOP;
  IF v_first IS NULL THEN RETURN jsonb_build_object('result', 'nothing_due'); END IF;
  RETURN jsonb_build_object('result', 'queued', 'attemptId', v_first);
END;
$function$;

NOTIFY pgrst, 'reload schema';
COMMIT;
