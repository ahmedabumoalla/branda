-- WhatsApp agent, second step (user's word of 2026-11-29):
-- 1. Account drafts the agent prepares from a customer's free month request. Nothing is
--    created before an administrator approves on WhatsApp or in the admin panel.
-- 2. Gentle follow-up of brands idle for 72 hours, off until switched on.
-- 3. One admin monitoring read of every brand: activity, setup, delivery, subscription.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

ALTER TABLE public.whatsapp_agent_settings
  ADD COLUMN outreach_enabled boolean NOT NULL DEFAULT false,
  ADD COLUMN outreach_hourly integer NOT NULL DEFAULT 4 CHECK (outreach_hourly BETWEEN 1 AND 30);

CREATE TABLE public.whatsapp_agent_drafts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  chat_id text NOT NULL REFERENCES public.whatsapp_agent_chats(chat_id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','creating','created','rejected','failed','expired')),
  brand_name text NOT NULL CHECK (length(brand_name) BETWEEN 2 AND 120),
  brand_name_en text CHECK (brand_name_en IS NULL OR length(brand_name_en) <= 120),
  category text CHECK (category IS NULL OR category ~ '^[a-z_]{2,40}$'),
  category_hint text CHECK (category_hint IS NULL OR length(category_hint) <= 200),
  phone text NOT NULL CHECK (phone ~ '^[1-9][0-9]{5,15}$'),
  phone_country text CHECK (phone_country IS NULL OR phone_country ~ '^[A-Z]{2}$'),
  owner_name text CHECK (owner_name IS NULL OR length(owner_name) <= 120),
  location text CHECK (location IS NULL OR length(location) <= 1000),
  logo_source_url text CHECK (logo_source_url IS NULL OR length(logo_source_url) <= 2000),
  logo_path text CHECK (logo_path IS NULL OR logo_path ~ '^agent-drafts/[0-9a-f-]{36}\.webp$'),
  palette jsonb,
  notice_provider_id text CHECK (notice_provider_id IS NULL OR length(notice_provider_id) <= 200),
  cafe_id uuid REFERENCES public.cafes(id) ON DELETE SET NULL,
  error text CHECK (error IS NULL OR length(error) <= 500),
  decided_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  decided_via text CHECK (decided_via IS NULL OR decided_via IN ('whatsapp','admin')),
  decided_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL DEFAULT now() + interval '24 hours'
);
CREATE INDEX whatsapp_agent_drafts_open ON public.whatsapp_agent_drafts (status, created_at DESC);
CREATE UNIQUE INDEX whatsapp_agent_drafts_one_open_per_chat ON public.whatsapp_agent_drafts (chat_id) WHERE status IN ('pending','approved','creating');

CREATE TABLE public.whatsapp_agent_outreach (
  cafe_id uuid PRIMARY KEY REFERENCES public.cafes(id) ON DELETE CASCADE,
  chat_id text,
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 10),
  last_sent_at timestamptz,
  opted_out boolean NOT NULL DEFAULT false,
  -- The team already spoke to this brand: no follow-up before this time.
  hold_until timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX whatsapp_agent_outreach_sent ON public.whatsapp_agent_outreach (last_sent_at DESC);

ALTER TABLE public.whatsapp_agent_drafts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.whatsapp_agent_outreach ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.whatsapp_agent_drafts, public.whatsapp_agent_outreach FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.whatsapp_agent_drafts, public.whatsapp_agent_outreach TO service_role;

-- The agent saves a prepared logo for a brand it created. Same rules as the owner settings save:
-- the file must already be in this brand's folder of cafe-logos and the palette must be three colours.
CREATE FUNCTION public.agent_apply_brand_logo(p_cafe uuid, p_path text, p_palette jsonb)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF p_cafe IS NULL OR p_path IS NULL OR split_part(p_path, '/', 1) <> p_cafe::text
    OR NOT EXISTS (SELECT 1 FROM storage.objects WHERE bucket_id = 'cafe-logos' AND name = p_path)
    OR jsonb_typeof(p_palette) <> 'object' OR NOT (p_palette ?& ARRAY['primary','secondary','text'])
    OR EXISTS (SELECT 1 FROM jsonb_each_text(p_palette) e WHERE e.key <> ALL (ARRAY['primary','secondary','text']) OR e.value !~ '^#[a-fA-F0-9]{6}$')
    OR NOT EXISTS (SELECT 1 FROM public.cafes WHERE id = p_cafe AND deleted_at IS NULL) THEN
    RAISE EXCEPTION 'INVALID_AGENT_LOGO' USING ERRCODE = '22023';
  END IF;
  UPDATE public.cafe_settings SET logo_storage_path = p_path, logo_url = NULL, updated_at = now() WHERE cafe_id = p_cafe;
  INSERT INTO public.cafe_custom_identity (cafe_id, logo_storage_path, logo_url, palette)
  VALUES (p_cafe, p_path, NULL, p_palette || jsonb_build_object('autoLogo', true))
  ON CONFLICT (cafe_id) DO UPDATE SET logo_storage_path = excluded.logo_storage_path, logo_url = NULL,
    palette = coalesce(public.cafe_custom_identity.palette, '{}'::jsonb) || excluded.palette;
  RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.agent_apply_brand_logo(uuid, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.agent_apply_brand_logo(uuid, text, jsonb) TO service_role;

-- One row per brand: activity, setup, delivery, subscription. Read-only. The service role reads it for the
-- agent follow-up; administrators read it through admin_brand_monitor below.
CREATE FUNCTION public.agent_brand_monitor_rows()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE result jsonb;
BEGIN

  WITH c AS (
    SELECT id, name, slug, business_category, status, phone_country, created_at, owner_user_id
    FROM public.cafes WHERE deleted_at IS NULL
  ), act AS (
    SELECT cafe_id,
      count(*) FILTER (WHERE kind = 'stamp' AND occurred_at > now() - interval '24 hours') AS stamps24,
      count(*) FILTER (WHERE kind = 'redeem' AND occurred_at > now() - interval '24 hours') AS redeems24,
      count(*) FILTER (WHERE kind = 'stamp' AND occurred_at > now() - interval '7 days') AS stamps7,
      max(occurred_at) AS last_loyalty
    FROM public.loyalty_activity_events
    WHERE outcome = 'success' AND kind IN ('stamp', 'redeem') AND occurred_at > now() - interval '90 days'
    GROUP BY cafe_id
  ), cards AS (
    SELECT cafe_id, count(*) AS total, count(*) FILTER (WHERE issued_at > now() - interval '24 hours') AS new24, max(issued_at) AS last_issued
    FROM public.loyalty_cards GROUP BY cafe_id
  ), ord AS (
    SELECT cafe_id, count(*) FILTER (WHERE created_at > now() - interval '24 hours') AS n24, max(created_at) AS last_order
    FROM public.orders WHERE deleted_at IS NULL AND created_at > now() - interval '90 days' GROUP BY cafe_id
  ), ev AS (
    SELECT e.cafe_id,
      max(e.created_at) FILTER (WHERE e.event_type = 'brand_login' AND p.role IS DISTINCT FROM 'platform_admin') AS last_owner_login,
      max(e.created_at) FILTER (WHERE e.event_type = 'cashier_login') AS last_cashier_login
    FROM public.cafe_operation_events e LEFT JOIN public.profiles p ON p.id = e.actor_id
    WHERE e.event_type IN ('brand_login', 'cashier_login') AND e.created_at > now() - interval '90 days'
    GROUP BY e.cafe_id
  ), staff AS (
    SELECT cafe_id, count(*) FILTER (WHERE active AND owner_user_id IS NULL) AS n FROM public.cafe_cashiers GROUP BY cafe_id
  ), acc AS (
    SELECT cafe_id,
      CASE WHEN pending_edit IS NOT NULL THEN 'editing'
           WHEN state = 'sending' AND attempt_started_at < now() - interval '2 minutes' THEN 'uncertain'
           ELSE state END AS state,
      sent_at
    FROM brand_onboarding_private.accounts
  ), sub AS (
    SELECT DISTINCT ON (cafe_id) cafe_id, status::text AS status, started_at, expires_at, activation_source, plan_name_snapshot
    FROM public.subscriptions
    ORDER BY cafe_id,
      (status::text IN ('active', 'trialing') AND (started_at IS NULL OR started_at <= now()) AND (expires_at IS NULL OR expires_at > now())) DESC,
      created_at DESC
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object(
      'id', c.id, 'name', c.name, 'slug', c.slug, 'category', c.business_category, 'status', c.status,
      'country', c.phone_country, 'createdAt', c.created_at,
      'ownerPhone', nullif(regexp_replace(coalesce(s.owner_phone, ''), '[^0-9]', '', 'g'), ''),
      'ownerName', s.owner_name,
      'hasLogo', (s.logo_storage_path IS NOT NULL OR s.logo_url IS NOT NULL OR ci.logo_storage_path IS NOT NULL OR ci.logo_url IS NOT NULL),
      'signupPending', (ap.owner_id IS NOT NULL AND ap.activated_at IS NULL),
      'delivery', acc.state, 'deliveredAt', acc.sent_at,
      'selfSignup', (sub.activation_source = 'verified_owner_signup'),
      'ownerLastLogin', greatest(ev.last_owner_login, u.last_sign_in_at),
      'cashierLastLogin', ev.last_cashier_login,
      'staff', coalesce(staff.n, 0),
      'loyaltyEnabled', coalesce(lp.enabled, false),
      'rewardSet', (lp.cafe_id IS NOT NULL AND lp.updated_at > lp.created_at + interval '2 minutes'),
      'cards', coalesce(cards.total, 0), 'newCards24', coalesce(cards.new24, 0),
      'stamps24', coalesce(act.stamps24, 0), 'redeems24', coalesce(act.redeems24, 0), 'stamps7', coalesce(act.stamps7, 0),
      'orders24', coalesce(ord.n24, 0),
      'lastActivity', greatest(act.last_loyalty, cards.last_issued, ord.last_order, ev.last_cashier_login),
      'lastUsage', greatest(act.last_loyalty, cards.last_issued, ord.last_order),
      'subStatus', sub.status, 'subStarted', sub.started_at, 'subExpires', sub.expires_at, 'plan', sub.plan_name_snapshot,
      'outreachAttempts', coalesce(o.attempts, 0), 'outreachLast', o.last_sent_at, 'outreachOptedOut', coalesce(o.opted_out, false), 'outreachHold', o.hold_until
    ) ORDER BY c.created_at DESC), '[]'::jsonb)
  INTO result
  FROM c
  LEFT JOIN public.cafe_settings s ON s.cafe_id = c.id
  LEFT JOIN public.cafe_custom_identity ci ON ci.cafe_id = c.id
  LEFT JOIN owner_onboarding_private.approvals ap ON ap.owner_id = c.owner_user_id
  LEFT JOIN acc ON acc.cafe_id = c.id
  LEFT JOIN sub ON sub.cafe_id = c.id
  LEFT JOIN ev ON ev.cafe_id = c.id
  LEFT JOIN auth.users u ON u.id = c.owner_user_id
  LEFT JOIN staff ON staff.cafe_id = c.id
  LEFT JOIN public.cafe_loyalty_programs lp ON lp.cafe_id = c.id
  LEFT JOIN cards ON cards.cafe_id = c.id
  LEFT JOIN act ON act.cafe_id = c.id
  LEFT JOIN ord ON ord.cafe_id = c.id
  LEFT JOIN public.whatsapp_agent_outreach o ON o.cafe_id = c.id;
  RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.agent_brand_monitor_rows() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.agent_brand_monitor_rows() TO service_role;

CREATE FUNCTION public.admin_brand_monitor()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = auth.uid() AND p.role = 'platform_admin' AND p.status = 'active') THEN
    RAISE EXCEPTION 'ADMIN_ONLY' USING ERRCODE = '42501';
  END IF;
  RETURN public.agent_brand_monitor_rows();
END $$;
REVOKE ALL ON FUNCTION public.admin_brand_monitor() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_brand_monitor() TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
