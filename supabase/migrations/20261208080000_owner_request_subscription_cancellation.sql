-- The owner asks to cancel the brand's Branda subscription from «إدارة اشتراكك في برندة» (user's word 2026-12-08).
-- The request is recorded with its time, and whether it falls within 7 days of the latest paid request, which is the
-- refund window. Nothing is refunded here: the team reviews the request on WhatsApp and refunds from Moyasar.
-- The caller stops automatic renewal separately (subscription_card_set_auto_renew)
CREATE OR REPLACE FUNCTION public.owner_request_subscription_cancellation(p_cafe_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_paid_at timestamptz;
  v_request_id uuid;
  v_amount numeric;
  v_within boolean;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Unauthorized'; END IF;
  IF p_cafe_id IS NULL OR NOT public.is_cafe_owner(p_cafe_id) THEN RAISE EXCEPTION 'Forbidden'; END IF;
  SELECT r.id, coalesce(r.reviewed_at, r.updated_at), r.amount_sar INTO v_request_id, v_paid_at, v_amount
    FROM public.subscription_payment_requests r
    WHERE r.cafe_id = p_cafe_id AND r.status = 'approved'
    ORDER BY coalesce(r.reviewed_at, r.updated_at) DESC LIMIT 1;
  v_within := v_paid_at IS NOT NULL AND now() <= v_paid_at + interval '7 days';
  PERFORM public.write_audit_log(p_cafe_id, 'owner_request_subscription_cancellation', 'cafes', p_cafe_id,
    jsonb_build_object('last_paid_request_id', v_request_id, 'last_paid_at', v_paid_at, 'amount_sar', v_amount, 'within_refund_window', v_within));
  RETURN jsonb_build_object('requestedAt', now(), 'lastPaidAt', v_paid_at, 'withinRefundWindow', v_within);
END;
$$;

REVOKE ALL ON FUNCTION public.owner_request_subscription_cancellation(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.owner_request_subscription_cancellation(uuid) TO authenticated;
