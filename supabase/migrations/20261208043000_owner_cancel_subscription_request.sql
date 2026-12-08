-- The owner drops a request still waiting for payment, to choose another plan or duration (user's word 2026-12-08).
-- Only the owner of the brand, only a request awaiting payment. A card payment made for it later finds the request
-- closed and is refunded by the settlement (REFUSALS in lib/payments/card-settlement.ts)
CREATE OR REPLACE FUNCTION public.owner_cancel_subscription_request(p_request_id uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_request public.subscription_payment_requests%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Unauthorized'; END IF;
  SELECT * INTO v_request FROM public.subscription_payment_requests WHERE id = p_request_id FOR UPDATE;
  IF NOT FOUND OR NOT public.is_cafe_owner(v_request.cafe_id) THEN RAISE EXCEPTION 'Forbidden'; END IF;
  IF v_request.status <> 'awaiting_receipt' THEN RETURN false; END IF;
  UPDATE public.subscription_payment_requests
    SET status = 'cancelled', admin_response = 'ألغاه المالك لاختيار باقة أخرى', updated_at = now()
    WHERE id = p_request_id;
  PERFORM public.write_audit_log(v_request.cafe_id, 'owner_cancel_subscription_request', 'subscription_payment_requests', p_request_id,
    jsonb_build_object('previous_status', v_request.status, 'plan_id', v_request.plan_id));
  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.owner_cancel_subscription_request(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.owner_cancel_subscription_request(uuid) TO authenticated;
