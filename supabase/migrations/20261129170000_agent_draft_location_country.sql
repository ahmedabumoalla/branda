-- The brand's country is confirmed from the customer's number and the shop's location together
-- (user's word of 2026-11-29). The draft keeps the country the location is in, next to the number's.
BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public.whatsapp_agent_drafts
  ADD COLUMN location_country text CHECK (location_country IS NULL OR location_country ~ '^[A-Z]{2}$');

NOTIFY pgrst, 'reload schema';
COMMIT;
