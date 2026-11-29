-- The WhatsApp agent finishes self-registered accounts. It reads which accounts wait for activation,
-- keeps what it sent to each owner and what the team asked for, and activates an account for the
-- owner's own sign-in phone. Activation does exactly what public.owner_signup_activation does for an
-- administrator: the owner may sign in and the three guide clips are queued.
-- Service role only. Nothing is contacted or activated by this migration itself.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

CREATE TABLE public.whatsapp_agent_signups (
  cafe_id uuid PRIMARY KEY REFERENCES public.cafes(id) ON DELETE CASCADE,
  chat_id text NOT NULL CHECK (chat_id ~ '^[1-9][0-9]{5,15}@c\.us$'),
  -- Messages the agent sent on its own before the owner answered: the first one and one reminder.
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 10),
  last_sent_at timestamptz,
  -- What the team wrote when it answered the registration notice.
  team_note text CHECK (team_note IS NULL OR length(team_note) <= 1000),
  -- The team asked for the owner to be contacted now, whatever the hour.
  urgent boolean NOT NULL DEFAULT false,
  -- The team asked the agent to leave this account alone: no message and no activation.
  hold boolean NOT NULL DEFAULT false,
  -- The user asked for this account to be activated without waiting for its owner's answer: in working
  -- hours the agent activates it, tells the owner and asks for what is missing.
  activate_first boolean NOT NULL DEFAULT false,
  gave_up_at timestamptz,
  activated_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.whatsapp_agent_signups ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.whatsapp_agent_signups FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.whatsapp_agent_signups TO service_role;
CREATE INDEX whatsapp_agent_signups_sent ON public.whatsapp_agent_signups (last_sent_at) WHERE last_sent_at IS NOT NULL;

-- The switch for the whole flow. On, as the user asked on 2026-11-30.
ALTER TABLE public.whatsapp_agent_settings ADD COLUMN signup_activation boolean NOT NULL DEFAULT true;

-- Self-registered accounts that still wait for activation, with what the agent needs to finish them.
CREATE FUNCTION public.agent_pending_signups(p_phone text DEFAULT NULL)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object(
      'cafeId', c.id, 'name', c.name, 'nameEn', c.name_en, 'slug', c.slug, 'category', c.business_category,
      'phone', u.phone, 'ownerName', s.owner_name, 'createdAt', c.created_at,
      'hasLogo', (s.logo_storage_path IS NOT NULL OR s.logo_url IS NOT NULL),
      'hasLocation', (
        EXISTS (SELECT 1 FROM public.branches b WHERE b.cafe_id = c.id AND b.deleted_at IS NULL AND b.lat IS NOT NULL AND b.lng IS NOT NULL)
        OR EXISTS (SELECT 1 FROM public.cafe_loyalty_experience x WHERE x.cafe_id = c.id AND x.branch_latitude IS NOT NULL AND x.branch_longitude IS NOT NULL)),
      'attempts', coalesce(g.attempts, 0), 'lastSentAt', g.last_sent_at, 'teamNote', g.team_note,
      'urgent', coalesce(g.urgent, false), 'hold', coalesce(g.hold, false),
      'activateFirst', coalesce(g.activate_first, false), 'gaveUpAt', g.gave_up_at
    ) ORDER BY c.created_at), '[]'::jsonb)
  FROM owner_onboarding_private.approvals a
  JOIN auth.users u ON u.id = a.owner_id AND u.deleted_at IS NULL AND u.phone ~ '^[1-9][0-9]{7,15}$'
  JOIN public.cafes c ON c.owner_user_id = a.owner_id
  LEFT JOIN public.cafe_settings s ON s.cafe_id = c.id
  LEFT JOIN public.whatsapp_agent_signups g ON g.cafe_id = c.id
  WHERE a.activated_at IS NULL AND c.deleted_at IS NULL AND c.status IN ('active', 'published')
    AND (p_phone IS NULL OR u.phone = p_phone)
    AND NOT EXISTS (SELECT 1 FROM public.brand_account_cancellations x WHERE x.cafe_id = c.id)
$$;
REVOKE ALL ON FUNCTION public.agent_pending_signups(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.agent_pending_signups(text) TO service_role;

-- Activates a self-registered account, only for the phone its owner signs in with.
-- 'activated' when this call activated it, 'active' when it already was, 'existing' when the account
-- never waited for activation.
CREATE FUNCTION public.agent_activate_signup(p_cafe uuid, p_phone text)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE approval owner_onboarding_private.approvals; brand public.cafes;
BEGIN
  SELECT c.* INTO brand FROM public.cafes c JOIN auth.users u ON u.id = c.owner_user_id
  WHERE c.id = p_cafe AND p_phone ~ '^[1-9][0-9]{7,15}$' AND u.phone = p_phone AND u.deleted_at IS NULL
  FOR SHARE OF c;
  IF NOT FOUND THEN RAISE EXCEPTION 'AGENT_NOT_OWNER' USING ERRCODE = '42501'; END IF;
  SELECT * INTO approval FROM owner_onboarding_private.approvals WHERE owner_id = brand.owner_user_id FOR UPDATE;
  IF NOT FOUND THEN RETURN 'existing'; END IF;
  IF approval.activated_at IS NOT NULL THEN RETURN 'active'; END IF;
  IF EXISTS (SELECT 1 FROM public.whatsapp_agent_signups WHERE cafe_id = p_cafe AND hold) THEN
    RAISE EXCEPTION 'AGENT_SIGNUP_ON_HOLD' USING ERRCODE = '42501';
  END IF;
  IF brand.deleted_at IS NOT NULL OR brand.status NOT IN ('active', 'published')
    OR EXISTS (SELECT 1 FROM public.brand_account_cancellations WHERE cafe_id = p_cafe) THEN
    RAISE EXCEPTION 'brand_inactive';
  END IF;
  UPDATE auth.users SET banned_until = NULL
    WHERE id = approval.owner_id AND deleted_at IS NULL AND
      (banned_until IS NULL OR banned_until <= now() OR banned_until = '9999-12-30 00:00:00+00');
  IF NOT FOUND THEN RAISE EXCEPTION 'owner_unavailable'; END IF;
  UPDATE owner_onboarding_private.approvals SET activated_at = clock_timestamp()
    WHERE challenge_id = approval.challenge_id;
  INSERT INTO owner_guide_private.jobs (signup_challenge_id, welcome_receipt, phone, guide)
    SELECT approval.challenge_id, 'signup:' || approval.challenge_id, approval.phone, clip
    FROM unnest(ARRAY['setup', 'cashier', 'customer']) AS clip
    ON CONFLICT (welcome_receipt, guide) DO NOTHING;
  INSERT INTO public.whatsapp_agent_signups (cafe_id, chat_id, activated_at)
    VALUES (p_cafe, p_phone || '@c.us', now())
    ON CONFLICT (cafe_id) DO UPDATE SET activated_at = now(), updated_at = now();
  PERFORM whatsapp_agent_private.record(approval.owner_id, p_cafe, 'agent_signup_activated', 'cafes', '{}'::jsonb);
  RETURN 'activated';
END $$;
REVOKE ALL ON FUNCTION public.agent_activate_signup(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.agent_activate_signup(uuid, text) TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
