-- Subscription cancellation and refund requests (user's word of 2026-12-08).
-- The owner asks from «إدارة اشتراكك في برندة» only within 7 days of a payment. After that the request goes through
-- the team on WhatsApp, and a platform administrator in the brand's maintenance workspace may raise it on their behalf.
-- The administrator reviews every request in «طلبات الإلغاء والاسترجاع»: approval refunds the card payments at the
-- gateway (the server calls Moyasar between begin and finish) and cancels what they paid for. Rejection keeps the
-- subscription and the money as they are and gives back automatic renewal if the request had stopped it.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

CREATE TABLE subscription_card_private.cancellation_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  cafe_id uuid NOT NULL REFERENCES public.cafes(id) ON DELETE CASCADE,
  requested_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  requested_at timestamptz NOT NULL DEFAULT now(),
  on_behalf boolean NOT NULL DEFAULT false,
  within_window boolean NOT NULL,
  items jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(items) = 'array'),
  amount_sar numeric(10,2) NOT NULL DEFAULT 0 CHECK (amount_sar >= 0),
  auto_renew_was boolean NOT NULL DEFAULT false,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'processing', 'approved', 'rejected')),
  refund_status text CHECK (refund_status IN ('refunded', 'refund_needed', 'manual', 'mixed')),
  admin_note text CHECK (length(admin_note) <= 1000),
  reviewed_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  reviewed_at timestamptz,
  result jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX cancellation_requests_one_open ON subscription_card_private.cancellation_requests (cafe_id)
  WHERE status IN ('pending', 'processing');
CREATE INDEX cancellation_requests_status ON subscription_card_private.cancellation_requests (status, requested_at DESC);
CREATE INDEX cancellation_requests_cafe ON subscription_card_private.cancellation_requests (cafe_id, requested_at DESC);

-- What a cancellation refunds: the brand's paid requests of the last 7 days (card or bank transfer), not refunded
-- already. p_any_age: the latest payment whatever its age, for a request the team raises after the window
CREATE FUNCTION subscription_card_private.refundable_items(p_cafe_id uuid, p_any_age boolean)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO '' AS $$
  WITH paid AS (
    SELECT r.*, p.provider_payment_id, p.amount_halalas AS payment_halalas, p.brand AS card_brand, p.last_four, p.status AS payment_status
    FROM public.subscription_payment_requests r
    LEFT JOIN LATERAL (
      SELECT x.* FROM subscription_card_private.payments x
      WHERE x.cafe_id = r.cafe_id AND x.status IN ('paid', 'refund_needed')
        AND ((r.checkout_group IS NOT NULL AND x.checkout_group = r.checkout_group) OR (r.checkout_group IS NULL AND x.request_id = r.id))
      ORDER BY x.created_at DESC LIMIT 1
    ) p ON true
    WHERE r.cafe_id = p_cafe_id AND r.status = 'approved' AND r.amount_sar > 0 AND r.reviewed_at IS NOT NULL
      AND r.payment_method IN ('card_moyasar', 'bank_transfer')
      -- A card request counts only while its payment is still held
      AND (r.payment_method = 'bank_transfer' OR p.provider_payment_id IS NOT NULL)
      AND NOT EXISTS (SELECT 1 FROM subscription_card_private.cancellation_requests c
        WHERE c.cafe_id = r.cafe_id AND c.status = 'approved' AND c.items @> jsonb_build_array(jsonb_build_object('requestId', r.id::text)))
  ), chosen AS (
    SELECT * FROM paid
    WHERE CASE WHEN p_any_age THEN reviewed_at = (SELECT max(reviewed_at) FROM paid) ELSE reviewed_at >= now() - interval '7 days' END
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'requestId', id::text, 'planName', plan_name, 'durationCount', duration_count, 'durationUnit', duration_unit,
    'amount', amount_sar, 'method', payment_method, 'paidAt', reviewed_at, 'subscriptionId', approved_subscription_id,
    'paymentId', provider_payment_id, 'paymentHalalas', payment_halalas, 'cardBrand', coalesce(card_brand, ''), 'lastFour', coalesce(last_four, '')
  ) ORDER BY reviewed_at DESC, created_at, id), '[]'::jsonb) FROM chosen
$$;

-- The owner's request. Replaces the audit-only version: the request now waits in the administrator's list
CREATE OR REPLACE FUNCTION public.owner_request_subscription_cancellation(p_cafe_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $function$
DECLARE
  v_open subscription_card_private.cancellation_requests%ROWTYPE;
  v_admin boolean;
  v_items jsonb;
  v_within boolean := true;
  v_auto boolean := false;
  v_id uuid;
  v_amount numeric(10,2);
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Unauthorized'; END IF;
  IF p_cafe_id IS NULL OR NOT (public.is_cafe_owner(p_cafe_id) OR public.is_platform_admin()) THEN RAISE EXCEPTION 'Forbidden'; END IF;
  PERFORM 1 FROM public.cafes WHERE id = p_cafe_id AND deleted_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Forbidden'; END IF;
  v_admin := public.is_platform_admin() AND NOT public.is_cafe_owner(p_cafe_id);

  SELECT * INTO v_open FROM subscription_card_private.cancellation_requests WHERE cafe_id = p_cafe_id AND status IN ('pending', 'processing');
  IF FOUND THEN
    RETURN jsonb_build_object('id', v_open.id, 'requestedAt', v_open.requested_at, 'amount', v_open.amount_sar,
      'withinRefundWindow', v_open.within_window, 'renewalStopped', v_open.auto_renew_was, 'existing', true);
  END IF;

  v_items := subscription_card_private.refundable_items(p_cafe_id, false);
  IF jsonb_array_length(v_items) = 0 THEN
    -- After 7 days the owner contacts the team. The team may still raise it for the latest payment
    IF NOT v_admin THEN RAISE EXCEPTION 'refund_window_closed'; END IF;
    v_items := subscription_card_private.refundable_items(p_cafe_id, true);
    v_within := false;
    IF jsonb_array_length(v_items) = 0 THEN RAISE EXCEPTION 'nothing_to_refund'; END IF;
  ELSIF NOT v_admin AND EXISTS (SELECT 1 FROM subscription_card_private.cancellation_requests c WHERE c.cafe_id = p_cafe_id AND c.status = 'rejected'
      AND c.reviewed_at > (SELECT max((value->>'paidAt')::timestamptz) FROM jsonb_array_elements(v_items))) THEN
    -- The team already answered for these payments: a new request goes through WhatsApp
    RAISE EXCEPTION 'cancellation_rejected';
  END IF;
  SELECT coalesce(sum((value->>'amount')::numeric), 0) INTO v_amount FROM jsonb_array_elements(v_items);

  SELECT auto_renew INTO v_auto FROM subscription_card_private.cards WHERE cafe_id = p_cafe_id FOR UPDATE;
  v_auto := coalesce(v_auto, false);
  IF v_auto THEN
    UPDATE subscription_card_private.cards SET auto_renew = false, stopped_at = now(), updated_at = now() WHERE cafe_id = p_cafe_id;
    UPDATE subscription_card_private.renewal_attempts SET status = 'failed', message = 'cancellation requested', updated_at = now()
      WHERE cafe_id = p_cafe_id AND status = 'queued';
  END IF;

  INSERT INTO subscription_card_private.cancellation_requests (cafe_id, requested_by, on_behalf, within_window, items, amount_sar, auto_renew_was)
  VALUES (p_cafe_id, auth.uid(), v_admin, v_within, v_items, v_amount, v_auto)
  RETURNING id INTO v_id;

  PERFORM public.write_audit_log(p_cafe_id, 'owner_request_subscription_cancellation', 'cafes', p_cafe_id,
    jsonb_build_object('cancellation_id', v_id, 'amount_sar', v_amount, 'within_refund_window', v_within, 'on_behalf', v_admin, 'auto_renew_stopped', v_auto));
  RETURN jsonb_build_object('id', v_id, 'requestedAt', now(), 'amount', v_amount, 'withinRefundWindow', v_within,
    'renewalStopped', v_auto, 'existing', false);
END;
$function$;

-- What «إلغاء الاشتراك واسترجاع المبلغ» shows the owner: an open request, the latest decision, and whether a new request
-- can be raised (a payment of the last 7 days)
CREATE FUNCTION public.owner_subscription_cancellation_state(p_cafe_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO '' AS $function$
DECLARE
  v_items jsonb;
  v_open jsonb;
  v_last jsonb;
BEGIN
  IF auth.uid() IS NULL OR p_cafe_id IS NULL OR NOT (public.is_cafe_owner(p_cafe_id) OR public.is_platform_admin()) THEN RAISE EXCEPTION 'Forbidden'; END IF;
  v_items := subscription_card_private.refundable_items(p_cafe_id, false);
  SELECT jsonb_build_object('id', id, 'requestedAt', requested_at, 'amount', amount_sar, 'withinRefundWindow', within_window)
    INTO v_open FROM subscription_card_private.cancellation_requests WHERE cafe_id = p_cafe_id AND status IN ('pending', 'processing');
  SELECT jsonb_build_object('status', status, 'at', reviewed_at, 'note', admin_note, 'refundStatus', refund_status, 'amount', amount_sar)
    INTO v_last FROM subscription_card_private.cancellation_requests
    WHERE cafe_id = p_cafe_id AND status IN ('approved', 'rejected') AND reviewed_at > now() - interval '30 days'
    ORDER BY reviewed_at DESC LIMIT 1;
  RETURN jsonb_build_object(
    'open', v_open, 'last', v_last,
    'eligible', jsonb_array_length(v_items) > 0 AND NOT EXISTS (SELECT 1 FROM subscription_card_private.cancellation_requests c
      WHERE c.cafe_id = p_cafe_id AND c.status = 'rejected'
        AND c.reviewed_at > (SELECT max((value->>'paidAt')::timestamptz) FROM jsonb_array_elements(v_items))),
    'amount', (SELECT coalesce(sum((value->>'amount')::numeric), 0) FROM jsonb_array_elements(v_items)),
    'windowEndsAt', (SELECT max((value->>'paidAt')::timestamptz) + interval '7 days' FROM jsonb_array_elements(v_items))
  );
END;
$function$;

-- The administrator's list
CREATE FUNCTION public.admin_subscription_cancellations(p_filter text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO '' AS $function$
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_platform_admin() THEN RAISE EXCEPTION 'Forbidden'; END IF;
  IF p_filter IS NULL OR p_filter NOT IN ('open', 'approved', 'rejected', 'all') THEN RAISE EXCEPTION 'Invalid filter'; END IF;
  RETURN jsonb_build_object(
    'openCount', (SELECT count(*) FROM subscription_card_private.cancellation_requests WHERE status IN ('pending', 'processing')),
    'requests', coalesce((SELECT jsonb_agg(row ORDER BY (row->>'requestedAt')::timestamptz DESC) FROM (
      SELECT jsonb_build_object(
        'id', c.id, 'cafeId', c.cafe_id, 'cafeName', coalesce(f.name, ''), 'cafeSlug', coalesce(f.slug, ''),
        'ownerName', coalesce(s.owner_name, ''), 'ownerPhone', coalesce(s.owner_phone, ''), 'ownerEmail', coalesce(s.owner_email, ''),
        'requestedAt', c.requested_at, 'onBehalf', c.on_behalf, 'withinWindow', c.within_window, 'items', c.items, 'amount', c.amount_sar,
        'status', c.status, 'refundStatus', c.refund_status, 'adminNote', c.admin_note, 'reviewedAt', c.reviewed_at, 'result', c.result,
        'paymentStates', coalesce((SELECT jsonb_object_agg(p.provider_payment_id, p.status) FROM subscription_card_private.payments p
          WHERE p.provider_payment_id IN (SELECT value->>'paymentId' FROM jsonb_array_elements(c.items) WHERE value->>'paymentId' IS NOT NULL)), '{}'::jsonb)
      ) AS row
      FROM subscription_card_private.cancellation_requests c
      JOIN public.cafes f ON f.id = c.cafe_id
      LEFT JOIN public.cafe_settings s ON s.cafe_id = c.cafe_id
      WHERE CASE p_filter WHEN 'open' THEN c.status IN ('pending', 'processing') WHEN 'all' THEN true ELSE c.status = p_filter END
      ORDER BY c.requested_at DESC LIMIT 100
    ) x), '[]'::jsonb)
  );
END;
$function$;

-- Approval, step one: the request is held for this refund and the card payments to send back are returned.
-- Repeating it after a lost answer or a refused refund returns the same payments
CREATE FUNCTION public.admin_begin_cancellation_refund(p_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $function$
DECLARE
  v_row subscription_card_private.cancellation_requests%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_platform_admin() THEN RAISE EXCEPTION 'Forbidden'; END IF;
  SELECT * INTO v_row FROM subscription_card_private.cancellation_requests WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'cancellation_missing'; END IF;
  IF v_row.status NOT IN ('pending', 'processing') THEN RAISE EXCEPTION 'cancellation_closed'; END IF;
  UPDATE subscription_card_private.cancellation_requests SET status = 'processing', reviewed_by = auth.uid(), updated_at = now() WHERE id = p_id;
  RETURN jsonb_build_object('cafeId', v_row.cafe_id, 'payments', coalesce((
    SELECT jsonb_agg(jsonb_build_object('paymentId', p.provider_payment_id, 'amountHalalas', p.amount_halalas, 'status', p.status))
    FROM subscription_card_private.payments p
    WHERE p.cafe_id = v_row.cafe_id
      AND p.provider_payment_id IN (SELECT DISTINCT value->>'paymentId' FROM jsonb_array_elements(v_row.items) WHERE value->>'method' = 'card_moyasar')
  ), '[]'::jsonb));
END;
$function$;

-- Approval, step two, after the gateway answered for each card payment. Nothing is cancelled until every card payment
-- is back: a refused refund leaves the request open for another try, and the subscription as it is
CREATE FUNCTION public.admin_finish_cancellation_refund(p_id uuid, p_results jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $function$
DECLARE
  v_row subscription_card_private.cancellation_requests%ROWTYPE;
  v_result jsonb;
  v_waiting int;
  v_cards int;
  v_banks int;
  v_subs uuid[];
  v_requests uuid[];
  v_back timestamptz;
  v_cancelled int := 0;
  v_restored int := 0;
  v_deadline text := 'unchanged';
  v_refund text;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_platform_admin() THEN RAISE EXCEPTION 'Forbidden'; END IF;
  IF p_results IS NULL OR jsonb_typeof(p_results) <> 'array' THEN RAISE EXCEPTION 'Invalid results'; END IF;
  SELECT * INTO v_row FROM subscription_card_private.cancellation_requests WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'cancellation_missing'; END IF;
  IF v_row.status <> 'processing' THEN RAISE EXCEPTION 'cancellation_closed'; END IF;

  FOR v_result IN SELECT value FROM jsonb_array_elements(p_results) LOOP
    IF v_result->>'status' NOT IN ('refunded', 'refund_needed') THEN RAISE EXCEPTION 'Invalid results'; END IF;
    UPDATE subscription_card_private.payments SET status = v_result->>'status',
      note = CASE WHEN v_result->>'status' = 'refunded' THEN 'cancellation approved' ELSE 'cancellation refund refused at the gateway' END, updated_at = now()
    WHERE cafe_id = v_row.cafe_id AND provider_payment_id = v_result->>'paymentId' AND status IN ('paid', 'refund_needed')
      AND provider_payment_id IN (SELECT value->>'paymentId' FROM jsonb_array_elements(v_row.items));
  END LOOP;

  SELECT count(*) INTO v_waiting FROM subscription_card_private.payments p
  WHERE p.cafe_id = v_row.cafe_id AND p.status IN ('paid', 'refund_needed')
    AND p.provider_payment_id IN (SELECT value->>'paymentId' FROM jsonb_array_elements(v_row.items) WHERE value->>'method' = 'card_moyasar');
  IF v_waiting > 0 THEN
    UPDATE subscription_card_private.cancellation_requests SET refund_status = 'refund_needed', updated_at = now() WHERE id = p_id;
    RETURN jsonb_build_object('done', false, 'waiting', v_waiting);
  END IF;

  SELECT count(*) FILTER (WHERE value->>'method' = 'card_moyasar'), count(*) FILTER (WHERE value->>'method' = 'bank_transfer'),
         array_agg((value->>'subscriptionId')::uuid) FILTER (WHERE value->>'subscriptionId' IS NOT NULL),
         array_agg((value->>'requestId')::uuid)
    INTO v_cards, v_banks, v_subs, v_requests FROM jsonb_array_elements(v_row.items);
  v_refund := CASE WHEN v_banks = 0 THEN 'refunded' WHEN v_cards = 0 THEN 'manual' ELSE 'mixed' END;

  -- Same lock order as every subscription change: brand, then its subscriptions by id
  PERFORM 1 FROM public.cafes WHERE id = v_row.cafe_id FOR UPDATE;
  PERFORM 1 FROM public.subscriptions WHERE cafe_id = v_row.cafe_id ORDER BY id FOR UPDATE;
  -- A renewal row starts at the old end date: that date is where the shared deadline goes back to
  SELECT min(started_at) FILTER (WHERE started_at > created_at + interval '1 minute') INTO v_back
    FROM public.subscriptions WHERE id = ANY(coalesce(v_subs, '{}')) AND cafe_id = v_row.cafe_id AND status IN ('active', 'trialing');
  UPDATE public.subscriptions SET status = 'cancelled', cancelled_at = now(), updated_at = now()
    WHERE id = ANY(coalesce(v_subs, '{}')) AND cafe_id = v_row.cafe_id AND status IN ('active', 'trialing');
  GET DIAGNOSTICS v_cancelled = ROW_COUNT;
  -- A refunded upgrade gives back the plans it replaced while their time lasts
  UPDATE public.subscriptions SET status = 'active', cancelled_at = NULL, upgraded_by_request_id = NULL, updated_at = now()
    WHERE cafe_id = v_row.cafe_id AND upgraded_by_request_id = ANY(coalesce(v_requests, '{}')) AND status = 'cancelled'
      AND (expires_at IS NULL OR expires_at > now());
  GET DIAGNOSTICS v_restored = ROW_COUNT;
  IF v_back IS NOT NULL THEN
    BEGIN
      UPDATE public.subscriptions SET expires_at = greatest(v_back, now()), updated_at = now()
      WHERE id = (SELECT s.id FROM public.subscriptions s JOIN public.platform_plans p ON p.id = s.plan_id AND p.active
                  WHERE s.cafe_id = v_row.cafe_id AND s.status IN ('active', 'trialing') AND s.activation_source IS DISTINCT FROM 'admin_prepared_trial'
                  ORDER BY s.created_at, s.id LIMIT 1)
        AND (expires_at IS NULL OR expires_at > greatest(v_back, now()));
      IF FOUND THEN v_deadline := to_char(greatest(v_back, now()) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'); END IF;
    EXCEPTION WHEN raise_exception THEN v_deadline := 'review';
    END;
  END IF;

  UPDATE subscription_card_private.cancellation_requests SET status = 'approved', refund_status = v_refund, reviewed_by = auth.uid(), reviewed_at = now(),
    result = jsonb_build_object('cancelledSubscriptions', v_cancelled, 'restoredSubscriptions', v_restored, 'deadline', v_deadline), updated_at = now()
  WHERE id = p_id;
  PERFORM public.write_audit_log(v_row.cafe_id, 'admin_approve_subscription_cancellation', 'cafes', v_row.cafe_id,
    jsonb_build_object('cancellation_id', p_id, 'amount_sar', v_row.amount_sar, 'refund_status', v_refund,
      'cancelled_subscriptions', v_cancelled, 'restored_subscriptions', v_restored, 'deadline', v_deadline));
  RETURN jsonb_build_object('done', true, 'refundStatus', v_refund, 'cancelledSubscriptions', v_cancelled, 'deadline', v_deadline);
END;
$function$;

-- Rejection: the subscription stays and nothing is refunded. Refused while any of its card payments was already sent back
CREATE FUNCTION public.admin_reject_subscription_cancellation(p_id uuid, p_note text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $function$
DECLARE
  v_row subscription_card_private.cancellation_requests%ROWTYPE;
  v_restored boolean := false;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_platform_admin() THEN RAISE EXCEPTION 'Forbidden'; END IF;
  IF length(p_note) > 1000 THEN RAISE EXCEPTION 'Invalid note'; END IF;
  SELECT * INTO v_row FROM subscription_card_private.cancellation_requests WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'cancellation_missing'; END IF;
  IF v_row.status NOT IN ('pending', 'processing') THEN RAISE EXCEPTION 'cancellation_closed'; END IF;
  IF EXISTS (SELECT 1 FROM subscription_card_private.payments p WHERE p.cafe_id = v_row.cafe_id AND p.status = 'refunded'
      AND p.note = 'cancellation approved'
      AND p.provider_payment_id IN (SELECT value->>'paymentId' FROM jsonb_array_elements(v_row.items))) THEN
    RAISE EXCEPTION 'refund_started';
  END IF;
  -- A refund the gateway refused is still held: the payment is paid again
  UPDATE subscription_card_private.payments SET status = 'paid', note = NULL, updated_at = now()
    WHERE cafe_id = v_row.cafe_id AND status = 'refund_needed' AND note = 'cancellation refund refused at the gateway'
      AND provider_payment_id IN (SELECT value->>'paymentId' FROM jsonb_array_elements(v_row.items));
  IF v_row.auto_renew_was THEN
    UPDATE subscription_card_private.cards SET auto_renew = true, stopped_at = NULL, failure_count = 0, updated_at = now() WHERE cafe_id = v_row.cafe_id;
    v_restored := FOUND;
  END IF;
  UPDATE subscription_card_private.cancellation_requests SET status = 'rejected', refund_status = NULL, admin_note = nullif(btrim(coalesce(p_note, '')), ''),
    reviewed_by = auth.uid(), reviewed_at = now(), result = jsonb_build_object('autoRenewRestored', v_restored), updated_at = now()
  WHERE id = p_id;
  PERFORM public.write_audit_log(v_row.cafe_id, 'admin_reject_subscription_cancellation', 'cafes', v_row.cafe_id,
    jsonb_build_object('cancellation_id', p_id, 'auto_renew_restored', v_restored));
  RETURN jsonb_build_object('rejected', true, 'autoRenewRestored', v_restored);
END;
$function$;

REVOKE ALL ON FUNCTION subscription_card_private.refundable_items(uuid, boolean) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.owner_subscription_cancellation_state(uuid), public.admin_subscription_cancellations(text),
  public.admin_begin_cancellation_refund(uuid), public.admin_finish_cancellation_refund(uuid, jsonb),
  public.admin_reject_subscription_cancellation(uuid, text) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.owner_subscription_cancellation_state(uuid), public.admin_subscription_cancellations(text),
  public.admin_begin_cancellation_refund(uuid), public.admin_finish_cancellation_refund(uuid, jsonb),
  public.admin_reject_subscription_cancellation(uuid, text) TO authenticated;

-- Requests raised today before this list existed were written to the audit log only: they wait in the list too
INSERT INTO subscription_card_private.cancellation_requests (cafe_id, requested_by, requested_at, on_behalf, within_window, items, amount_sar, auto_renew_was)
SELECT DISTINCT ON (a.cafe_id) a.cafe_id, a.actor_id, a.created_at, false, true,
  subscription_card_private.refundable_items(a.cafe_id, false),
  (SELECT coalesce(sum((value->>'amount')::numeric), 0) FROM jsonb_array_elements(subscription_card_private.refundable_items(a.cafe_id, false))),
  false
FROM public.audit_logs a
WHERE a.action = 'owner_request_subscription_cancellation' AND a.created_at > now() - interval '7 days'
  AND jsonb_array_length(subscription_card_private.refundable_items(a.cafe_id, false)) > 0
ORDER BY a.cafe_id, a.created_at DESC;

COMMIT;
