-- The agent's report in the super admin and the contact team's follow-up page (user's word of 2026-11-29).
--   whatsapp_agent_usage        one row per call the agent makes to Claude, with its cost
--   whatsapp_agent_settings     the credit the user loaded, the team's secret link (hash only) and member names
--   brand_follow_up_contacts    what a team member did with a brand, and an appointment the agent reminds about
--   whatsapp_agent_report()     every number of the report in one read
-- Service role only. Nothing here sends a message or changes an existing row.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

CREATE TABLE public.whatsapp_agent_usage (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  kind text NOT NULL CHECK (kind IN ('reply', 'short')),
  model text NOT NULL CHECK (length(model) BETWEEN 1 AND 80),
  input_tokens integer NOT NULL DEFAULT 0 CHECK (input_tokens >= 0),
  output_tokens integer NOT NULL DEFAULT 0 CHECK (output_tokens >= 0),
  cache_write_tokens integer NOT NULL DEFAULT 0 CHECK (cache_write_tokens >= 0),
  cache_read_tokens integer NOT NULL DEFAULT 0 CHECK (cache_read_tokens >= 0),
  -- NULL: the answering model has no price in the code's table, so the call is counted but not costed
  cost_usd numeric(12, 6) CHECK (cost_usd IS NULL OR cost_usd >= 0),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX whatsapp_agent_usage_time ON public.whatsapp_agent_usage (created_at DESC);

ALTER TABLE public.whatsapp_agent_settings
  -- The balance cannot be read from Anthropic with an ordinary key: the user enters what they loaded and when
  ADD COLUMN credit_usd numeric(12, 2) CHECK (credit_usd IS NULL OR credit_usd BETWEEN 0 AND 1000000),
  ADD COLUMN credit_from timestamptz,
  -- The contact team's link: only the SHA-256 of its token is kept
  ADD COLUMN team_link_hash text CHECK (team_link_hash IS NULL OR team_link_hash ~ '^[0-9a-f]{64}$'),
  ADD COLUMN team_link_created_at timestamptz,
  ADD COLUMN team_members text[] NOT NULL DEFAULT '{}' CHECK (cardinality(team_members) <= 40);

CREATE TABLE public.brand_follow_up_contacts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  cafe_id uuid NOT NULL REFERENCES public.cafes(id) ON DELETE CASCADE,
  member_name text NOT NULL CHECK (length(btrim(member_name)) BETWEEN 2 AND 60),
  channel text NOT NULL CHECK (channel IN ('call', 'whatsapp', 'visit', 'other')),
  result text NOT NULL CHECK (result IN ('no_answer', 'will_start', 'needs_help', 'needs_training', 'call_later', 'not_interested', 'wrong_number', 'other')),
  note text CHECK (note IS NULL OR length(note) <= 1000),
  appointment_at timestamptz,
  -- Set before the reminder is sent, so one appointment is never reminded twice
  reminder_sent_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX brand_follow_up_contacts_brand ON public.brand_follow_up_contacts (cafe_id, created_at DESC);
CREATE INDEX brand_follow_up_contacts_due ON public.brand_follow_up_contacts (appointment_at) WHERE appointment_at IS NOT NULL AND reminder_sent_at IS NULL;

ALTER TABLE public.whatsapp_agent_usage ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.brand_follow_up_contacts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.whatsapp_agent_usage, public.brand_follow_up_contacts FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.whatsapp_agent_usage, public.brand_follow_up_contacts TO service_role;

-- Every number comes from the platform's own records. An average divides by the days the agent has actually
-- been running inside the window, never by days before its first message.
CREATE FUNCTION public.whatsapp_agent_report()
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  WITH bounds AS (
    SELECT (date_trunc('day', now() AT TIME ZONE 'Asia/Riyadh') AT TIME ZONE 'Asia/Riyadh') AS today,
      (SELECT min(created_at) FROM public.whatsapp_agent_messages) AS first_message,
      (SELECT min(created_at) FROM public.whatsapp_agent_usage) AS first_usage,
      (SELECT credit_usd FROM public.whatsapp_agent_settings WHERE id) AS credit_usd,
      (SELECT credit_from FROM public.whatsapp_agent_settings WHERE id) AS credit_from
  ), windows AS (
    SELECT 'today' AS name, b.today AS since, 1::numeric AS days FROM bounds b
    UNION ALL SELECT 'week', now() - interval '7 days', 7 FROM bounds b
    UNION ALL SELECT 'month', now() - interval '30 days', 30 FROM bounds b
  ), traffic AS (
    SELECT w.name,
      -- Days the agent was live inside this window: at least a small part of one day
      greatest(least(w.days, extract(epoch FROM (now() - greatest(w.since, coalesce(b.first_message, now())))) / 86400.0), 0.04)::numeric AS days_live,
      count(*) FILTER (WHERE m.role = 'customer') AS incoming,
      count(*) FILTER (WHERE m.role = 'agent' AND m.kind <> 'outreach') AS replies,
      count(*) FILTER (WHERE m.role = 'agent' AND m.kind = 'outreach') AS follow_ups,
      count(*) FILTER (WHERE m.role = 'notice') AS escalations,
      count(*) FILTER (WHERE m.role = 'team') AS team_messages,
      count(DISTINCT m.chat_id) FILTER (WHERE m.role = 'customer') AS conversations
    FROM windows w CROSS JOIN bounds b
    LEFT JOIN public.whatsapp_agent_messages m ON m.created_at >= w.since
    GROUP BY w.name, w.days, w.since, b.first_message
  ), spend AS (
    SELECT w.name,
      greatest(least(w.days, extract(epoch FROM (now() - greatest(w.since, coalesce(b.first_usage, now())))) / 86400.0), 0.04)::numeric AS days_recorded,
      count(u.id) AS calls, coalesce(sum(u.cost_usd), 0) AS cost_usd, count(u.id) FILTER (WHERE u.cost_usd IS NULL) AS calls_without_price,
      coalesce(sum(u.input_tokens + u.cache_write_tokens + u.cache_read_tokens), 0) AS tokens_in, coalesce(sum(u.output_tokens), 0) AS tokens_out
    FROM windows w CROSS JOIN bounds b
    LEFT JOIN public.whatsapp_agent_usage u ON u.created_at >= w.since
    GROUP BY w.name, w.days, w.since, b.first_usage
  ), followed AS (
    SELECT o.cafe_id, o.chat_id, o.attempts, o.last_sent_at, o.opted_out, o.hold_until,
      (SELECT min(m.created_at) FROM public.whatsapp_agent_messages m WHERE m.chat_id = o.chat_id AND m.role = 'agent' AND m.kind = 'outreach') AS first_follow_up
    FROM public.whatsapp_agent_outreach o WHERE o.attempts > 0
  ), followed_state AS (
    SELECT f.*,
      (SELECT max(m.created_at) FROM public.whatsapp_agent_messages m
        WHERE m.chat_id = f.chat_id AND m.role = 'customer' AND m.created_at > coalesce(f.first_follow_up, f.last_sent_at)) AS replied_at,
      -- Activity after the first follow-up: a stamp or a redemption, a new loyalty card, or an order
      greatest(
        (SELECT max(e.occurred_at) FROM public.loyalty_activity_events e WHERE e.cafe_id = f.cafe_id AND e.outcome = 'success' AND e.kind IN ('stamp', 'redeem') AND e.occurred_at > coalesce(f.first_follow_up, f.last_sent_at)),
        (SELECT max(k.issued_at) FROM public.loyalty_cards k WHERE k.cafe_id = f.cafe_id AND k.issued_at > coalesce(f.first_follow_up, f.last_sent_at)),
        (SELECT max(r.created_at) FROM public.orders r WHERE r.cafe_id = f.cafe_id AND r.deleted_at IS NULL AND r.created_at > coalesce(f.first_follow_up, f.last_sent_at))
      ) AS active_at
    FROM followed f
  )
  SELECT jsonb_build_object(
    'generatedAt', now(),
    'firstMessageAt', (SELECT first_message FROM bounds),
    'firstUsageAt', (SELECT first_usage FROM bounds),
    'traffic', (SELECT jsonb_object_agg(name, jsonb_build_object('daysLive', round(days_live, 2), 'incoming', incoming, 'replies', replies, 'followUps', follow_ups,
      'escalations', escalations, 'teamMessages', team_messages, 'conversations', conversations)) FROM traffic),
    'spend', (SELECT jsonb_object_agg(name, jsonb_build_object('daysRecorded', round(days_recorded, 2), 'calls', calls, 'costUsd', cost_usd,
      'callsWithoutPrice', calls_without_price, 'tokensIn', tokens_in, 'tokensOut', tokens_out)) FROM spend),
    'credit', (SELECT jsonb_build_object('creditUsd', b.credit_usd, 'creditFrom', b.credit_from,
      'usedUsd', (SELECT coalesce(sum(u.cost_usd), 0) FROM public.whatsapp_agent_usage u WHERE b.credit_from IS NOT NULL AND u.created_at >= b.credit_from),
      'callsWithoutPrice', (SELECT count(*) FROM public.whatsapp_agent_usage u WHERE b.credit_from IS NOT NULL AND u.created_at >= b.credit_from AND u.cost_usd IS NULL)) FROM bounds b),
    'drafts', (SELECT jsonb_build_object('total', count(*), 'created', count(*) FILTER (WHERE status = 'created'), 'waiting', count(*) FILTER (WHERE status IN ('pending', 'approved', 'creating')),
      'rejected', count(*) FILTER (WHERE status = 'rejected'), 'failed', count(*) FILTER (WHERE status = 'failed'), 'expired', count(*) FILTER (WHERE status = 'expired'),
      'createdThisWeek', count(*) FILTER (WHERE status = 'created' AND updated_at > now() - interval '7 days')) FROM public.whatsapp_agent_drafts),
    'followUp', (SELECT jsonb_build_object('brands', count(*), 'messages', coalesce(sum(attempts), 0), 'replied', count(*) FILTER (WHERE replied_at IS NOT NULL),
      'becameActive', count(*) FILTER (WHERE active_at IS NOT NULL), 'optedOut', count(*) FILTER (WHERE opted_out)) FROM followed_state),
    'followed', (SELECT coalesce(jsonb_agg(jsonb_build_object('cafeId', cafe_id, 'attempts', attempts, 'firstFollowUpAt', first_follow_up, 'lastSentAt', last_sent_at,
      'repliedAt', replied_at, 'activeAt', active_at, 'optedOut', opted_out, 'holdUntil', hold_until) ORDER BY last_sent_at DESC NULLS LAST), '[]'::jsonb) FROM followed_state)
  );
$$;
REVOKE ALL ON FUNCTION public.whatsapp_agent_report() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.whatsapp_agent_report() TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
