BEGIN;
SET LOCAL lock_timeout='5s';

-- User's word of 2026-12-01: every brand has a daily limit on the loyalty card messages that leave from
-- Branda's own numbers, so one busy brand cannot get the number restricted. A brand that sends from its
-- own linked number is not counted and not limited. One value for all brands, kept on the schedule row.
-- Seven a day is the number the user chose («7 بطاقات عشان ما يتقيد الرقم»).
ALTER TABLE loyalty_read_private.card_link_schedule
  ADD COLUMN brand_daily_limit integer NOT NULL DEFAULT 7 CHECK (brand_daily_limit BETWEEN 1 AND 1000);

-- A job that met the limit closes with its own state, so the brand's operations page can say why.
ALTER TABLE loyalty_read_private.card_link_jobs DROP CONSTRAINT card_link_jobs_status_check;
ALTER TABLE loyalty_read_private.card_link_jobs ADD CONSTRAINT card_link_jobs_status_check
  CHECK (status = ANY (ARRAY['pending','dispatching','queued','rejected','unknown','expired','skipped','limited']));

CREATE INDEX card_link_jobs_brand_sent_idx ON loyalty_read_private.card_link_jobs(cafe_id,finished_at)
  WHERE status IN ('queued','unknown');

-- Card messages a brand's queue sent today, by the Riyadh day. An attempt whose result is unknown counts as sent.
CREATE FUNCTION loyalty_read_private.card_links_sent_today(p_cafe uuid) RETURNS integer
LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT count(*)::integer FROM loyalty_read_private.card_link_jobs j
  WHERE j.cafe_id=p_cafe AND j.status IN ('queued','unknown')
    AND j.finished_at >= date_trunc('day', clock_timestamp() AT TIME ZONE 'Asia/Riyadh') AT TIME ZONE 'Asia/Riyadh'
$$;
REVOKE ALL ON FUNCTION loyalty_read_private.card_links_sent_today(uuid) FROM PUBLIC,anon,authenticated,service_role;

-- The permit decides under the lock every send already takes. The check sits after the branch for brands
-- with their own sender, so it is reached on Branda's two numbers only.
DO $patch$
DECLARE src text:=pg_get_functiondef('public.reserve_scheduled_card_link(text,uuid,uuid,text,text)'::regprocedure);
  anchor text:=$a$THEN 'primary' ELSE 'notifications' END) THEN RETURN 'wait'; END IF;$a$;
BEGIN
  IF strpos(src,anchor)=0 OR strpos(src,'brand_daily_limit')>0
      OR strpos(src,'IF public.card_links_require_private_sender(owner_id) THEN')=0
      OR strpos(src,'gate loyalty_read_private.card_link_schedule;')=0 THEN
    RAISE EXCEPTION 'Unexpected scheduled card reservation';
  END IF;
  EXECUTE replace(src,anchor,$new$THEN 'primary' ELSE 'notifications' END) THEN RETURN 'wait';
  ELSIF p_source IN ('stamp','fawasel_reward','fawasel_reward_google_checked')
      AND loyalty_read_private.card_links_sent_today(owner_id)>=gate.brand_daily_limit THEN
    -- Today's limit for this brand is reached: the job closes here and the shared send slot is not spent
    UPDATE loyalty_read_private.card_link_jobs SET status='limited',finished_at=clock_timestamp(),claim_token=NULL
      WHERE id=p_id AND claim_token=p_token AND status='dispatching';
    UPDATE loyalty_read_private.operations SET invitation_status='limited' WHERE invitation_job_id=p_id;
    RETURN 'limit';
  END IF;$new$);
END $patch$;
NOTIFY pgrst,'reload schema';
COMMIT;
