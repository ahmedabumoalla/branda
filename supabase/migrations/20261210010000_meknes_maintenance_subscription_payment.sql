-- User's word of 2026-12-10: a platform administrator inside لاونج مكناس's maintenance workspace may price, create and pay
-- the brand's subscription request, as its owner does. Only this brand, only an administrator, only while his latest
-- maintenance session for it is open. Every other brand still pays from its owner's own account
BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '30s';

CREATE OR REPLACE FUNCTION public.subscription_maintenance_payer(p_cafe_id uuid) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO '' AS $fn$
DECLARE v_action text; v_expires timestamptz;
BEGIN
  IF auth.uid() IS NULL OR p_cafe_id IS DISTINCT FROM 'e426ea06-d2cb-4a64-9537-5575f52196ba'::uuid OR NOT public.is_platform_admin() THEN RETURN false; END IF;
  SELECT action, CASE WHEN action = 'maintenance_mode_started' THEN (new_data->>'expires_at')::timestamptz END INTO v_action, v_expires
  FROM public.audit_logs WHERE actor_id = auth.uid() AND cafe_id = p_cafe_id AND action IN ('maintenance_mode_started', 'maintenance_mode_ended')
  ORDER BY created_at DESC, id DESC LIMIT 1;
  RETURN v_action = 'maintenance_mode_started' AND v_expires IS NOT NULL AND v_expires > clock_timestamp();
EXCEPTION WHEN invalid_datetime_format OR datetime_field_overflow THEN RETURN false;
END $fn$;
REVOKE ALL ON FUNCTION public.subscription_maintenance_payer(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.subscription_maintenance_payer(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.quote_bank_subscription_for_brand(p_cafe_id uuid, p_plan_id text, p_duration_months integer, p_coupon_code text DEFAULT NULL::text)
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

  SELECT id INTO v_cafe_id FROM public.cafes WHERE id = p_cafe_id AND (owner_user_id = auth.uid() OR public.subscription_maintenance_payer(p_cafe_id)) AND deleted_at IS NULL AND status IN ('active', 'published') FOR UPDATE;

  IF v_cafe_id IS NULL OR NOT (public.is_cafe_owner(v_cafe_id) OR public.subscription_maintenance_payer(v_cafe_id)) THEN RAISE EXCEPTION 'Forbidden'; END IF;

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

CREATE OR REPLACE FUNCTION public.create_bank_subscription_request_for_brand(p_cafe_id uuid, p_plan_id text, p_duration_months integer, p_coupon_code text DEFAULT NULL::text, p_expected_total_amount numeric DEFAULT NULL::numeric, p_expected_upgrade_credit_amount numeric DEFAULT NULL::numeric, p_expected_extension_seconds bigint DEFAULT NULL::bigint)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE v_cafe_id uuid; v_quote jsonb; v_id uuid; v_total numeric(10,2);
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Unauthorized'; END IF;
  SELECT id INTO v_cafe_id FROM public.cafes WHERE id = p_cafe_id AND (owner_user_id = auth.uid() OR public.subscription_maintenance_payer(p_cafe_id)) AND deleted_at IS NULL AND status IN ('active', 'published') FOR UPDATE;
  IF v_cafe_id IS NULL OR NOT (public.is_cafe_owner(v_cafe_id) OR public.subscription_maintenance_payer(v_cafe_id)) THEN RAISE EXCEPTION 'Forbidden'; END IF;
  IF EXISTS(SELECT 1 FROM public.subscription_payment_requests WHERE cafe_id=v_cafe_id AND status IN ('awaiting_receipt','pending_review')) THEN RAISE EXCEPTION 'An open request already exists'; END IF;
  v_quote:=public.quote_bank_subscription_for_brand(p_cafe_id, p_plan_id,p_duration_months,p_coupon_code);
  v_total:=(v_quote->>'totalAmount')::numeric;
  IF p_expected_total_amount IS NOT NULL AND round(p_expected_total_amount,2) IS DISTINCT FROM v_total THEN RAISE EXCEPTION 'Quote changed'; END IF;
  IF p_expected_upgrade_credit_amount IS NOT NULL AND round(p_expected_upgrade_credit_amount,2) IS DISTINCT FROM
    (v_quote->>'upgradeCreditAmount')::numeric+(v_quote->>'upgradeExtraCreditAmount')::numeric THEN RAISE EXCEPTION 'Quote changed'; END IF;
  IF p_expected_extension_seconds IS NOT NULL AND p_expected_extension_seconds IS DISTINCT FROM
    (v_quote->>'extendedSeconds')::bigint THEN RAISE EXCEPTION 'Quote changed'; END IF;
  INSERT INTO public.subscription_payment_requests(cafe_id,plan_id,requested_by,plan_name,base_amount_sar,
    discount_amount_sar,tax_amount_sar,amount_sar,duration_unit,duration_count,payment_method,branch_id,status,receipt_channel,
    platform_coupon_id,coupon_code_snapshot,annual_discount_amount_sar,coupon_discount_amount_sar,
    upgrade_credit_amount_sar,upgrade_credit_snapshot,upgrade_quoted_at,upgrade_extra_credit_amount_sar,upgrade_extension_seconds)
  VALUES(v_cafe_id,p_plan_id,auth.uid(),v_quote->>'planName',(v_quote->>'baseAmount')::numeric,
    (v_quote->>'annualDiscountAmount')::numeric+(v_quote->>'couponDiscountAmount')::numeric+(v_quote->>'upgradeCreditAmount')::numeric,round(v_total-v_total/1.15,2),v_total,
    'month',p_duration_months,'bank_transfer',NULL,CASE WHEN v_total=0 THEN 'pending_review' ELSE 'awaiting_receipt' END,'upload',(v_quote->>'couponId')::uuid,
    v_quote->>'couponCode',(v_quote->>'annualDiscountAmount')::numeric,(v_quote->>'couponDiscountAmount')::numeric,
    (v_quote->>'upgradeCreditAmount')::numeric,v_quote->'upgradeCredits',now(),
    (v_quote->>'upgradeExtraCreditAmount')::numeric,(v_quote->>'extendedSeconds')::bigint) RETURNING id INTO v_id;
  PERFORM public.write_audit_log(v_cafe_id,'create_bank_subscription_request','subscription_payment_requests',v_id,
    jsonb_build_object('plan_id',p_plan_id,'amount_sar',v_total,'duration_months',p_duration_months,'coupon_code',v_quote->>'couponCode','upgrade_credit_amount_sar',v_quote->'upgradeCreditAmount'));
  RETURN v_id;
END $function$;

CREATE OR REPLACE FUNCTION public.create_subscription_checkout_for_brand(p_cafe_id uuid, p_items jsonb, p_expected_total numeric)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
  SELECT id INTO v_cafe_id FROM public.cafes WHERE id = p_cafe_id AND (owner_user_id = auth.uid() OR public.subscription_maintenance_payer(p_cafe_id)) AND deleted_at IS NULL AND status IN ('active', 'published') FOR UPDATE;
  IF v_cafe_id IS NULL OR NOT (public.is_cafe_owner(v_cafe_id) OR public.subscription_maintenance_payer(v_cafe_id)) THEN RAISE EXCEPTION 'Forbidden'; END IF;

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
    v_quote := public.quote_bank_subscription_for_brand(p_cafe_id, v_item->>'planId', (v_item->>'months')::integer, NULL);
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

COMMIT;
