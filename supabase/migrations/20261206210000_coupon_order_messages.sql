-- Coupon order messages (user's word of 2026-12-06, under «نفذ وعدل القاعدة وانشر التحديث ل مستر فيش»):
-- the brand's switch for WhatsApp messages about coupon orders from its own linked number, the facts a message
-- needs once a request is answered, and the latest answer on the card summary so the wallet pass tells the
-- customer on the lock screen. Off by default; service role only.
CREATE TABLE coupon_private.brand_settings (
  cafe_id uuid PRIMARY KEY REFERENCES public.cafes(id) ON DELETE CASCADE,
  whatsapp_orders boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE coupon_private.brand_settings ENABLE ROW LEVEL SECURITY;

CREATE FUNCTION public.coupon_whatsapp_orders(p_cafe uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT coalesce((SELECT whatsapp_orders FROM coupon_private.brand_settings WHERE cafe_id = p_cafe), false);
$$;

CREATE FUNCTION public.coupon_whatsapp_orders_save(p_cafe uuid, p_on boolean) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  INSERT INTO coupon_private.brand_settings (cafe_id, whatsapp_orders, updated_at) VALUES (p_cafe, coalesce(p_on, false), now())
  ON CONFLICT (cafe_id) DO UPDATE SET whatsapp_orders = EXCLUDED.whatsapp_orders, updated_at = now()
  RETURNING whatsapp_orders;
$$;

-- What a message about one answered request says, read after the answer is saved
CREATE FUNCTION public.coupon_request_notice(p_cafe uuid, p_redemption uuid) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT jsonb_build_object('status', r.status, 'itemName', r.item_name, 'cost', r.cost, 'source', r.source,
    'customerName', s.customer_name, 'customerPhone', s.customer_phone, 'packageName', s.package_name,
    'available', coupon_private.available(s.id), 'cardCode', c.card_code, 'token', s.access_token,
    'whatsapp', coalesce((SELECT b.whatsapp_orders FROM coupon_private.brand_settings b WHERE b.cafe_id = p_cafe), false))
  FROM coupon_private.redemptions r
  JOIN coupon_private.subscriptions s ON s.id = r.subscription_id
  JOIN public.loyalty_cards c ON c.id = s.card_id
  WHERE r.id = p_redemption AND r.cafe_id = p_cafe;
$$;

-- The card summary carries the latest answer to a request from the card, for two days, so the pass changes and
-- the customer is told on the lock screen
CREATE OR REPLACE FUNCTION public.coupon_card_summary(p_card uuid) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT CASE WHEN count(*) = 0 THEN NULL ELSE jsonb_build_object('available', sum(coupon_private.available(s.id)),
    'total', sum(s.coupons_total), 'packageName', (array_agg(s.package_name ORDER BY s.expires_at))[1],
    'expiresAt', min(s.expires_at), 'token', (array_agg(s.access_token ORDER BY s.created_at DESC))[1],
    'reply', (SELECT jsonb_build_object('id', r.id, 'status', r.status, 'itemName', r.item_name, 'at', r.decided_at)
      FROM coupon_private.redemptions r JOIN coupon_private.subscriptions rs ON rs.id = r.subscription_id
      WHERE rs.card_id = p_card AND r.source = 'remote' AND r.status IN ('confirmed', 'rejected')
        AND r.decided_at > now() - interval '2 days'
      ORDER BY r.decided_at DESC LIMIT 1)) END
  FROM coupon_private.subscriptions s WHERE s.card_id = p_card AND s.status = 'active' AND s.expires_at > now() AND s.coupons_used < s.coupons_total;
$$;

DO $grants$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['coupon_whatsapp_orders(uuid)', 'coupon_whatsapp_orders_save(uuid,boolean)', 'coupon_request_notice(uuid,uuid)', 'coupon_card_summary(uuid)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon, authenticated', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO service_role', f);
  END LOOP;
END $grants$;
REVOKE ALL ON coupon_private.brand_settings FROM PUBLIC, anon, authenticated;
