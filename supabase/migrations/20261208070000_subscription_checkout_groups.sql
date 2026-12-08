-- Several plans in one card payment, and any number of months from one to twelve (owner's word of 2026-12-08)
--
-- An owner may choose more than one plan at once, each with its own duration, and pay them together in one card
-- payment through Moyasar. Each plan is still its own subscription request, priced by quote_bank_subscription exactly
-- as a single plan is, and becomes its own subscription with its own renewal. What is new is the group that ties the
-- requests to one payment: one checkout_group id on the requests and on the single row the payment leaves in
-- subscription_card_private.payments.
--
-- A single plan keeps the path it has today: create_bank_subscription_request, one request with checkout_group NULL,
-- approved by approve_card_paid_subscription_request. Nothing here changes those functions.
--
-- Durations: an owner counts the months of each plan, from one to twelve, instead of choosing one or three. The plan's
-- discount (annual_discount_percent, until now for exactly three months) applies from three months on; one and two
-- months have none. Branda Finance keeps one or three months: its table constraints stay as they are. A card renewal
-- still charges the plan's regular price for the same number of months as the period it renews.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- The group approval below repeats the card approval's per-request rules, which repeat the bank approval's. If any of
-- them changed since this was written, stop: bring the copy up to date first, then change the fingerprints.
DO $guard$
BEGIN
  IF md5(pg_get_functiondef('public.admin_approve_subscription_request(uuid)'::regprocedure)) <> 'bc3f974530c45ef173caefd192e50b98'
     OR md5(pg_get_functiondef('public.approve_card_paid_subscription_request(uuid,jsonb)'::regprocedure)) <> 'c5410115f302cef0be220d57899ec14c'
     OR md5(pg_get_functiondef('public.quote_bank_subscription(text,integer,text)'::regprocedure)) <> 'd7073497f5e4c7153e623c0b4f1e2fa3'
     OR md5(pg_get_functiondef('public.create_bank_subscription_request(text,integer,text,numeric,numeric,bigint)'::regprocedure)) <> '0ef52bbc5839eb706c88826e9ff6e7c8'
     OR md5(pg_get_functiondef('public.record_card_payment_refund(jsonb)'::regprocedure)) <> '9281882f6498b584595e1ca7f9b0cf13'
     OR md5(pg_get_functiondef('public.check_new_subscription_term()'::regprocedure)) <> '5450746fd563e1f590bd373db19c8978'
     OR md5(pg_get_functiondef('subscription_card_private.renewable(uuid)'::regprocedure)) <> '1bd02cf690d47e1932b3c222fdaafaac' THEN
    RAISE EXCEPTION 'A subscription function changed: review the checkout group copy first';
  END IF;
END $guard$;

-- ── One to twelve months ─────────────────────────────────────────────────────────────────────────────────────────
-- quote_bank_subscription as it stands live, with three changes: one to twelve months, the plan's discount from three
-- months on, and plan duration_options no longer narrowing the months (every plan held {1,3}, the old fixed choice)
CREATE OR REPLACE FUNCTION public.quote_bank_subscription(p_plan_id text, p_duration_months integer, p_coupon_code text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$

DECLARE

  v_plan public.platform_plans%ROWTYPE;

  v_coupon public.platform_discount_coupons%ROWTYPE;

  v_base numeric(10,2); v_annual numeric(10,2); v_discount numeric(10,2):=0; v_total numeric(10,2);

  v_code text:=nullif(upper(trim(p_coupon_code)), '');

  v_reserved integer; v_cafe_id uuid;

  v_source record; v_days integer; v_used integer; v_remaining integer;

  v_credit numeric(10,2); v_credit_total numeric(10,2):=0;

  v_credits jsonb:='[]'::jsonb; v_extra numeric(10,2):=0; v_extension bigint:=0;

BEGIN

  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Unauthorized'; END IF;

  SELECT id INTO v_cafe_id FROM public.cafes WHERE owner_user_id=auth.uid() AND deleted_at IS NULL ORDER BY id LIMIT 1 FOR UPDATE;

  IF v_cafe_id IS NULL OR NOT public.is_cafe_owner(v_cafe_id) THEN RAISE EXCEPTION 'Forbidden'; END IF;

  IF p_duration_months IS NULL OR p_duration_months NOT BETWEEN 1 AND 12 THEN RAISE EXCEPTION 'Invalid duration'; END IF;

  SELECT * INTO v_plan FROM public.platform_plans WHERE id=p_plan_id AND active=true FOR SHARE;

  IF NOT FOUND OR v_plan.price_sar<=0 OR v_plan.id='owner_trial_7d' THEN RAISE EXCEPTION 'Plan unavailable'; END IF;

  -- Every plan is sold for one to twelve months; Branda Finance keeps one or three (finance_request_supported_terms)
  IF v_plan.id='finance' AND p_duration_months NOT IN (1,3) THEN RAISE EXCEPTION 'Duration unavailable'; END IF;

  v_base:=round(v_plan.price_sar*p_duration_months,2);

  v_annual:=CASE WHEN p_duration_months>=3 THEN round(v_base*v_plan.annual_discount_percent/100,2) ELSE 0 END;

  v_total:=v_base-v_annual;

  IF v_code IS NOT NULL THEN

    SELECT * INTO v_coupon FROM public.platform_discount_coupons WHERE code=v_code FOR UPDATE;

    IF NOT FOUND OR NOT v_coupon.active THEN RAISE EXCEPTION 'Coupon invalid'; END IF;

    IF v_coupon.valid_from>now() THEN RAISE EXCEPTION 'Coupon scheduled'; END IF;

    IF v_coupon.valid_until<now() THEN RAISE EXCEPTION 'Coupon expired'; END IF;

    IF cardinality(v_coupon.eligible_plan_ids)>0 AND NOT p_plan_id=ANY(v_coupon.eligible_plan_ids) THEN RAISE EXCEPTION 'Coupon plan unavailable'; END IF;

    IF NOT p_duration_months=ANY(v_coupon.eligible_duration_months) THEN RAISE EXCEPTION 'Coupon duration unavailable'; END IF;

    SELECT count(*) INTO v_reserved FROM public.subscription_payment_requests WHERE platform_coupon_id=v_coupon.id AND status IN ('awaiting_receipt','pending_review');

    IF v_coupon.max_redemptions IS NOT NULL AND v_coupon.redeemed_count+v_reserved>=v_coupon.max_redemptions THEN RAISE EXCEPTION 'Coupon exhausted'; END IF;

    v_discount:=round(v_total*v_coupon.discount_percent/100,2);

    v_total:=v_total-v_discount;

  END IF;

  IF v_total>0 AND v_plan.is_upgrade_bundle AND NOT EXISTS (

    SELECT 1 FROM public.subscriptions s JOIN public.platform_plans p ON p.id=s.plan_id

    WHERE s.cafe_id=v_cafe_id AND s.status IN ('active','trialing') AND p.is_upgrade_bundle

      AND (s.expires_at IS NULL OR s.expires_at>now())

  ) THEN

    FOR v_source IN

      SELECT s.*,p.name AS current_plan_name FROM public.subscriptions s

      JOIN public.platform_plans p ON p.id=s.plan_id

      WHERE s.cafe_id=v_cafe_id AND s.status='active' AND s.amount_sar>0

        AND s.plan_id<>p_plan_id AND s.plan_id<>'owner_trial_7d' AND NOT p.is_upgrade_bundle

        AND s.started_at IS NOT NULL AND s.expires_at>now()

        AND s.upgraded_by_request_id IS NULL

        AND coalesce(s.activation_source,'') NOT IN ('admin_assignment','admin_manual_change','signup_default_plan','default_trial','verified_owner_signup')

        AND jsonb_typeof(p.features)='array' AND jsonb_array_length(p.features)>0

        AND ((v_plan.features ? 'all' AND NOT (p.features ? 'finance')) OR p.features <@ v_plan.features)

      ORDER BY s.expires_at,s.id FOR UPDATE OF s

    LOOP

      v_days:=CASE v_source.duration_unit WHEN 'month' THEN 30*v_source.duration_count

        WHEN 'year' THEN 360*v_source.duration_count WHEN 'day' THEN v_source.duration_count ELSE 0 END;

      IF coalesce(v_days,0)<=0 THEN CONTINUE; END IF;

      -- Whole completed days; future paid renewal periods have not used any days

      v_used:=least(v_days,greatest(0,floor(extract(epoch FROM (now()-v_source.started_at))/86400)::integer));

      v_remaining:=v_days-v_used;

      v_credit:=round(v_source.amount_sar*v_remaining/v_days,2);

      IF v_credit<=0 THEN CONTINUE; END IF;

      v_credit_total:=v_credit_total+v_credit;

      v_credits:=v_credits||jsonb_build_array(jsonb_build_object(

        'subscriptionId',v_source.id,'planName',coalesce(v_source.plan_name_snapshot,v_source.current_plan_name),

        'paidAmount',v_source.amount_sar,'totalDays',v_days,'usedDays',v_used,

        'remainingDays',v_remaining,'creditAmount',v_credit,

        'startedAt',v_source.started_at,'expiresAt',v_source.expires_at,

        'durationUnit',v_source.duration_unit,'durationCount',v_source.duration_count));

    END LOOP;

  END IF;

  v_extra:=greatest(v_credit_total-v_total,0);

  IF v_extra>0 THEN

    -- Preserve every halala of excess credit as time at the selected net daily price

    v_extension:=ceil(v_extra/v_total*(30*p_duration_months)*86400)::bigint;

  END IF;

  RETURN jsonb_build_object('planName',v_plan.name,'baseAmount',v_base,'annualDiscountAmount',v_annual,

    'couponDiscountAmount',v_discount,'totalAmount',greatest(v_total-v_credit_total,0),

    'upgradeCreditAmount',least(v_total,v_credit_total),'upgradeCredits',v_credits,

    'upgradeExtraCreditAmount',v_extra,'extendedSeconds',v_extension,'extendedDays',round(v_extension::numeric/86400,6),

    'couponCode',v_code,'couponId',v_coupon.id,

    'discountPercent',coalesce(v_coupon.discount_percent,0));

END $function$;

-- New requests and subscriptions may run one to twelve months (zero-priced day trials unchanged)
CREATE OR REPLACE FUNCTION public.check_new_subscription_term()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
BEGIN
  IF TG_OP='UPDATE' THEN
    IF NEW.duration_unit IS NOT DISTINCT FROM OLD.duration_unit
      AND NEW.duration_count IS NOT DISTINCT FROM OLD.duration_count THEN RETURN NEW; END IF;
  END IF;
  IF NEW.duration_unit IS NULL OR NEW.duration_count IS NULL
    OR NOT ((NEW.duration_unit='month' AND NEW.duration_count BETWEEN 1 AND 12)
      OR (TG_TABLE_NAME='subscriptions' AND coalesce(NEW.amount_sar,0)=0 AND NEW.duration_unit='day' AND NEW.duration_count BETWEEN 1 AND 365))
    THEN RAISE EXCEPTION 'Subscriptions support one to twelve months only'; END IF;
  RETURN NEW;
END $function$;

-- A card renews any plan bought for one to twelve months, for the same number of months
CREATE OR REPLACE FUNCTION subscription_card_private.renewable(p_cafe_id uuid DEFAULT NULL)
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
    AND newest.duration_count BETWEEN 1 AND 12 AND newest.expires_at IS NOT NULL AND newest.upgraded_by_request_id IS NULL
    AND r.base_amount_sar - r.annual_discount_amount_sar > 0;
$function$;

-- ── One open checkout per brand, which may now hold several requests ───────────────────────────────────────────
-- Until now a unique index allowed one open request per brand. A brand still holds one open checkout: one request
-- without a group, or the requests of one group. An exclusion constraint says exactly that: two open requests of one
-- brand must share the same checkout key (the group, or the request's own id when it has no group).
CREATE EXTENSION IF NOT EXISTS btree_gist WITH SCHEMA extensions;

ALTER TABLE public.subscription_payment_requests ADD COLUMN checkout_group uuid;
CREATE INDEX subscription_payment_requests_checkout_group ON public.subscription_payment_requests (checkout_group)
  WHERE checkout_group IS NOT NULL;
ALTER TABLE public.subscription_payment_requests ADD CONSTRAINT subscription_payment_requests_one_open_checkout
  EXCLUDE USING gist (cafe_id WITH =, (coalesce(checkout_group, id)) WITH <>)
  WHERE (status IN ('awaiting_receipt', 'pending_review'));
-- A plan appears once in an open group
CREATE UNIQUE INDEX subscription_payment_requests_open_group_plan ON public.subscription_payment_requests (checkout_group, plan_id)
  WHERE checkout_group IS NOT NULL AND status IN ('awaiting_receipt', 'pending_review');
DROP INDEX public.idx_subscription_payment_requests_open_cafe;

-- A group payment leaves one row: request_id is the group's first request (by created_at, id), checkout_group the group
ALTER TABLE subscription_card_private.payments ADD COLUMN checkout_group uuid;
CREATE INDEX subscription_card_payments_checkout_group ON subscription_card_private.payments (checkout_group)
  WHERE checkout_group IS NOT NULL;

-- ── The owner creates a checkout of two plans or more ───────────────────────────────────────────────────────────
-- Same owner check, lock and price as create_bank_subscription_request, per plan, through quote_bank_subscription.
-- Rules for a group: two to six plans, each once, no coupon (a coupon goes with a single plan on the single path), at
-- most one upgrade bundle and never beside a plan it already covers (its credit would be counted against a plan that
-- is also being bought), and every plan has an amount to pay by card. The brand's own unpaid requests give way, as on
-- the single path; one being charged by automatic renewal right now does not, and neither does one under review.
CREATE FUNCTION public.create_subscription_checkout(p_items jsonb, p_expected_total numeric)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $function$
DECLARE
  v_cafe_id uuid;
  v_group uuid := gen_random_uuid();
  v_plans text[];
  v_item jsonb;
  v_quote jsonb;
  v_total numeric(10,2);
  v_sum numeric(10,2) := 0;
  v_id uuid;
  v_ids uuid[] := '{}';
  v_row record;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Unauthorized'; END IF;
  SELECT id INTO v_cafe_id FROM public.cafes WHERE owner_user_id = auth.uid() AND deleted_at IS NULL ORDER BY id LIMIT 1 FOR UPDATE;
  IF v_cafe_id IS NULL OR NOT public.is_cafe_owner(v_cafe_id) THEN RAISE EXCEPTION 'Forbidden'; END IF;

  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR octet_length(p_items::text) > 2000
     OR jsonb_array_length(p_items) NOT BETWEEN 2 AND 6
     OR EXISTS (SELECT 1 FROM jsonb_array_elements(p_items) x WHERE jsonb_typeof(x) <> 'object'
       OR jsonb_typeof(x->'planId') IS DISTINCT FROM 'string' OR length(x->>'planId') NOT BETWEEN 1 AND 100
       OR coalesce(x->>'months', '') !~ '^([1-9]|1[0-2])$') THEN
    RAISE EXCEPTION 'Invalid checkout';
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(p_items) x WHERE nullif(trim(coalesce(x->>'couponCode', '')), '') IS NOT NULL) THEN
    RAISE EXCEPTION 'Coupon single plan';
  END IF;
  -- A brand's standing plans share one end date, so plans paid together share one duration: a month of one plan beside
  -- a year of another would extend the first for free (owner's checkout of 2026-12-08)
  IF (SELECT count(DISTINCT x->>'months') FROM jsonb_array_elements(p_items) x) <> 1 THEN RAISE EXCEPTION 'Same duration'; END IF;
  SELECT array_agg(x->>'planId') INTO v_plans FROM jsonb_array_elements(p_items) x;
  IF (SELECT count(DISTINCT p) FROM unnest(v_plans) p) <> cardinality(v_plans) THEN RAISE EXCEPTION 'Duplicate plan'; END IF;

  -- Same lock order as the quote: brand, then plans
  PERFORM 1 FROM public.platform_plans WHERE id = ANY(v_plans) ORDER BY id FOR SHARE;
  IF (SELECT count(*) FROM public.platform_plans WHERE id = ANY(v_plans) AND is_upgrade_bundle) > 1 THEN
    RAISE EXCEPTION 'One upgrade bundle';
  END IF;
  IF EXISTS (SELECT 1 FROM public.platform_plans b JOIN public.platform_plans o ON o.id = ANY(v_plans) AND o.id <> b.id
    WHERE b.id = ANY(v_plans) AND b.is_upgrade_bundle
      AND ((b.features ? 'all' AND NOT (o.features ? 'finance')) OR o.features <@ b.features)) THEN
    RAISE EXCEPTION 'Bundle covers plan';
  END IF;

  IF EXISTS (SELECT 1 FROM public.subscription_payment_requests WHERE cafe_id = v_cafe_id AND status = 'pending_review')
     OR EXISTS (SELECT 1 FROM public.subscription_payment_requests r
       JOIN subscription_card_private.renewal_attempts a ON a.request_id = r.id AND a.status = 'charging'
       WHERE r.cafe_id = v_cafe_id AND r.status = 'awaiting_receipt') THEN
    RAISE EXCEPTION 'An open request already exists';
  END IF;
  -- The server settles a card payment already made for an open request before it calls this function. Whatever is
  -- still unpaid gives way; a payment that completes after this finds its request closed and is refunded
  FOR v_row IN
    UPDATE public.subscription_payment_requests
    SET status = 'cancelled', admin_response = 'ألغاه المالك لاختيار باقة أخرى', updated_at = now()
    WHERE cafe_id = v_cafe_id AND status = 'awaiting_receipt'
    RETURNING id, plan_id, checkout_group
  LOOP
    PERFORM public.write_audit_log(v_cafe_id, 'owner_cancel_subscription_request', 'subscription_payment_requests', v_row.id,
      jsonb_build_object('previous_status', 'awaiting_receipt', 'plan_id', v_row.plan_id, 'checkout_group', v_row.checkout_group, 'replaced_by_checkout', v_group));
  END LOOP;

  FOR v_item IN SELECT e.value FROM jsonb_array_elements(p_items) WITH ORDINALITY AS e(value, n) ORDER BY e.n LOOP
    v_quote := public.quote_bank_subscription(v_item->>'planId', (v_item->>'months')::integer, NULL);
    v_total := (v_quote->>'totalAmount')::numeric;
    -- A plan its upgrade credit pays in full is requested on its own, where it goes to review without a payment
    IF v_total < 1 THEN RAISE EXCEPTION 'Nothing due'; END IF;
    INSERT INTO public.subscription_payment_requests(cafe_id, plan_id, requested_by, plan_name, base_amount_sar,
      discount_amount_sar, tax_amount_sar, amount_sar, duration_unit, duration_count, payment_method, branch_id, status, receipt_channel,
      platform_coupon_id, coupon_code_snapshot, annual_discount_amount_sar, coupon_discount_amount_sar,
      upgrade_credit_amount_sar, upgrade_credit_snapshot, upgrade_quoted_at, upgrade_extra_credit_amount_sar, upgrade_extension_seconds,
      checkout_group)
    VALUES(v_cafe_id, v_item->>'planId', auth.uid(), v_quote->>'planName', (v_quote->>'baseAmount')::numeric,
      (v_quote->>'annualDiscountAmount')::numeric + (v_quote->>'upgradeCreditAmount')::numeric, round(v_total - v_total / 1.15, 2), v_total,
      'month', (v_item->>'months')::integer, 'card_moyasar', NULL, 'awaiting_receipt', 'upload',
      NULL, NULL, (v_quote->>'annualDiscountAmount')::numeric, 0,
      (v_quote->>'upgradeCreditAmount')::numeric, v_quote->'upgradeCredits', now(),
      (v_quote->>'upgradeExtraCreditAmount')::numeric, (v_quote->>'extendedSeconds')::bigint,
      v_group)
    RETURNING id INTO v_id;
    v_ids := v_ids || v_id;
    v_sum := v_sum + v_total;
  END LOOP;

  -- The owner saw a total: if the server's prices differ now, nothing is created and the page prices again
  IF p_expected_total IS NULL OR round(p_expected_total, 2) IS DISTINCT FROM v_sum THEN RAISE EXCEPTION 'Quote changed'; END IF;

  PERFORM public.write_audit_log(v_cafe_id, 'create_subscription_checkout', 'subscription_payment_requests', v_ids[1],
    jsonb_build_object('checkout_group', v_group, 'request_ids', to_jsonb(v_ids), 'plan_ids', to_jsonb(v_plans), 'amount_sar', v_sum));
  RETURN v_group;
END;
$function$;

-- The owner drops an unpaid group to choose other plans or durations, as owner_cancel_subscription_request does for
-- one request. The server settles a card payment already made for the group first
CREATE FUNCTION public.owner_cancel_subscription_checkout(p_group uuid)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $function$
DECLARE
  v_cafe_id uuid;
  v_row record;
  v_count integer := 0;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Unauthorized'; END IF;
  SELECT cafe_id INTO v_cafe_id FROM public.subscription_payment_requests WHERE checkout_group = p_group ORDER BY created_at, id LIMIT 1;
  IF NOT FOUND OR NOT public.is_cafe_owner(v_cafe_id) THEN RAISE EXCEPTION 'Forbidden'; END IF;
  PERFORM 1 FROM public.cafes WHERE id = v_cafe_id FOR UPDATE;
  FOR v_row IN
    UPDATE public.subscription_payment_requests
    SET status = 'cancelled', admin_response = 'ألغاه المالك لاختيار باقة أخرى', updated_at = now()
    WHERE checkout_group = p_group AND cafe_id = v_cafe_id AND status = 'awaiting_receipt'
    RETURNING id, plan_id
  LOOP
    PERFORM public.write_audit_log(v_cafe_id, 'owner_cancel_subscription_request', 'subscription_payment_requests', v_row.id,
      jsonb_build_object('previous_status', 'awaiting_receipt', 'plan_id', v_row.plan_id, 'checkout_group', p_group));
    v_count := v_count + 1;
  END LOOP;
  RETURN v_count > 0;
END;
$function$;

-- ── Approving one request of a paid group ────────────────────────────────────────────────────────────────────────
-- The per-request part of approve_card_paid_subscription_request, line for line, without what belongs to the payment
-- (the payment row, the saved card, renewal tries): the group approval does those once for the whole payment. The
-- start is decided by the caller, before any request of the group is approved (see below).
CREATE FUNCTION subscription_card_private.approve_checkout_member(p_request_id uuid, p_group uuid, p_started_at timestamptz,
  p_label text, p_payment_id text)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $function$
DECLARE
  v_request public.subscription_payment_requests%ROWTYPE;
  v_subscription_id uuid;
  v_credit jsonb; v_source public.subscriptions%ROWTYPE;
  v_credit_sum numeric(10,2):=0;
  v_referral public.brand_referrals%ROWTYPE;
  v_months_elapsed int;
  v_rate numeric(5,2);
  v_commission_type text;
  v_commission_base numeric(10,2);
BEGIN
  SELECT * INTO v_request FROM public.subscription_payment_requests WHERE id = p_request_id AND checkout_group = p_group FOR UPDATE;
  IF NOT FOUND OR v_request.status NOT IN ('awaiting_receipt', 'pending_review') THEN
    RAISE EXCEPTION 'Request is not ready for approval';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.platform_plans WHERE id = v_request.plan_id AND active = true) THEN
    RAISE EXCEPTION 'Plan unavailable';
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

  INSERT INTO public.subscriptions (
    cafe_id, plan_id, status, amount_sar, started_at, expires_at, plan_name_snapshot, duration_unit, duration_count,
    activation_source, paid_at, payment_request_id, payment_provider, payment_method_label
  )
  VALUES (
    v_request.cafe_id, v_request.plan_id, 'active', v_request.amount_sar, p_started_at,
    public.calculate_subscription_expiry(p_started_at, v_request.duration_unit, v_request.duration_count)
      + v_request.upgrade_extension_seconds * interval '1 second',
    v_request.plan_name, v_request.duration_unit, v_request.duration_count,
    'card_moyasar', now(), v_request.id, 'moyasar', p_label
  )
  RETURNING id INTO v_subscription_id;

  UPDATE public.subscription_payment_requests
  SET status = 'approved', payment_method = 'card_moyasar', reviewed_by = NULL, reviewed_at = now(),
      approved_subscription_id = v_subscription_id, updated_at = now()
  WHERE id = p_request_id;

  SELECT * INTO v_referral FROM public.brand_referrals WHERE cafe_id = v_request.cafe_id FOR UPDATE;

  IF FOUND AND v_request.amount_sar>0 THEN
    IF v_referral.first_paid_subscription_at IS NULL THEN
      UPDATE public.brand_referrals
      SET first_paid_subscription_at = now(), commission_end_at = now() + interval '12 months'
      WHERE id = v_referral.id;
      v_months_elapsed := 0;
      v_commission_type := 'initial';
    ELSE
      v_months_elapsed :=
        EXTRACT(YEAR FROM age(now(), v_referral.first_paid_subscription_at))::int * 12
        + EXTRACT(MONTH FROM age(now(), v_referral.first_paid_subscription_at))::int;
      v_commission_type := 'renewal';
    END IF;

    v_rate := CASE WHEN v_months_elapsed < 6 THEN 40 WHEN v_months_elapsed < 12 THEN 20 ELSE 0 END;
    v_commission_base := GREATEST(round(v_request.amount_sar - COALESCE(v_request.tax_amount_sar, 0), 2), 0);

    IF v_rate > 0 THEN
      INSERT INTO public.representative_commissions (
        representative_id, referral_id, subscription_id, payment_request_id, commission_type, base_amount_sar, rate_percent, amount_sar
      )
      VALUES (
        v_referral.representative_id, v_referral.id, v_subscription_id, p_request_id, v_commission_type,
        v_commission_base, v_rate, round(v_commission_base * v_rate / 100, 2)
      )
      ON CONFLICT (subscription_id) WHERE subscription_id IS NOT NULL DO UPDATE SET
        payment_request_id=EXCLUDED.payment_request_id,
        base_amount_sar=EXCLUDED.base_amount_sar,rate_percent=EXCLUDED.rate_percent,amount_sar=EXCLUDED.amount_sar;
    END IF;
  END IF;

  PERFORM public.write_audit_log(
    v_request.cafe_id, 'card_paid_subscription_request', 'subscription_payment_requests', p_request_id,
    jsonb_build_object(
      'subscription_id', v_subscription_id,
      'amount_sar', v_request.amount_sar,
      'upgrade_credit_amount_sar', v_request.upgrade_credit_amount_sar,
      'commission_base_excluding_tax', v_commission_base,
      'provider', 'moyasar', 'provider_payment_id', p_payment_id, 'kind', 'checkout', 'checkout_group', p_group
    )
  );
  RETURN v_subscription_id;
END;
$function$;

-- ── Approving a paid group ───────────────────────────────────────────────────────────────────────────────────────
-- The caller has read the payment from the gateway with the secret key. The amount must equal the sum of the group's
-- requests, in riyals. Either every request of the group is approved, or none is and {approved:false, reason} tells
-- the caller to send the whole payment back. Repeated calls for the same payment are answered from the record.
--
-- Start dates: a brand's standing plans share one end date (subscription_terms_private.synchronize). Approving the
-- first plan of the group moves the other standing plans' end date; reading the second plan's start after that would
-- start it after the first plan's new period and sell two periods for one. So every start is taken before anything
-- is approved: each plan starts after its own already paid time as it stood when the payment arrived, as a single
-- plan would.
CREATE FUNCTION public.approve_card_paid_checkout(p_group uuid, p_payment jsonb)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $function$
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
  i integer;
BEGIN
  IF p_group IS NULL OR p_payment IS NULL OR jsonb_typeof(p_payment) <> 'object' OR octet_length(p_payment::text) > 4000
     OR coalesce(p_payment->>'provider', '') <> 'moyasar'
     OR coalesce(v_payment_id, '') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     OR coalesce(p_payment->>'kind', 'checkout') <> 'checkout'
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

  -- Every start before any approval (see above)
  FOR v_request IN SELECT * FROM public.subscription_payment_requests WHERE checkout_group = p_group ORDER BY created_at, id LOOP
    SELECT greatest(now(), coalesce(max(expires_at), now())) INTO v_start
      FROM public.subscriptions WHERE cafe_id = v_cafe_id AND plan_id = v_request.plan_id
        AND status IN ('active', 'trialing') AND expires_at > now();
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
  VALUES (v_payment_id, v_lead, p_group, v_cafe_id, 'checkout', 'paid', v_sum_halalas, 'SAR', v_brand, v_last);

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
      'amount_halalas', v_sum_halalas, 'provider', 'moyasar', 'provider_payment_id', v_payment_id));

  RETURN jsonb_build_object('approved', true, 'requestId', v_lead, 'subscriptionId', v_subscriptions[1],
    'subscriptionIds', to_jsonb(v_subscriptions), 'replacedToken', v_old_token);
END;
$function$;

-- A refunded group payment keeps its group on its record, beside the group's first request
CREATE OR REPLACE FUNCTION public.record_card_payment_refund(p_payment jsonb)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $function$
BEGIN
  IF p_payment IS NULL OR jsonb_typeof(p_payment) <> 'object' OR octet_length(p_payment::text) > 4000
     OR coalesce(p_payment->>'status', '') NOT IN ('refunded', 'refund_needed')
     OR coalesce(p_payment->>'amountHalalas', '') !~ '^[1-9][0-9]{0,11}$'
     OR coalesce(p_payment->>'checkoutGroup', '') !~ '^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})?$' THEN
    RAISE EXCEPTION 'Invalid card refund';
  END IF;
  INSERT INTO subscription_card_private.payments (provider_payment_id, request_id, checkout_group, cafe_id, kind, status, amount_halalas, currency, brand, last_four, note)
  SELECT p_payment->>'paymentId', r.id, nullif(p_payment->>'checkoutGroup', '')::uuid, r.cafe_id, CASE WHEN p_payment->>'kind' = 'renewal' THEN 'renewal' ELSE 'checkout' END,
    p_payment->>'status', (p_payment->>'amountHalalas')::bigint, upper(left(coalesce(p_payment->>'currency', 'SAR'), 3)),
    left(coalesce(p_payment->>'brand', ''), 20), coalesce(substring(p_payment->>'lastFour' from '^[0-9]{4}$'), ''), left(p_payment->>'note', 300)
  FROM (SELECT 1) one LEFT JOIN public.subscription_payment_requests r ON r.id = nullif(p_payment->>'requestId', '')::uuid
  ON CONFLICT (provider_payment_id) DO UPDATE SET status = EXCLUDED.status, note = EXCLUDED.note, updated_at = now()
    WHERE subscription_card_private.payments.status <> 'paid';
END;
$function$;

REVOKE ALL ON FUNCTION subscription_card_private.approve_checkout_member(uuid, uuid, timestamptz, text, text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.approve_card_paid_checkout(uuid, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.approve_card_paid_checkout(uuid, jsonb) TO service_role;
REVOKE ALL ON FUNCTION public.create_subscription_checkout(jsonb, numeric), public.owner_cancel_subscription_checkout(uuid) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.create_subscription_checkout(jsonb, numeric), public.owner_cancel_subscription_checkout(uuid) TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
