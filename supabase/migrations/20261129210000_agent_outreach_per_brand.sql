-- The team chooses which brands the agent follows up (user's word of 2026-11-29: «اختار العلامة وافعل لها
-- هي بالذات متابعة تلقائية او افعل للكل»). NULL follows the switch for all brands, true turns the follow-up
-- on for this brand alone, false keeps this brand out while the switch for all is on. Who is messaged and
-- how often stay as they were: only a brand idle for more than 72 hours, in daytime, spaced and capped.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

ALTER TABLE public.whatsapp_agent_outreach ADD COLUMN follow boolean;

NOTIFY pgrst, 'reload schema';
COMMIT;
