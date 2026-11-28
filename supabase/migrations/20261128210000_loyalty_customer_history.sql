-- Owner and manager view of one loyalty customer's dated history: stamps, voids,
-- rewards earned and redeemed, and points earned and spent. Read-only, same
-- authorization and members-only rule as loyalty_customer_directory_detail.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

CREATE FUNCTION public.loyalty_customer_directory_history(p_cafe uuid, p_customer uuid, p_members_only boolean)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE result jsonb;
BEGIN
  IF NOT coalesce(brand_finance_private.loyalty_directory_authorized(p_cafe), false) THEN
    RAISE EXCEPTION 'LOYALTY_FORBIDDEN' USING ERRCODE = '42501';
  END IF;
  IF p_members_only IS NULL THEN RAISE EXCEPTION 'LOYALTY_INVALID_INPUT'; END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.customer_profiles p
    WHERE p.cafe_id = p_cafe AND p.id = p_customer
      AND (NOT p_members_only OR EXISTS (
        SELECT 1 FROM public.loyalty_cards c WHERE c.cafe_id = p.cafe_id AND c.customer_profile_id = p.id))
  ) THEN
    RAISE EXCEPTION 'LOYALTY_CUSTOMER_UNAVAILABLE';
  END IF;

  WITH cards AS (
    SELECT c.id, c.card_code, c.display_number FROM public.loyalty_cards c
    WHERE c.cafe_id = p_cafe AND c.customer_profile_id = p_customer
  ), entries AS (
    SELECT e.created_at AS at, e.event_type AS kind, e.stamps_added::numeric AS amount, e.stamps_after::numeric AS after_count,
      (e.event_type = 'stamp' AND EXISTS (
        SELECT 1 FROM public.loyalty_card_events v
        WHERE v.cafe_id = e.cafe_id AND v.card_id = e.card_id AND v.event_type = 'void'
          AND v.invoice_barcode = e.invoice_barcode AND v.created_at >= e.created_at)) AS voided,
      CASE WHEN e.event_type = 'redeem' THEN (
        SELECT i.reward_title FROM public.customer_reward_instances i
        WHERE i.cafe_id = e.cafe_id AND i.loyalty_card_id = e.card_id
          AND (i.reward_code = e.invoice_barcode OR e.invoice_barcode = 'POS-' || (i.metadata->>'financeDocumentNumber'))
        LIMIT 1) END AS title,
      cards.display_number AS card_number
    FROM public.loyalty_card_events e JOIN cards ON cards.id = e.card_id
    WHERE e.cafe_id = p_cafe
    UNION ALL
    SELECT i.issued_at, 'reward_earned', NULL, NULL, false, i.reward_title, cards.display_number
    FROM public.customer_reward_instances i JOIN cards ON cards.id = i.loyalty_card_id
    WHERE i.cafe_id = p_cafe AND i.source_type = 'loyalty' AND i.issued_at IS NOT NULL
    UNION ALL
    -- Redemptions recorded only on the reward itself (no matching redeem event)
    SELECT i.redeemed_at, 'reward_redeemed', NULL, NULL, false, i.reward_title, cards.display_number
    FROM public.customer_reward_instances i JOIN cards ON cards.id = i.loyalty_card_id
    WHERE i.cafe_id = p_cafe AND i.source_type = 'loyalty' AND i.status = 'redeemed' AND i.redeemed_at IS NOT NULL
      AND NOT EXISTS (
        SELECT 1 FROM public.loyalty_card_events e
        WHERE e.cafe_id = i.cafe_id AND e.card_id = i.loyalty_card_id AND e.event_type = 'redeem'
          AND (e.invoice_barcode = i.reward_code OR e.invoice_barcode = 'POS-' || (i.metadata->>'financeDocumentNumber')))
    UNION ALL
    SELECT s.created_at, CASE s.operation WHEN 'points' THEN 'points_added' ELSE 'points_spent' END,
      CASE s.operation WHEN 'points' THEN (s.result->>'pointsAdded')::numeric ELSE (s.result->>'pointsSpent')::numeric END,
      (s.result->>'pointsBalance')::numeric, false, s.result->>'rewardTitle', cards.display_number
    FROM public.loyalty_scan_requests s JOIN cards ON cards.card_code = s.target_code
    WHERE s.cafe_id = p_cafe AND s.operation IN ('points', 'spend_points') AND s.result @> '{"ok":true}'::jsonb
      AND s.result->>'status' IN ('points_added', 'points_redeemed')
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object('at', x.at, 'kind', x.kind, 'amount', x.amount, 'after', x.after_count,
      'voided', x.voided, 'title', x.title, 'card', x.card_number) ORDER BY x.at DESC), '[]'::jsonb)
  INTO result
  FROM (SELECT * FROM entries WHERE entries.at IS NOT NULL ORDER BY entries.at DESC LIMIT 200) x;
  RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.loyalty_customer_directory_history(uuid,uuid,boolean) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.loyalty_customer_directory_history(uuid,uuid,boolean) TO authenticated;
NOTIFY pgrst, 'reload schema';
COMMIT;
