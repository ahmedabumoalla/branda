BEGIN;
SET LOCAL lock_timeout='5s';

-- The limit for each brand (migration 20261201020000) does not bound what one of Branda's numbers sends in all:
-- on 2026-12-01 nine brands sent 29 card messages from the notifications number, and the number was logged out
-- by WhatsApp five minutes after the last of four sent exactly five minutes apart. The primary number had stopped
-- the night before, minutes after two card messages to new customers. So each of Branda's two numbers gets a
-- total for its half of the day and a total for any one hour, beside the limit for each brand. The user's word of
-- 2026-12-01 for this: «بعد ما تخلص وتتاكد ان كل شي تمام انشر على الموقع وعدل القاعدة لو محتاج». The two values
-- are mine, chosen under what the notifications number carried without trouble (4 to 18 a day); the user changes
-- them with a word. A brand that sends from its own linked number is not counted and not limited.
ALTER TABLE loyalty_read_private.card_link_schedule
  ADD COLUMN number_daily_limit integer NOT NULL DEFAULT 12 CHECK (number_daily_limit BETWEEN 1 AND 1000),
  ADD COLUMN number_hourly_limit integer NOT NULL DEFAULT 2 CHECK (number_hourly_limit BETWEEN 1 AND 100);

CREATE INDEX card_link_jobs_sent_at_idx ON loyalty_read_private.card_link_jobs(finished_at)
  WHERE status IN ('queued','unknown');

-- Card messages that left from Branda's own numbers since a moment: the jobs of brands without a sender of their own.
CREATE FUNCTION loyalty_read_private.platform_card_links_sent(p_since timestamptz) RETURNS integer
LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT count(*)::integer FROM loyalty_read_private.card_link_jobs j
  WHERE j.status IN ('queued','unknown') AND j.finished_at >= p_since
    AND NOT public.card_links_require_private_sender(j.cafe_id)
$$;
REVOKE ALL ON FUNCTION loyalty_read_private.platform_card_links_sent(timestamptz) FROM PUBLIC,anon,authenticated,service_role;

-- The permit refuses for any of the three reasons in the same way: the job closes as limited and the shared
-- send slot is not spent. The primary number serves midnight to noon and the notifications number noon to
-- midnight, Riyadh time, so a number's day is its own half.
DO $patch$
DECLARE src text:=pg_get_functiondef('public.reserve_scheduled_card_link(text,uuid,uuid,text,text)'::regprocedure);
  anchor text:=$a$AND loyalty_read_private.card_links_sent_today(owner_id)>=gate.brand_daily_limit THEN$a$;
BEGIN
  IF strpos(src,anchor)=0 OR strpos(src,'number_daily_limit')>0 OR strpos(src,$a$RETURN 'limit';$a$)=0 THEN
    RAISE EXCEPTION 'Unexpected scheduled card reservation';
  END IF;
  EXECUTE replace(src,anchor,$new$AND (loyalty_read_private.card_links_sent_today(owner_id)>=gate.brand_daily_limit
        OR loyalty_read_private.platform_card_links_sent(date_trunc('day', dispatch_time AT TIME ZONE 'Asia/Riyadh') AT TIME ZONE 'Asia/Riyadh'
          + CASE WHEN p_lane='notifications' THEN interval '12 hours' ELSE interval '0' END)>=gate.number_daily_limit
        OR loyalty_read_private.platform_card_links_sent(dispatch_time-interval '1 hour')>=gate.number_hourly_limit) THEN$new$);
END $patch$;
NOTIFY pgrst,'reload schema';
COMMIT;
