-- The WhatsApp agent stores chats of username accounts (2026-12-04). Accounts with a username and a hidden number arrive as
-- "<digits>@lid"; the chat id check accepted only "<phone>@c.us", so those chats could not be stored or answered.
BEGIN;
ALTER TABLE public.whatsapp_agent_chats DROP CONSTRAINT whatsapp_agent_chats_chat_id_check;
ALTER TABLE public.whatsapp_agent_chats ADD CONSTRAINT whatsapp_agent_chats_chat_id_check
  CHECK (chat_id ~ '^([1-9][0-9]{5,15}@c\.us|[0-9]{6,25}@lid)$');
COMMIT;
