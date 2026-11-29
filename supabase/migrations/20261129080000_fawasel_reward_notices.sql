BEGIN;
SET LOCAL lock_timeout='5s';

-- A reward gets its own job, independently of the ordinary card link for that day.
ALTER TABLE loyalty_read_private.card_link_jobs
  ADD COLUMN fawasel_reward_id uuid REFERENCES public.customer_reward_instances(id) ON DELETE CASCADE,
  ALTER COLUMN delivery_day DROP NOT NULL,
  ADD CONSTRAINT card_link_job_delivery_kind CHECK (
    (fawasel_reward_id IS NULL AND delivery_day IS NOT NULL) OR
    (cafe_id='ec398cf0-1ff5-47c7-bf98-9653dbe7e8e0' AND fawasel_reward_id IS NOT NULL AND delivery_day IS NULL)
  );
CREATE UNIQUE INDEX card_link_jobs_fawasel_reward_idx ON loyalty_read_private.card_link_jobs(fawasel_reward_id)
  WHERE fawasel_reward_id IS NOT NULL;

CREATE FUNCTION loyalty_read_private.enqueue_fawasel_reward() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  INSERT INTO loyalty_read_private.card_link_jobs(cafe_id,profile_id,card_id,delivery_day,fawasel_reward_id)
  SELECT NEW.cafe_id,NEW.customer_id,NEW.loyalty_card_id,NULL,NEW.id
  FROM public.loyalty_cards c WHERE c.id=NEW.loyalty_card_id AND c.cafe_id=NEW.cafe_id AND c.customer_profile_id=NEW.customer_id
  ON CONFLICT (fawasel_reward_id) WHERE fawasel_reward_id IS NOT NULL DO NOTHING;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION loyalty_read_private.enqueue_fawasel_reward() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER enqueue_fawasel_reward AFTER INSERT ON public.customer_reward_instances FOR EACH ROW
  WHEN (NEW.cafe_id='ec398cf0-1ff5-47c7-bf98-9653dbe7e8e0' AND NEW.source_type='loyalty'
    AND NEW.source_id IS NOT NULL AND NEW.status='available')
  EXECUTE FUNCTION loyalty_read_private.enqueue_fawasel_reward();

CREATE FUNCTION loyalty_read_private.fawasel_reward_eligible(j loyalty_read_private.card_link_jobs)
RETURNS boolean LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.customer_reward_instances r WHERE r.id=j.fawasel_reward_id
      AND r.cafe_id='ec398cf0-1ff5-47c7-bf98-9653dbe7e8e0' AND r.cafe_id=j.cafe_id
      AND r.loyalty_card_id=j.card_id AND r.customer_id=j.profile_id AND r.source_type='loyalty'
      AND r.status='available' AND (r.expires_at IS NULL OR r.expires_at>now())
  ) AND NOT EXISTS (
    SELECT 1 FROM loyalty_audit_private.wallet_customer_events e WHERE e.cafe_id=j.cafe_id
      AND e.card_id=j.card_id AND e.kind IN ('download','installed')
  )
$$;
REVOKE ALL ON FUNCTION loyalty_read_private.fawasel_reward_eligible(loyalty_read_private.card_link_jobs) FROM PUBLIC,anon,authenticated,service_role;

-- Old releases cannot claim any Fawasel jobs. Both versions keep using the same queue and cadence.
DO $patch$
DECLARE
 orig text:=pg_get_functiondef('public.claim_stamp_card_link_v4()'::regprocedure);
 anchor text:='WHERE public.brand_account_not_cancelled(w.cafe_id)';
 reward_field text:=$a$'rewardEarned',EXISTS$a$;
 fawasel text:=$a$w.cafe_id<>'ec398cf0-1ff5-47c7-bf98-9653dbe7e8e0'$a$;
 updated text;
BEGIN
 IF strpos(orig,anchor)=0 OR strpos(orig,reward_field)=0 THEN RAISE EXCEPTION 'Unexpected stamp claim'; END IF;
 updated:=replace(orig,'public.claim_stamp_card_link_v4()', 'public.claim_stamp_card_link_v5()');
 IF updated=orig THEN RAISE EXCEPTION 'Unexpected claim signature'; END IF;
 updated:=replace(updated,anchor,anchor||' AND ('||fawasel||' OR loyalty_read_private.fawasel_reward_eligible(w))');
 EXECUTE replace(updated,reward_field,$a$'fawaselReward',j.fawasel_reward_id IS NOT NULL,'rewardEarned',EXISTS$a$);
 EXECUTE replace(orig,anchor,anchor||' AND '||fawasel);
END $patch$;
REVOKE ALL ON FUNCTION public.claim_stamp_card_link_v5() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.claim_stamp_card_link_v5() TO service_role;

-- Check again after sender selection and the Google Wallet lookup. A Google object
-- first issued during this lease needs a fresh provider lookup before a permit.
DO $patch$
DECLARE
 orig text:=pg_get_functiondef('public.reserve_scheduled_card_link(text,uuid,uuid,text,text)'::regprocedure);
 anchor text:=$a$IF p_source='stamp' THEN$a$;
 pos text:=$a$ELSIF p_source='hospital' THEN$a$;
BEGIN
 IF strpos(orig,anchor)=0 OR strpos(orig,pos)=0 OR strpos(orig,'loco:')=0 THEN RAISE EXCEPTION 'Unexpected scheduled reservation'; END IF;
 orig:=replace(orig,anchor,$a$IF p_source IN ('stamp','fawasel_reward','fawasel_reward_google_checked') THEN$a$);
 EXECUTE replace(orig,pos,$a$
    IF EXISTS (SELECT 1 FROM loyalty_read_private.card_link_jobs j WHERE j.id=p_id AND
      ((p_source='stamp' AND j.cafe_id='ec398cf0-1ff5-47c7-bf98-9653dbe7e8e0')
        OR (p_source<>'stamp' AND NOT loyalty_read_private.fawasel_reward_eligible(j)))) THEN RETURN 'skip'; END IF;
    IF p_source='fawasel_reward' AND EXISTS (
      SELECT 1 FROM loyalty_read_private.card_link_jobs j JOIN public.wallet_passes wp
        ON wp.card_id=j.card_id AND wp.cafe_id=j.cafe_id AND wp.provider='google'
      WHERE j.id=p_id) THEN RETURN 'wait'; END IF;
  ELSIF p_source='hospital' THEN$a$);
END $patch$;
NOTIFY pgrst,'reload schema';
COMMIT;
