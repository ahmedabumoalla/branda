BEGIN;
SET LOCAL lock_timeout = '5s';

-- This opt-in starts with new cashier operations. Leave the shared stop and all
-- existing jobs, reservations, stamps, balances and other brands untouched.
ALTER TABLE loyalty_read_private.card_link_schedule
  ADD COLUMN atheer_notifications_enabled_at timestamptz;

DO $migration$
DECLARE
  original text := replace(pg_get_functiondef(
    'public.reserve_scheduled_card_link(text,uuid,uuid,text,text)'::regprocedure), E'\r\n', E'\n');
  declaration text := 'dispatch_time timestamptz; owner_id uuid;';
  routing text := $old$  IF public.card_links_require_private_sender(owner_id) THEN$old$;
  lane text := $old$ELSIF p_lane IS DISTINCT FROM (CASE WHEN extract(hour FROM dispatch_time AT TIME ZONE 'Asia/Riyadh')<12
    THEN 'primary' ELSE 'notifications' END)$old$;
  day_start text := $old$+ CASE WHEN p_lane='notifications' THEN interval '12 hours' ELSE interval '0' END$old$;
BEGIN
  IF strpos(original, declaration)=0 OR strpos(original, routing)=0 OR strpos(original, lane)=0
     OR strpos(original, day_start)=0 OR strpos(original,'>=gate.brand_daily_limit')=0
     OR strpos(original,'>=gate.number_hourly_limit')=0 OR strpos(original,'>=gate.number_daily_limit')=0
     OR strpos(original,'atheer_notifications')>0 THEN
    RAISE EXCEPTION 'Unexpected scheduled card-link permit definition';
  END IF;

  original := replace(original,declaration,declaration || ' private_sender boolean; atheer_notifications boolean;');
  original := replace(original,routing,$new$  private_sender := public.card_links_require_private_sender(owner_id);
  atheer_notifications := owner_id='49a6e788-1650-48d7-b8f8-4d65e8bcfd37'::uuid
    AND p_source='stamp' AND private_sender IS FALSE;
  IF atheer_notifications THEN
    IF NOT EXISTS (
      SELECT 1 FROM loyalty_read_private.card_link_jobs j
      JOIN loyalty_read_private.operations o ON o.cafe_id=j.cafe_id AND o.invitation_job_id=j.id
      WHERE j.id=p_id AND j.cafe_id=owner_id AND j.created_at>=gate.atheer_notifications_enabled_at
        AND o.created_at>=gate.atheer_notifications_enabled_at AND o.status='succeeded'
        AND o.result->>'status' IN ('stamped','reward_issued') AND o.result->>'cardId'=j.card_id::text
    ) THEN RETURN 'skip'; END IF;
    -- Override only the local copy of the disabled shared limit, inside this
    -- reservation. Continue to honour any future, tighter positive limit.
    gate.number_daily_limit := least(12,coalesce(nullif(gate.number_daily_limit,0),12));
  END IF;
  IF private_sender THEN$new$);
  original := replace(original,lane,$new$ELSIF p_lane IS DISTINCT FROM (CASE WHEN atheer_notifications THEN 'notifications'
    WHEN extract(hour FROM dispatch_time AT TIME ZONE 'Asia/Riyadh')<12
    THEN 'primary' ELSE 'notifications' END)$new$);
  -- Atheer's notifications sender can serve a whole Riyadh day, so count all
  -- platform card messages since midnight (a conservative shared-number cap).
  original := replace(original,day_start,$new$+ CASE WHEN p_lane='notifications' AND NOT atheer_notifications
            THEN interval '12 hours' ELSE interval '0' END$new$);
  EXECUTE original;
END $migration$;

UPDATE loyalty_read_private.card_link_schedule
SET atheer_notifications_enabled_at=clock_timestamp()
WHERE singleton;
COMMIT;
