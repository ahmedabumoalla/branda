BEGIN;
SET LOCAL lock_timeout='5s';

-- The primary number was linked again at about 00:17 on 2026-12-02, Riyadh time, and was logged out by WhatsApp
-- about four minutes later, after one card link to a new customer (00:17:52) and three tutorial messages to
-- owners (00:20:23 to 00:20:25). It is the third time one of Branda's numbers stopped within minutes of first
-- messages with a link to people who had not written. The user's word of 2026-12-02, in the approval dialog that
-- named the database change and the publication: «أوقف الثلاثة كلها». So Branda's two numbers send no loyalty
-- card message at all until the user says otherwise: a number's total for its half of the day may now be zero,
-- and it is set to zero. The permit then closes every such job as limited without spending the shared send slot.
-- Stamps are unaffected, and a brand that sends from its own linked number is not counted and not limited.
-- To send again, on the user's word only:
--   UPDATE loyalty_read_private.card_link_schedule SET number_daily_limit = 12 WHERE singleton
ALTER TABLE loyalty_read_private.card_link_schedule
  DROP CONSTRAINT card_link_schedule_number_daily_limit_check,
  ADD CONSTRAINT card_link_schedule_number_daily_limit_check CHECK (number_daily_limit BETWEEN 0 AND 1000);
UPDATE loyalty_read_private.card_link_schedule SET number_daily_limit=0 WHERE singleton;
COMMIT;
