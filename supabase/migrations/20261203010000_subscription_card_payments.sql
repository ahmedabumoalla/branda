-- Card payment for Branda subscriptions through Moyasar, with a saved card for automatic renewal (2026-12-03)
--
-- A card payment rides on the subscription request the owner already creates for a bank transfer: the same quote,
-- coupon, upgrade credit, commission and platform finance entry. The only new thing is who approves it. A bank
-- transfer is approved by an administrator who saw a receipt; a card payment is approved by the server after it has
-- read the paid payment from the gateway with the secret key. Nothing here is reachable from a browser session:
-- every function is for the service role only, and the card token never leaves the private schema.
BEGIN;

-- The card approval below repeats the bank approval's rules line for line. If the bank approval has changed since
-- it was copied, stop here: bring the copy up to date first, then change this fingerprint.
DO $guard$
BEGIN
  IF md5(pg_get_functiondef('public.admin_approve_subscription_request(uuid)'::regprocedure)) <> 'bc3f974530c45ef173caefd192e50b98' THEN
    RAISE EXCEPTION 'The bank approval changed: update the card approval copy first';
  END IF;
END $guard$;

ALTER TABLE public.subscription_payment_requests DROP CONSTRAINT subscription_payment_requests_payment_method_check;
ALTER TABLE public.subscription_payment_requests ADD CONSTRAINT subscription_payment_requests_payment_method_check
  CHECK (payment_method = ANY (ARRAY['paymob'::text, 'paypal'::text, 'card_paypal'::text, 'bank_transfer'::text, 'cash'::text, 'card_moyasar'::text]));

CREATE SCHEMA subscription_card_private;
REVOKE ALL ON SCHEMA subscription_card_private FROM PUBLIC, anon, authenticated, service_role;

-- One saved card for a brand. The token is only usable with Branda's own secret key at the gateway.
CREATE TABLE subscription_card_private.cards (
  cafe_id uuid PRIMARY KEY REFERENCES public.cafes(id) ON DELETE CASCADE,
  token text NOT NULL CHECK (token ~ '^token_[A-Za-z0-9]{8,80}$'),
  brand text NOT NULL DEFAULT '' CHECK (length(brand) <= 20),
  last_four text NOT NULL DEFAULT '' CHECK (last_four ~ '^[0-9]{0,4}$'),
  exp_month smallint CHECK (exp_month BETWEEN 1 AND 12),
  exp_year smallint CHECK (exp_year BETWEEN 2000 AND 2100),
  auto_renew boolean NOT NULL DEFAULT true,
  saved_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  failure_count integer NOT NULL DEFAULT 0 CHECK (failure_count >= 0),
  last_failure_at timestamptz,
  last_failure_message text CHECK (length(last_failure_message) <= 300),
  stopped_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Every gateway payment the server has acted on, once. The unique id is what stops one payment from settling twice.
CREATE TABLE subscription_card_private.payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider_payment_id text NOT NULL UNIQUE CHECK (provider_payment_id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'),
  request_id uuid REFERENCES public.subscription_payment_requests(id) ON DELETE SET NULL,
  cafe_id uuid REFERENCES public.cafes(id) ON DELETE SET NULL,
  kind text NOT NULL CHECK (kind IN ('checkout', 'renewal')),
  status text NOT NULL CHECK (status IN ('paid', 'refunded', 'refund_needed')),
  amount_halalas bigint NOT NULL CHECK (amount_halalas > 0),
  currency text NOT NULL CHECK (length(currency) = 3),
  brand text NOT NULL DEFAULT '' CHECK (length(brand) <= 20),
  last_four text NOT NULL DEFAULT '' CHECK (last_four ~ '^[0-9]{0,4}$'),
  note text CHECK (length(note) <= 300),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX subscription_card_payments_request ON subscription_card_private.payments (request_id);

-- One row per try of an automatic renewal. Its id is sent to the gateway as the payment's own id, so a try that
-- was cut off between the charge and its record is read back from the gateway, never charged a second time.
CREATE TABLE subscription_card_private.renewal_attempts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  subscription_id uuid NOT NULL REFERENCES public.subscriptions(id) ON DELETE CASCADE,
  cafe_id uuid NOT NULL REFERENCES public.cafes(id) ON DELETE CASCADE,
  request_id uuid REFERENCES public.subscription_payment_requests(id) ON DELETE CASCADE,
  renews_from timestamptz NOT NULL,
  amount_sar numeric(10,2) NOT NULL CHECK (amount_sar > 0),
  try_number integer NOT NULL DEFAULT 1 CHECK (try_number BETWEEN 1 AND 3),
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'charging', 'paid', 'failed')),
  available_at timestamptz NOT NULL DEFAULT now(),
  message text CHECK (length(message) <= 300),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((status = 'queued') = (request_id IS NULL) OR status = 'failed'),
  -- two workers running at once cannot queue the same try twice
  UNIQUE (subscription_id, renews_from, try_number)
);
CREATE INDEX subscription_card_renewal_attempts_subscription ON subscription_card_private.renewal_attempts (subscription_id, created_at DESC);
CREATE INDEX subscription_card_renewal_attempts_open ON subscription_card_private.renewal_attempts (status, available_at) WHERE status IN ('queued', 'charging');

ALTER TABLE subscription_card_private.cards ENABLE ROW LEVEL SECURITY;
ALTER TABLE subscription_card_private.payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE subscription_card_private.renewal_attempts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ALL TABLES IN SCHEMA subscription_card_private FROM PUBLIC, anon, authenticated, service_role;

-- What a brand's card renews: for each plan, the newest standing subscription, when that one was paid by card.
-- A brand's standing subscriptions share one end date, so the newest row per plan is the only one that counts;
-- a later bank payment or an administrator's change for the same plan takes the plan out of automatic renewal.
-- The amount is the plan's regular price for the period as the customer saw it when paying: the base price after
-- the period discount, without a one-time coupon or upgrade credit.
CREATE FUNCTION subscription_card_private.renewable(p_cafe_id uuid DEFAULT NULL)
RETURNS TABLE (subscription_id uuid, cafe_id uuid, plan_id text, plan_name text, expires_at timestamptz,
  duration_count integer, amount_sar numeric, base_amount_sar numeric, annual_discount_amount_sar numeric, requested_by uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO '' AS $function$
  SELECT newest.id, newest.cafe_id, newest.plan_id, coalesce(newest.plan_name_snapshot, newest.current_name), newest.expires_at,
    newest.duration_count, r.base_amount_sar - r.annual_discount_amount_sar, r.base_amount_sar, r.annual_discount_amount_sar, r.requested_by
  FROM (
    SELECT DISTINCT ON (s.cafe_id, s.plan_id) s.*, p.name AS current_name
    FROM public.subscriptions s JOIN public.platform_plans p ON p.id = s.plan_id AND p.active
    WHERE s.status IN ('active', 'trialing') AND (p_cafe_id IS NULL OR s.cafe_id = p_cafe_id)
    ORDER BY s.cafe_id, s.plan_id, s.created_at DESC, s.started_at DESC, s.id DESC
  ) newest
  JOIN public.subscription_payment_requests r ON r.id = newest.payment_request_id
  WHERE newest.status = 'active' AND newest.activation_source = 'card_moyasar' AND newest.duration_unit = 'month'
    AND newest.duration_count IN (1, 3) AND newest.expires_at IS NOT NULL AND newest.upgraded_by_request_id IS NULL
    AND r.base_amount_sar - r.annual_discount_amount_sar > 0;
$function$;

-- Approve a request that a verified card payment has paid. The caller has already read the payment from the
-- gateway with the secret key and passes what it read; the amount is compared again here, against the request's
-- own snapshot. Returns {approved:false, reason} when nothing was changed and the payment must go back to the
-- payer, and raises (rolling everything back) when the request's price snapshot no longer holds.
CREATE FUNCTION public.approve_card_paid_subscription_request(p_request_id uuid, p_payment jsonb)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $function$
DECLARE
  v_request public.subscription_payment_requests%ROWTYPE;
  v_subscription_id uuid;
  v_credit jsonb; v_source public.subscriptions%ROWTYPE;
  v_credit_sum numeric(10,2):=0;
  v_started_at timestamptz := now();
  v_referral public.brand_referrals%ROWTYPE;
  v_months_elapsed int;
  v_rate numeric(5,2);
  v_commission_type text;
  v_commission_base numeric(10,2);
  v_payment_id text := p_payment->>'paymentId';
  v_kind text := coalesce(p_payment->>'kind', 'checkout');
  v_token text := nullif(p_payment->>'token', '');
  v_brand text := left(coalesce(p_payment->>'brand', ''), 20);
  v_last text := coalesce(substring(p_payment->>'lastFour' from '^[0-9]{4}$'), '');
  v_known subscription_card_private.payments%ROWTYPE;
  v_attempt subscription_card_private.renewal_attempts%ROWTYPE;
  v_old_token text;
  v_label text;
BEGIN
  IF p_payment IS NULL OR jsonb_typeof(p_payment) <> 'object' OR octet_length(p_payment::text) > 4000
     OR coalesce(p_payment->>'provider', '') <> 'moyasar'
     OR coalesce(v_payment_id, '') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     OR v_kind NOT IN ('checkout', 'renewal')
     OR coalesce(p_payment->>'amountHalalas', '') !~ '^[0-9]{1,12}$'
     OR (v_token IS NOT NULL AND v_token !~ '^token_[A-Za-z0-9]{8,80}$')
     OR (v_kind = 'renewal' AND coalesce(p_payment->>'attemptId', '') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$') THEN
    RAISE EXCEPTION 'Invalid card payment';
  END IF;

  -- Same lock order as checkout, bank approval and assignment: brand, request, subscription
  PERFORM 1 FROM public.cafes WHERE id=(SELECT cafe_id FROM public.subscription_payment_requests WHERE id=p_request_id)
    AND deleted_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('approved', false, 'reason', 'brand_unavailable'); END IF;
  SELECT * INTO v_request
  FROM public.subscription_payment_requests
  WHERE id = p_request_id
  FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('approved', false, 'reason', 'request_missing'); END IF;

  -- One gateway payment settles one request, once. The return page, the gateway's notice and a refresh may all
  -- arrive for the same payment: every call after the first is answered from the record
  SELECT * INTO v_known FROM subscription_card_private.payments WHERE provider_payment_id = v_payment_id;
  IF FOUND THEN
    IF v_known.status = 'paid' AND v_known.request_id = p_request_id THEN
      RETURN jsonb_build_object('approved', true, 'already', true, 'subscriptionId', v_request.approved_subscription_id);
    END IF;
    RETURN jsonb_build_object('approved', false, 'already', true,
      'reason', CASE WHEN v_known.status = 'paid' THEN 'payment_used' ELSE 'payment_refunded' END);
  END IF;

  IF v_request.status NOT IN ('awaiting_receipt', 'pending_review') THEN
    RETURN jsonb_build_object('approved', false, 'reason', 'request_closed');
  END IF;
  IF v_request.amount_sar <= 0 THEN
    RETURN jsonb_build_object('approved', false, 'reason', 'nothing_due');
  END IF;
  IF upper(coalesce(p_payment->>'currency', '')) <> 'SAR'
     OR (p_payment->>'amountHalalas')::bigint <> round(v_request.amount_sar * 100)::bigint THEN
    RETURN jsonb_build_object('approved', false, 'reason', 'amount_mismatch');
  END IF;
  IF public.brand_account_not_cancelled(v_request.cafe_id) IS NOT TRUE THEN
    RETURN jsonb_build_object('approved', false, 'reason', 'brand_unavailable');
  END IF;

  PERFORM 1 FROM public.platform_plans WHERE id = v_request.plan_id FOR SHARE;
  IF NOT EXISTS (SELECT 1 FROM public.platform_plans WHERE id = v_request.plan_id AND active = true) THEN
    RETURN jsonb_build_object('approved', false, 'reason', 'plan_unavailable');
  END IF;

  -- Honor the server-created price snapshot, exactly as the bank approval does
  FOR v_credit IN SELECT value FROM jsonb_array_elements(v_request.upgrade_credit_snapshot) LOOP
    SELECT * INTO v_source FROM public.subscriptions WHERE id=(v_credit->>'subscriptionId')::uuid FOR UPDATE;
    IF NOT FOUND OR v_source.cafe_id<>v_request.cafe_id OR v_source.upgraded_by_request_id IS NOT NULL
      OR v_source.status NOT IN ('active','expired')
      OR v_source.amount_sar IS DISTINCT FROM (v_credit->>'paidAmount')::numeric
      OR v_source.started_at IS DISTINCT FROM (v_credit->>'startedAt')::timestamptz
      OR v_source.expires_at IS DISTINCT FROM (v_credit->>'expiresAt')::timestamptz
      OR v_source.duration_unit IS DISTINCT FROM v_credit->>'durationUnit'
      OR v_source.duration_count IS DISTINCT FROM (v_credit->>'durationCount')::integer
      THEN RAISE EXCEPTION 'Upgrade source changed'; END IF;
    IF NOT EXISTS(SELECT 1 FROM public.platform_plans target JOIN public.platform_plans source ON source.id=v_source.plan_id
      WHERE target.id=v_request.plan_id AND target.is_upgrade_bundle
        AND ((target.features ? 'all' AND NOT (source.features ? 'finance')) OR source.features <@ target.features))
      THEN RAISE EXCEPTION 'Upgrade plan changed'; END IF;
    v_credit_sum:=v_credit_sum+(v_credit->>'creditAmount')::numeric;
    UPDATE public.subscriptions SET status='cancelled',cancelled_at=now(),updated_at=now(),upgraded_by_request_id=v_request.id
      WHERE id=v_source.id;
  END LOOP;
  IF v_credit_sum IS DISTINCT FROM v_request.upgrade_credit_amount_sar+v_request.upgrade_extra_credit_amount_sar THEN RAISE EXCEPTION 'Invalid upgrade credit'; END IF;

  IF v_kind = 'renewal' THEN
    SELECT * INTO v_attempt FROM subscription_card_private.renewal_attempts
      WHERE id = (p_payment->>'attemptId')::uuid AND request_id = p_request_id FOR UPDATE;
    IF NOT FOUND OR v_attempt.status <> 'charging' THEN RAISE EXCEPTION 'Renewal attempt is not open'; END IF;
  END IF;
  -- Renewal preserves all already paid time, including queued renewal periods
  SELECT greatest(now(),coalesce(max(expires_at),now())) INTO v_started_at
    FROM public.subscriptions WHERE cafe_id=v_request.cafe_id AND plan_id=v_request.plan_id
      AND status IN ('active','trialing') AND expires_at>now();
  -- An automatic renewal continues from the end of the period it renews. A brand's plans share one end date, so
  -- when its first plan has just been renewed the others already show the new date: they must still start at the
  -- old one, or two plans renewed together would buy two periods.
  IF v_kind = 'renewal' AND v_started_at > now() THEN
    v_started_at := least(v_started_at, greatest(v_attempt.renews_from, now() - interval '5 days'));
  END IF;

  v_label := trim(both ' ' from concat(
    CASE lower(v_brand) WHEN 'mada' THEN 'مدى' WHEN 'visa' THEN 'Visa' WHEN 'master' THEN 'Mastercard'
      WHEN 'mastercard' THEN 'Mastercard' WHEN 'amex' THEN 'American Express' ELSE 'بطاقة بنكية' END,
    CASE WHEN v_last <> '' THEN ' ' || v_last ELSE '' END));

  INSERT INTO public.subscriptions (
    cafe_id,
    plan_id,
    status,
    amount_sar,
    started_at,
    expires_at,
    plan_name_snapshot,
    duration_unit,
    duration_count,
    activation_source,
    paid_at,
    payment_request_id,
    payment_provider,
    payment_method_label
  )
  VALUES (
    v_request.cafe_id,
    v_request.plan_id,
    'active',
    v_request.amount_sar,
    v_started_at,
    public.calculate_subscription_expiry(
      v_started_at,
      v_request.duration_unit,
      v_request.duration_count
    ) + v_request.upgrade_extension_seconds * interval '1 second',
    v_request.plan_name,
    v_request.duration_unit,
    v_request.duration_count,
    'card_moyasar',
    now(),
    v_request.id,
    'moyasar',
    v_label
  )
  RETURNING id INTO v_subscription_id;

  UPDATE public.subscription_payment_requests
  SET status = 'approved',
      payment_method = 'card_moyasar',
      reviewed_by = NULL,
      reviewed_at = now(),
      approved_subscription_id = v_subscription_id,
      updated_at = now()
  WHERE id = p_request_id;

  SELECT * INTO v_referral
  FROM public.brand_referrals
  WHERE cafe_id = v_request.cafe_id
  FOR UPDATE;

  IF FOUND AND v_request.amount_sar>0 THEN
    IF v_referral.first_paid_subscription_at IS NULL THEN
      UPDATE public.brand_referrals
      SET first_paid_subscription_at = now(),
          commission_end_at = now() + interval '12 months'
      WHERE id = v_referral.id;

      v_months_elapsed := 0;
      v_commission_type := 'initial';
    ELSE
      v_months_elapsed :=
        EXTRACT(YEAR FROM age(now(), v_referral.first_paid_subscription_at))::int * 12
        + EXTRACT(MONTH FROM age(now(), v_referral.first_paid_subscription_at))::int;
      v_commission_type := 'renewal';
    END IF;

    v_rate := CASE
      WHEN v_months_elapsed < 6 THEN 40
      WHEN v_months_elapsed < 12 THEN 20
      ELSE 0
    END;

    v_commission_base := GREATEST(
      round(v_request.amount_sar - COALESCE(v_request.tax_amount_sar, 0), 2),
      0
    );

    IF v_rate > 0 THEN
      INSERT INTO public.representative_commissions (
        representative_id,
        referral_id,
        subscription_id,
        payment_request_id,
        commission_type,
        base_amount_sar,
        rate_percent,
        amount_sar
      )
      VALUES (
        v_referral.representative_id,
        v_referral.id,
        v_subscription_id,
        p_request_id,
        v_commission_type,
        v_commission_base,
        v_rate,
        round(v_commission_base * v_rate / 100, 2)
      )
      ON CONFLICT (subscription_id) WHERE subscription_id IS NOT NULL DO UPDATE SET
        payment_request_id=EXCLUDED.payment_request_id,
        base_amount_sar=EXCLUDED.base_amount_sar,rate_percent=EXCLUDED.rate_percent,amount_sar=EXCLUDED.amount_sar;
    END IF;
  END IF;

  INSERT INTO subscription_card_private.payments (provider_payment_id, request_id, cafe_id, kind, status, amount_halalas, currency, brand, last_four)
  VALUES (v_payment_id, p_request_id, v_request.cafe_id, v_kind, 'paid', (p_payment->>'amountHalalas')::bigint, 'SAR', v_brand, v_last);

  IF v_kind = 'renewal' THEN
    UPDATE subscription_card_private.renewal_attempts SET status = 'paid', message = NULL, updated_at = now() WHERE id = v_attempt.id;
    UPDATE subscription_card_private.cards SET failure_count = 0, last_failure_at = NULL, last_failure_message = NULL, updated_at = now()
      WHERE cafe_id = v_request.cafe_id;
  ELSIF v_token IS NOT NULL THEN
    -- The payer left «جدد اشتراكي تلقائيًا» ticked: this card replaces any earlier one and renews from now on
    SELECT token INTO v_old_token FROM subscription_card_private.cards WHERE cafe_id = v_request.cafe_id FOR UPDATE;
    INSERT INTO subscription_card_private.cards (cafe_id, token, brand, last_four, exp_month, exp_year, auto_renew, saved_by)
    VALUES (v_request.cafe_id, v_token, v_brand, v_last,
      substring(p_payment->>'expMonth' from '^(?:[1-9]|1[0-2])$')::smallint,
      substring(p_payment->>'expYear' from '^20[0-9]{2}$')::smallint, true, v_request.requested_by)
    ON CONFLICT (cafe_id) DO UPDATE SET token = EXCLUDED.token, brand = EXCLUDED.brand, last_four = EXCLUDED.last_four,
      exp_month = EXCLUDED.exp_month, exp_year = EXCLUDED.exp_year, auto_renew = true, saved_by = EXCLUDED.saved_by,
      failure_count = 0, last_failure_at = NULL, last_failure_message = NULL, stopped_at = NULL, updated_at = now();
    IF v_old_token = v_token THEN v_old_token := NULL; END IF;
  END IF;

  PERFORM public.write_audit_log(
    v_request.cafe_id,
    'card_paid_subscription_request',
    'subscription_payment_requests',
    p_request_id,
    jsonb_build_object(
      'subscription_id', v_subscription_id,
      'amount_sar', v_request.amount_sar,
      'upgrade_credit_amount_sar',v_request.upgrade_credit_amount_sar,
      'commission_base_excluding_tax', v_commission_base,
      'provider', 'moyasar', 'provider_payment_id', v_payment_id, 'kind', v_kind
    )
  );

  RETURN jsonb_build_object('approved', true, 'subscriptionId', v_subscription_id, 'replacedToken', v_old_token);
END;
$function$;

-- A paid payment that could not be turned into a subscription: recorded once it has been sent back to the payer,
-- or as needing a manual refund when the gateway refused the refund. A settled payment is never overwritten.
CREATE FUNCTION public.record_card_payment_refund(p_payment jsonb)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $function$
BEGIN
  IF p_payment IS NULL OR jsonb_typeof(p_payment) <> 'object' OR octet_length(p_payment::text) > 4000
     OR coalesce(p_payment->>'status', '') NOT IN ('refunded', 'refund_needed')
     OR coalesce(p_payment->>'amountHalalas', '') !~ '^[1-9][0-9]{0,11}$' THEN
    RAISE EXCEPTION 'Invalid card refund';
  END IF;
  INSERT INTO subscription_card_private.payments (provider_payment_id, request_id, cafe_id, kind, status, amount_halalas, currency, brand, last_four, note)
  SELECT p_payment->>'paymentId', r.id, r.cafe_id, CASE WHEN p_payment->>'kind' = 'renewal' THEN 'renewal' ELSE 'checkout' END,
    p_payment->>'status', (p_payment->>'amountHalalas')::bigint, upper(left(coalesce(p_payment->>'currency', 'SAR'), 3)),
    left(coalesce(p_payment->>'brand', ''), 20), coalesce(substring(p_payment->>'lastFour' from '^[0-9]{4}$'), ''), left(p_payment->>'note', 300)
  FROM (SELECT 1) one LEFT JOIN public.subscription_payment_requests r ON r.id = nullif(p_payment->>'requestId', '')::uuid
  ON CONFLICT (provider_payment_id) DO UPDATE SET status = EXCLUDED.status, note = EXCLUDED.note, updated_at = now()
    WHERE subscription_card_private.payments.status <> 'paid';
END;
$function$;

-- What the owner's subscription page shows about the saved card: never the token
CREATE FUNCTION public.subscription_card_state(p_cafe_id uuid)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO '' AS $function$
  SELECT jsonb_build_object(
    'card', (SELECT jsonb_build_object('brand', c.brand, 'lastFour', c.last_four, 'expMonth', c.exp_month, 'expYear', c.exp_year,
        'autoRenew', c.auto_renew, 'failureCount', c.failure_count, 'lastFailureAt', c.last_failure_at)
      FROM subscription_card_private.cards c WHERE c.cafe_id = p_cafe_id),
    'renewals', coalesce((SELECT jsonb_agg(jsonb_build_object('subscriptionId', x.subscription_id, 'planId', x.plan_id, 'planName', x.plan_name,
        'expiresAt', x.expires_at, 'durationMonths', x.duration_count, 'amount', x.amount_sar) ORDER BY x.plan_name)
      FROM subscription_card_private.renewable(p_cafe_id) x), '[]'::jsonb));
$function$;

CREATE FUNCTION public.subscription_card_set_auto_renew(p_cafe_id uuid, p_enabled boolean, p_actor uuid)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $function$
BEGIN
  IF p_enabled IS NULL THEN RAISE EXCEPTION 'Invalid choice'; END IF;
  PERFORM 1 FROM public.cafes WHERE id = p_cafe_id AND deleted_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  UPDATE subscription_card_private.cards SET auto_renew = p_enabled, stopped_at = CASE WHEN p_enabled THEN NULL ELSE now() END,
    failure_count = CASE WHEN p_enabled THEN 0 ELSE failure_count END, updated_at = now()
  WHERE cafe_id = p_cafe_id;
  IF NOT FOUND THEN RETURN false; END IF;
  -- A stop takes effect at once: tries that have not reached the gateway yet are dropped
  IF NOT p_enabled THEN
    UPDATE subscription_card_private.renewal_attempts SET status = 'failed', message = 'auto renewal stopped by the owner', updated_at = now()
    WHERE cafe_id = p_cafe_id AND status = 'queued';
  END IF;
  INSERT INTO public.audit_logs (actor_id, cafe_id, action, entity_table, entity_id, new_data)
  VALUES (p_actor, p_cafe_id, 'subscription_card_auto_renew', 'cafes', p_cafe_id, jsonb_build_object('enabled', p_enabled));
  RETURN true;
END;
$function$;

-- Removing the card returns its token once, so the server can delete it at the gateway as well
CREATE FUNCTION public.subscription_card_forget(p_cafe_id uuid, p_actor uuid)
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $function$
DECLARE v_token text;
BEGIN
  PERFORM 1 FROM public.cafes WHERE id = p_cafe_id AND deleted_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  DELETE FROM subscription_card_private.cards WHERE cafe_id = p_cafe_id RETURNING token INTO v_token;
  IF v_token IS NULL THEN RETURN NULL; END IF;
  UPDATE subscription_card_private.renewal_attempts SET status = 'failed', message = 'card removed by the owner', updated_at = now()
  WHERE cafe_id = p_cafe_id AND status = 'queued';
  INSERT INTO public.audit_logs (actor_id, cafe_id, action, entity_table, entity_id, new_data)
  VALUES (p_actor, p_cafe_id, 'subscription_card_removed', 'cafes', p_cafe_id, '{}'::jsonb);
  RETURN v_token;
END;
$function$;

-- The renewal worker's claim. Three steps, in this order:
-- 1. queue one try for every plan that is due on a brand's card, all at once, so that plans sharing an end date
--    are each charged for the same period even though renewing the first moves the shared date
-- 2. open a request for queued tries, one brand at a time (a brand holds one open request)
-- 3. hand back tries that were cut off after their request was opened, to be read from the gateway
CREATE FUNCTION public.claim_card_subscription_renewals(p_limit integer DEFAULT 5)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $function$
DECLARE
  v_limit integer := greatest(1, least(coalesce(p_limit, 5), 20));
  v_out jsonb := '[]'::jsonb;
  v_row record;
  v_request uuid;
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

  FOR v_row IN
    SELECT a.id, a.cafe_id, a.subscription_id, a.amount_sar, a.try_number
    FROM subscription_card_private.renewal_attempts a
    WHERE a.status = 'queued' AND a.available_at <= now()
    ORDER BY a.available_at, a.id LIMIT v_limit * 4
  LOOP
    EXIT WHEN v_count >= v_limit;
    PERFORM 1 FROM public.cafes WHERE id = v_row.cafe_id AND deleted_at IS NULL FOR UPDATE SKIP LOCKED;
    IF NOT FOUND THEN CONTINUE; END IF;
    PERFORM 1 FROM subscription_card_private.renewal_attempts WHERE id = v_row.id AND status = 'queued' FOR UPDATE;
    IF NOT FOUND THEN CONTINUE; END IF;
    -- The plan must still be this card's to renew: the owner may have stopped, removed the card or paid another way
    IF NOT EXISTS (SELECT 1 FROM subscription_card_private.cards c WHERE c.cafe_id = v_row.cafe_id AND c.auto_renew)
       OR NOT EXISTS (SELECT 1 FROM subscription_card_private.renewable(v_row.cafe_id) x WHERE x.subscription_id = v_row.subscription_id)
       OR public.brand_account_not_cancelled(v_row.cafe_id) IS NOT TRUE THEN
      UPDATE subscription_card_private.renewal_attempts SET status = 'failed', message = 'no longer renewable by card', updated_at = now() WHERE id = v_row.id;
      CONTINUE;
    END IF;
    -- A brand holds one open request: the owner's own request, or another plan's try, goes first
    IF EXISTS (SELECT 1 FROM public.subscription_payment_requests o WHERE o.cafe_id = v_row.cafe_id AND o.status IN ('awaiting_receipt', 'pending_review')) THEN
      CONTINUE;
    END IF;
    INSERT INTO public.subscription_payment_requests (cafe_id, plan_id, requested_by, plan_name, base_amount_sar,
      discount_amount_sar, tax_amount_sar, amount_sar, duration_unit, duration_count, payment_method, branch_id, status, receipt_channel,
      annual_discount_amount_sar, coupon_discount_amount_sar, upgrade_credit_amount_sar, upgrade_credit_snapshot,
      upgrade_extra_credit_amount_sar, upgrade_extension_seconds)
    SELECT x.cafe_id, x.plan_id, x.requested_by, x.plan_name, x.base_amount_sar,
      x.annual_discount_amount_sar, round(x.amount_sar - x.amount_sar / 1.15, 2), x.amount_sar, 'month', x.duration_count, 'card_moyasar', NULL, 'awaiting_receipt', 'upload',
      x.annual_discount_amount_sar, 0, 0, '[]'::jsonb, 0, 0
    FROM subscription_card_private.renewable(v_row.cafe_id) x WHERE x.subscription_id = v_row.subscription_id
    RETURNING id INTO v_request;
    UPDATE subscription_card_private.renewal_attempts SET status = 'charging', request_id = v_request, updated_at = now() WHERE id = v_row.id;
    v_out := v_out || jsonb_build_object('attemptId', v_row.id, 'requestId', v_request, 'cafeId', v_row.cafe_id,
      'amountHalalas', (SELECT round(r.amount_sar * 100)::bigint FROM public.subscription_payment_requests r WHERE r.id = v_request), 'resumed', false,
      'token', (SELECT c.token FROM subscription_card_private.cards c WHERE c.cafe_id = v_row.cafe_id));
    v_count := v_count + 1;
  END LOOP;

  FOR v_row IN
    SELECT a.id, a.cafe_id, a.request_id
    FROM subscription_card_private.renewal_attempts a
    WHERE a.status = 'charging' AND a.updated_at < now() - interval '3 minutes'
    ORDER BY a.updated_at LIMIT v_limit FOR UPDATE SKIP LOCKED
  LOOP
    UPDATE subscription_card_private.renewal_attempts SET updated_at = now() WHERE id = v_row.id;
    v_out := v_out || jsonb_build_object('attemptId', v_row.id, 'requestId', v_row.request_id, 'cafeId', v_row.cafe_id,
      'amountHalalas', (SELECT round(r.amount_sar * 100)::bigint FROM public.subscription_payment_requests r WHERE r.id = v_row.request_id), 'resumed', true,
      'token', (SELECT c.token FROM subscription_card_private.cards c WHERE c.cafe_id = v_row.cafe_id AND c.auto_renew));
  END LOOP;
  RETURN v_out;
END;
$function$;

-- A try the gateway declined, or that cannot be made. Its request is closed so the brand's slot is free again, and
-- the next try (at most three for a period) waits twenty hours.
CREATE FUNCTION public.fail_card_subscription_renewal(p_attempt_id uuid, p_message text, p_retry boolean DEFAULT true)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $function$
DECLARE v_attempt subscription_card_private.renewal_attempts%ROWTYPE;
BEGIN
  PERFORM 1 FROM public.cafes WHERE id = (SELECT cafe_id FROM subscription_card_private.renewal_attempts WHERE id = p_attempt_id) FOR UPDATE;
  SELECT * INTO v_attempt FROM subscription_card_private.renewal_attempts WHERE id = p_attempt_id FOR UPDATE;
  IF NOT FOUND OR v_attempt.status <> 'charging' THEN RETURN; END IF;
  UPDATE subscription_card_private.renewal_attempts SET status = 'failed', message = left(coalesce(p_message, ''), 300), updated_at = now() WHERE id = p_attempt_id;
  UPDATE public.subscription_payment_requests SET status = 'cancelled',
    admin_response = 'تعذر خصم التجديد التلقائي من البطاقة المحفوظة', updated_at = now()
  WHERE id = v_attempt.request_id AND status = 'awaiting_receipt' AND payment_method = 'card_moyasar';
  UPDATE subscription_card_private.cards SET failure_count = failure_count + 1, last_failure_at = now(),
    last_failure_message = left(coalesce(p_message, ''), 300), updated_at = now()
  WHERE cafe_id = v_attempt.cafe_id;
  IF coalesce(p_retry, true) AND v_attempt.try_number < 3 THEN
    INSERT INTO subscription_card_private.renewal_attempts (subscription_id, cafe_id, renews_from, amount_sar, try_number, available_at)
    VALUES (v_attempt.subscription_id, v_attempt.cafe_id, v_attempt.renews_from, v_attempt.amount_sar, v_attempt.try_number + 1, now() + interval '20 hours')
    ON CONFLICT (subscription_id, renews_from, try_number) DO NOTHING;
  END IF;
END;
$function$;

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA subscription_card_private FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.approve_card_paid_subscription_request(uuid, jsonb), public.record_card_payment_refund(jsonb),
  public.subscription_card_state(uuid), public.subscription_card_set_auto_renew(uuid, boolean, uuid),
  public.subscription_card_forget(uuid, uuid), public.claim_card_subscription_renewals(integer),
  public.fail_card_subscription_renewal(uuid, text, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.approve_card_paid_subscription_request(uuid, jsonb), public.record_card_payment_refund(jsonb),
  public.subscription_card_state(uuid), public.subscription_card_set_auto_renew(uuid, boolean, uuid),
  public.subscription_card_forget(uuid, uuid), public.claim_card_subscription_renewals(integer),
  public.fail_card_subscription_renewal(uuid, text, boolean) TO service_role;
COMMIT;
