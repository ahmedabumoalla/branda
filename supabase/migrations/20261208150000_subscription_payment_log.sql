-- 2026-12-08, the owner's word: «إدارة اشتراكك في برندة» shows every card operation, the ones the bank refused too,
-- beside the receipts and invoices of the paid subscriptions. A refused payment was not recorded until now
BEGIN;

ALTER TABLE subscription_card_private.payments DROP CONSTRAINT payments_status_check;
ALTER TABLE subscription_card_private.payments ADD CONSTRAINT payments_status_check CHECK (status IN ('paid', 'refunded', 'refund_needed', 'failed'));
CREATE INDEX IF NOT EXISTS subscription_card_payments_cafe ON subscription_card_private.payments (cafe_id, created_at DESC);

-- A payment the bank refused, with the bank's words. It never pays anything and never overwrites another record
CREATE OR REPLACE FUNCTION public.record_card_payment_failure(p_payment jsonb)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $function$
DECLARE v_request uuid;
BEGIN
  IF p_payment IS NULL OR jsonb_typeof(p_payment) <> 'object' OR octet_length(p_payment::text) > 4000
     OR coalesce(p_payment->>'paymentId', '') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     OR coalesce(p_payment->>'amountHalalas', '') !~ '^[1-9][0-9]{0,11}$'
     OR coalesce(p_payment->>'requestId', '') !~ '^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})?$'
     OR coalesce(p_payment->>'checkoutGroup', '') !~ '^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})?$' THEN
    RAISE EXCEPTION 'Invalid card failure';
  END IF;
  v_request := coalesce(nullif(p_payment->>'requestId', '')::uuid,
    (SELECT r.id FROM public.subscription_payment_requests r WHERE r.checkout_group = nullif(p_payment->>'checkoutGroup', '')::uuid ORDER BY r.created_at, r.id LIMIT 1));
  INSERT INTO subscription_card_private.payments (provider_payment_id, request_id, checkout_group, cafe_id, kind, status, amount_halalas, currency, brand, last_four, note)
  SELECT p_payment->>'paymentId', r.id, nullif(p_payment->>'checkoutGroup', '')::uuid, r.cafe_id,
    CASE WHEN p_payment->>'kind' = 'renewal' THEN 'renewal' ELSE 'checkout' END, 'failed', (p_payment->>'amountHalalas')::bigint,
    upper(left(coalesce(p_payment->>'currency', 'SAR'), 3)), left(coalesce(p_payment->>'brand', ''), 20),
    coalesce(substring(p_payment->>'lastFour' from '^[0-9]{4}$'), ''), left(p_payment->>'note', 300)
  FROM public.subscription_payment_requests r WHERE r.id = v_request
  ON CONFLICT (provider_payment_id) DO NOTHING;
END;
$function$;

-- The owner's operations log: card payments of the brand, newest first. Owner, or a platform administrator in the
-- brand's maintenance workspace
CREATE OR REPLACE FUNCTION public.owner_subscription_payment_log(p_cafe_id uuid)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO '' AS $function$
BEGIN
  IF p_cafe_id IS NULL OR NOT (public.is_cafe_owner(p_cafe_id) OR public.is_platform_admin()) THEN RAISE EXCEPTION 'Forbidden'; END IF;
  RETURN coalesce((SELECT jsonb_agg(row ORDER BY (row->>'at') DESC) FROM (
    SELECT jsonb_build_object(
      'id', p.provider_payment_id, 'status', p.status, 'kind', p.kind, 'amount', p.amount_halalas / 100.0,
      'brand', p.brand, 'lastFour', p.last_four, 'note', p.note, 'at', p.created_at, 'requestId', p.request_id,
      'plans', coalesce((SELECT jsonb_agg(r.plan_name ORDER BY r.created_at, r.id) FROM public.subscription_payment_requests r
        WHERE (p.checkout_group IS NOT NULL AND r.checkout_group = p.checkout_group) OR (p.checkout_group IS NULL AND r.id = p.request_id)), '[]'::jsonb)
    ) AS row
    FROM subscription_card_private.payments p
    WHERE p.cafe_id = p_cafe_id
    ORDER BY p.created_at DESC LIMIT 60) q), '[]'::jsonb);
END;
$function$;

REVOKE ALL ON FUNCTION public.record_card_payment_failure(jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_card_payment_failure(jsonb) TO service_role;
REVOKE ALL ON FUNCTION public.owner_subscription_payment_log(uuid) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.owner_subscription_payment_log(uuid) TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
