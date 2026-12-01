BEGIN;

-- Keep the monitor's card counts, account status and staff activity authoritative.
-- This projection is only consumed by the server after team-member authorization.
CREATE FUNCTION public.team_follow_up_brand_rows()
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  WITH monitor AS (
    SELECT item, (item->>'id')::uuid AS cafe_id
    FROM jsonb_array_elements(public.agent_brand_monitor_rows()) AS m(item)
  ), usage_history AS (
    SELECT cafe_id, max(occurred_at) AS last_at
    FROM public.loyalty_activity_events WHERE outcome = 'success' AND kind IN ('stamp', 'redeem')
    GROUP BY cafe_id
  ), order_history AS (
    SELECT cafe_id, max(created_at) AS last_at FROM public.orders WHERE deleted_at IS NULL GROUP BY cafe_id
  ), cashier_history AS (
    SELECT cafe_id, max(created_at) AS last_at FROM public.cafe_operation_events WHERE event_type = 'cashier_login' GROUP BY cafe_id
  )
  SELECT coalesce(jsonb_agg(m.item || jsonb_build_object(
    'customCategory', c.business_category_custom_name,
    'activatedAt', CASE WHEN a.owner_id IS NOT NULL THEN a.activated_at
                        ELSE coalesce(h.sent_at, sub.verified_start) END,
    'trialEndsAt', coalesce(sub.live_trial_end, CASE WHEN NOT coalesce(sub.has_current_paid, false) THEN sub.past_trial_end END),
    'lastActivityAt', greatest((m.item->>'lastActivity')::timestamptz, (m.item->>'ownerLastLogin')::timestamptz,
                               u.last_at, orders.last_at, cashiers.last_at),
    'followEnabled', coalesce(o.follow, settings.outreach_enabled, false),
    'hasReply', EXISTS (
      SELECT 1 FROM public.whatsapp_agent_messages reply
      WHERE o.attempts > 0 AND reply.chat_id = o.chat_id AND reply.role = 'customer'
        AND reply.created_at > coalesce((SELECT min(first_msg.created_at) FROM public.whatsapp_agent_messages first_msg
            WHERE first_msg.chat_id = o.chat_id AND first_msg.role = 'agent' AND first_msg.kind = 'outreach'), o.last_sent_at)
    ),
    'contacts', (SELECT coalesce(jsonb_agg(to_jsonb(r) ORDER BY r.created_at DESC, r.id), '[]'::jsonb)
      FROM (SELECT * FROM public.brand_follow_up_contacts WHERE cafe_id = c.id ORDER BY created_at DESC, id LIMIT 12) r),
    'appointments', (SELECT coalesce(jsonb_agg(to_jsonb(r) ORDER BY r.appointment_at, r.id), '[]'::jsonb)
      FROM (SELECT * FROM public.brand_follow_up_contacts WHERE cafe_id = c.id AND appointment_at > now()
            ORDER BY appointment_at, id LIMIT 30) r)
  )), '[]'::jsonb)
  FROM monitor m JOIN public.cafes c ON c.id = m.cafe_id AND c.deleted_at IS NULL
  LEFT JOIN owner_onboarding_private.approvals a ON a.owner_id = c.owner_user_id
  LEFT JOIN brand_onboarding_private.accounts h ON h.cafe_id = c.id
  LEFT JOIN public.whatsapp_agent_outreach o ON o.cafe_id = c.id
  LEFT JOIN public.whatsapp_agent_settings settings ON settings.id
  LEFT JOIN usage_history u ON u.cafe_id = c.id
  LEFT JOIN order_history orders ON orders.cafe_id = c.id
  LEFT JOIN cashier_history cashiers ON cashiers.cafe_id = c.id
  LEFT JOIN LATERAL (
    SELECT min(started_at) FILTER (WHERE activation_source = 'verified_owner_signup') AS verified_start,
      max(expires_at) FILTER (WHERE status = 'trialing' AND expires_at > now()) AS live_trial_end,
      max(expires_at) FILTER (WHERE expires_at <= now() AND
        (status = 'trialing' OR (status = 'expired' AND coalesce(activation_source, '') IN ('verified_owner_signup','admin_whatsapp_trial','default_trial')))) AS past_trial_end,
      bool_or(status = 'active' AND (expires_at IS NULL OR expires_at > now())) AS has_current_paid
    FROM public.subscriptions WHERE cafe_id = c.id AND (started_at IS NULL OR started_at <= now())
      AND activation_source IS DISTINCT FROM 'admin_prepared_trial'
  ) sub ON true
$$;
REVOKE ALL ON FUNCTION public.team_follow_up_brand_rows() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.team_follow_up_brand_rows() TO service_role;
COMMIT;
