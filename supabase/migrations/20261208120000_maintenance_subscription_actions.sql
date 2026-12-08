-- 2026-12-08: a platform administrator working inside a brand's maintenance workspace can drop the brand's unpaid
-- subscription request and record a subscription cancellation for the owner (the owner asked on WhatsApp). Before this
-- both answered «طلب غير صالح» in maintenance. Paying stays with the owner's own session. Every call is in the audit log
BEGIN;

CREATE OR REPLACE FUNCTION public.owner_cancel_subscription_checkout(p_group uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_cafe_id uuid;
  v_row record;
  v_count integer := 0;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Unauthorized'; END IF;
  SELECT cafe_id INTO v_cafe_id FROM public.subscription_payment_requests WHERE checkout_group = p_group ORDER BY created_at, id LIMIT 1;
  IF NOT FOUND OR NOT (public.is_cafe_owner(v_cafe_id) OR public.is_platform_admin()) THEN RAISE EXCEPTION 'Forbidden'; END IF;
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
  UPDATE public.subscription_payment_requests
    SET status = 'cancelled', admin_response = 'ألغاه المالك لاختيار باقة أخرى', updated_at = now()
    WHERE id = p_request_id;
  PERFORM public.write_audit_log(v_request.cafe_id, 'owner_cancel_subscription_request', 'subscription_payment_requests', p_request_id,
    jsonb_build_object('previous_status', v_request.status, 'plan_id', v_request.plan_id));
  RETURN true;
END;
$function$;

CREATE OR REPLACE FUNCTION public.owner_request_subscription_cancellation(p_cafe_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_paid_at timestamptz;
  v_request_id uuid;
  v_amount numeric;
  v_within boolean;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Unauthorized'; END IF;
  IF p_cafe_id IS NULL OR NOT (public.is_cafe_owner(p_cafe_id) OR public.is_platform_admin()) THEN RAISE EXCEPTION 'Forbidden'; END IF;
  SELECT r.id, coalesce(r.reviewed_at, r.updated_at), r.amount_sar INTO v_request_id, v_paid_at, v_amount
    FROM public.subscription_payment_requests r
    WHERE r.cafe_id = p_cafe_id AND r.status = 'approved'
    ORDER BY coalesce(r.reviewed_at, r.updated_at) DESC LIMIT 1;
  v_within := v_paid_at IS NOT NULL AND now() <= v_paid_at + interval '7 days';
  PERFORM public.write_audit_log(p_cafe_id, 'owner_request_subscription_cancellation', 'cafes', p_cafe_id,
    jsonb_build_object('last_paid_request_id', v_request_id, 'last_paid_at', v_paid_at, 'amount_sar', v_amount, 'within_refund_window', v_within));
  RETURN jsonb_build_object('requestedAt', now(), 'lastPaidAt', v_paid_at, 'withinRefundWindow', v_within);
END;
$function$;

COMMIT;
