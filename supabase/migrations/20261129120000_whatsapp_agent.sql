-- WhatsApp agent on Branda's primary number: conversations, the agent switch and
-- the forward address for the webhook that was configured before the agent.
-- Service role only. The agent stays off until enabled is set to true.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

CREATE TABLE public.whatsapp_agent_settings (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  enabled boolean NOT NULL DEFAULT false,
  forward_url text CHECK (forward_url IS NULL OR forward_url ~ '^https://[^\s]+$'),
  forward_types text[] NOT NULL DEFAULT ARRAY['outgoingMessageStatus','outgoingAPIMessageReceived','stateInstanceChanged'],
  pause_hours integer NOT NULL DEFAULT 12 CHECK (pause_hours BETWEEN 1 AND 168),
  -- While not empty the agent answers only these chats (trial before opening to everyone).
  only_chats text[] NOT NULL DEFAULT '{}',
  updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO public.whatsapp_agent_settings (id) VALUES (true);

CREATE TABLE public.whatsapp_agent_chats (
  chat_id text PRIMARY KEY CHECK (chat_id ~ '^[1-9][0-9]{5,15}@c\.us$'),
  country text CHECK (country IS NULL OR country ~ '^[A-Z]{2}$'),
  customer_name text CHECK (customer_name IS NULL OR length(customer_name) <= 120),
  paused_until timestamptz,
  escalated_at timestamptz,
  last_in_at timestamptz,
  last_reply_at timestamptz,
  lock_until timestamptz,
  lock_token uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.whatsapp_agent_messages (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  chat_id text NOT NULL REFERENCES public.whatsapp_agent_chats(chat_id) ON DELETE CASCADE,
  provider_id text UNIQUE CHECK (provider_id IS NULL OR length(provider_id) <= 200),
  role text NOT NULL CHECK (role IN ('customer', 'agent', 'team', 'notice')),
  kind text NOT NULL CHECK (length(kind) <= 40),
  body text CHECK (body IS NULL OR length(body) <= 8000),
  media_url text CHECK (media_url IS NULL OR length(media_url) <= 2000),
  media_mime text CHECK (media_mime IS NULL OR length(media_mime) <= 120),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX whatsapp_agent_messages_chat_time ON public.whatsapp_agent_messages (chat_id, created_at DESC);
CREATE INDEX whatsapp_agent_chats_pending ON public.whatsapp_agent_chats (last_in_at) WHERE last_in_at IS NOT NULL;

ALTER TABLE public.whatsapp_agent_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.whatsapp_agent_chats ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.whatsapp_agent_messages ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.whatsapp_agent_settings, public.whatsapp_agent_chats, public.whatsapp_agent_messages FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.whatsapp_agent_settings, public.whatsapp_agent_chats, public.whatsapp_agent_messages TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
