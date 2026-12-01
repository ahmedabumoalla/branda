-- The WhatsApp agent answers on Branda's notifications number as well as on the primary number.
-- User's word of 2026-12-01, after the primary number was restricted and the agent stopped with it.
-- A chat is answered on the number its last message arrived on; before this column every chat was on the primary.
-- The notifications number's instance and the token its webhook carries are kept with the agent's settings, so a
-- webhook is proven without asking the provider. Service role only, as the tables already are.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

ALTER TABLE public.whatsapp_agent_chats
  ADD COLUMN line text NOT NULL DEFAULT 'primary' CHECK (line IN ('primary', 'notifications'));

ALTER TABLE public.whatsapp_agent_settings
  ADD COLUMN notifications_instance text CHECK (notifications_instance IS NULL OR notifications_instance ~ '^[0-9]{4,20}$'),
  ADD COLUMN notifications_webhook_token text CHECK (notifications_webhook_token IS NULL OR length(notifications_webhook_token) BETWEEN 32 AND 200);

NOTIFY pgrst, 'reload schema';
COMMIT;
