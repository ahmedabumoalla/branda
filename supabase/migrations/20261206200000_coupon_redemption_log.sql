-- The brand's coupon redemption log (user's word of 2026-12-06, covered by «نفذ وعدل القاعدة وانشر التحديث ل مستر فيش»):
-- every given, asked, rejected or cancelled meal of the brand, newest first. Read only, service role only;
-- the server checks the owner before calling it.
CREATE FUNCTION public.coupon_redemption_log(p_cafe uuid, p_limit integer DEFAULT 300)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT coalesce(jsonb_agg(entry ORDER BY (entry->>'at') DESC), '[]'::jsonb) FROM (
    SELECT jsonb_build_object(
      'id', r.id, 'at', r.created_at, 'decidedAt', r.decided_at, 'itemName', r.item_name, 'cost', r.cost,
      'source', r.source, 'status', r.status, 'actorName', r.actor_name, 'actorKind', r.actor_kind,
      'customerName', s.customer_name, 'customerPhone', s.customer_phone, 'packageName', s.package_name) AS entry
    FROM coupon_private.redemptions r JOIN coupon_private.subscriptions s ON s.id = r.subscription_id
    WHERE r.cafe_id = p_cafe
    ORDER BY r.created_at DESC
    LIMIT least(greatest(coalesce(p_limit, 300), 1), 1000)
  ) rows;
$$;
REVOKE ALL ON FUNCTION public.coupon_redemption_log(uuid, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.coupon_redemption_log(uuid, integer) TO service_role;
