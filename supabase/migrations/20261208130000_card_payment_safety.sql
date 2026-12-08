-- 2026-12-08: card payment safety after the payment audit (no card payment had been made yet)
-- 1. card_payment_cafe: the brand a payment's request or checkout belongs to, so a test-key payment is approved only
--    for the accounts named for testing (lib/payments/card-settlement.ts)
-- 2. card_refunds_due: refunds the gateway refused once, retried by the renewal worker every five minutes
-- 3. A request whose saved-card renewal is being charged cannot be cancelled meanwhile
BEGIN;

CREATE OR REPLACE FUNCTION public.card_payment_cafe(p_request uuid, p_group uuid)
RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO '' AS $function$
  SELECT r.cafe_id FROM public.subscription_payment_requests r
  WHERE (p_request IS NOT NULL AND r.id = p_request) OR (p_request IS NULL AND p_group IS NOT NULL AND r.checkout_group = p_group)
  ORDER BY r.created_at, r.id LIMIT 1;
$function$;

CREATE OR REPLACE FUNCTION public.card_refunds_due(p_limit integer DEFAULT 5)
RETURNS SETOF text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO '' AS $function$
  SELECT p.provider_payment_id FROM subscription_card_private.payments p
  WHERE p.status = 'refund_needed' AND p.updated_at < now() - interval '2 minutes'
  ORDER BY p.updated_at LIMIT greatest(1, least(coalesce(p_limit, 5), 20));
$function$;

REVOKE ALL ON FUNCTION public.card_payment_cafe(uuid, uuid), public.card_refunds_due(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.card_payment_cafe(uuid, uuid), public.card_refunds_due(integer) TO service_role;

CREATE OR REPLACE FUNCTION public.owner_cancel_subscription_request(p_request_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE v_request public.subscription_payment_requests%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Unauthorized'; END IF;
  SELECT * INTO v_request FROM public.subscription_payment_requests WHERE id = p_request_id FOR UPDATE;
  IF NOT FOUND OR NOT (public.is_cafe_owner(v_request.cafe_id) OR public.is_platform_admin()) THEN RAISE EXCEPTION 'Forbidden'; END IF;
  IF v_request.status <> 'awaiting_receipt' THEN RETURN false; END IF;
  -- The renewal worker is charging the saved card for this request right now: it is not the owner's to drop
  IF EXISTS (SELECT 1 FROM subscription_card_private.renewal_attempts WHERE request_id = p_request_id AND status = 'charging') THEN RETURN false; END IF;
  UPDATE public.subscription_payment_requests
    SET status = 'cancelled', admin_response = 'ألغاه المالك لاختيار باقة أخرى', updated_at = now()
    WHERE id = p_request_id;
  PERFORM public.write_audit_log(v_request.cafe_id, 'owner_cancel_subscription_request', 'subscription_payment_requests', p_request_id,
    jsonb_build_object('previous_status', v_request.status, 'plan_id', v_request.plan_id));
  RETURN true;
END;
$function$;

NOTIFY pgrst, 'reload schema';
COMMIT;
