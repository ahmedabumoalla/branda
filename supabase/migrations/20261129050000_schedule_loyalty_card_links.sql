BEGIN;
SET LOCAL lock_timeout='5s';
CREATE TABLE loyalty_read_private.card_link_schedule (
  singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
  enabled_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  next_send_at timestamptz NOT NULL
);
-- Allow any provider request already underway on the previous release to finish and cool down.
INSERT INTO loyalty_read_private.card_link_schedule(next_send_at) VALUES(clock_timestamp()+interval '6 minutes');
ALTER TABLE loyalty_read_private.card_link_schedule ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON loyalty_read_private.card_link_schedule FROM PUBLIC,anon,authenticated,service_role;

-- Previous deployments may finish an existing lease but cannot start an unpaced delivery.
CREATE OR REPLACE FUNCTION public.claim_stamp_card_link_v3(p_primary_ready boolean,p_loco_ready boolean)
RETURNS jsonb LANGUAGE sql SET search_path='' AS $$ SELECT NULL::jsonb $$;
REVOKE EXECUTE ON FUNCTION public.claim_stamp_card_link(boolean,boolean),
 public.claim_stamp_card_link_v2(boolean,boolean),public.claim_stamp_card_link_v2(boolean,boolean,boolean)
 FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.claim_stamp_card_link_v4()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE j loyalty_read_private.card_link_jobs; context jsonb;
BEGIN
 IF EXISTS (SELECT 1 FROM loyalty_read_private.card_link_schedule WHERE next_send_at > clock_timestamp()) THEN RETURN NULL; END IF;
 WITH changed AS (
  UPDATE loyalty_read_private.card_link_jobs SET status='unknown',finished_at=clock_timestamp()
  WHERE id IN(SELECT id FROM loyalty_read_private.card_link_jobs WHERE status='dispatching'
   AND attempted_at<clock_timestamp()-interval '5 minutes' LIMIT 100 FOR UPDATE SKIP LOCKED) RETURNING id,status
 ) UPDATE loyalty_read_private.operations q SET invitation_status=c.status FROM changed c WHERE q.invitation_job_id=c.id;
 WITH changed AS (
  UPDATE loyalty_read_private.card_link_jobs SET status='expired',finished_at=clock_timestamp()
  WHERE id IN(SELECT id FROM loyalty_read_private.card_link_jobs WHERE status='pending'
   AND created_at<clock_timestamp()-interval '24 hours' LIMIT 100 FOR UPDATE SKIP LOCKED) RETURNING id,status
 ) UPDATE loyalty_read_private.operations q SET invitation_status=c.status FROM changed c WHERE q.invitation_job_id=c.id;

 SELECT w.* INTO j FROM loyalty_read_private.card_link_jobs w
 JOIN public.loyalty_cards lc ON lc.id=w.card_id AND lc.cafe_id=w.cafe_id AND lc.customer_profile_id=w.profile_id
 JOIN public.customer_profiles cp ON cp.id=w.profile_id AND cp.cafe_id=w.cafe_id
 JOIN public.cafes c ON c.id=w.cafe_id
 JOIN public.cafe_loyalty_programs lp ON lp.cafe_id=w.cafe_id
 WHERE public.brand_account_not_cancelled(w.cafe_id) AND w.status='pending' AND w.attempts<3 AND w.available_at<=clock_timestamp()
  AND w.created_at >= (SELECT enabled_at FROM loyalty_read_private.card_link_schedule)
  AND lc.status='active' AND cp.status='active' AND cp.blocked_at IS NULL AND NOT cp.phone_auth_conflict
  AND brand_phone_private.canonical(cp.cafe_id,cp.phone_normalized) AND c.status IN('active','published') AND c.deleted_at IS NULL
  AND lp.enabled AND platform_access_private.service_enabled(c.id,'loyalty')

  AND NOT EXISTS(SELECT 1 FROM public.wallet_apple_registrations ar WHERE ar.cafe_id=w.cafe_id AND ar.card_id=w.card_id)
 ORDER BY w.available_at,w.created_at LIMIT 1 FOR UPDATE OF w SKIP LOCKED;
 IF NOT FOUND THEN RETURN NULL; END IF;
 UPDATE loyalty_read_private.card_link_jobs SET status='dispatching',attempts=attempts+1,attempted_at=clock_timestamp(),claim_token=gen_random_uuid()
 WHERE id=j.id RETURNING * INTO j;
 UPDATE loyalty_read_private.operations SET invitation_status='dispatching' WHERE invitation_job_id=j.id;
 SELECT jsonb_build_object('id',j.id,'claimToken',j.claim_token,'cafeId',j.cafe_id,'profileId',j.profile_id,'cardId',j.card_id,
  'rewardEarned',EXISTS(SELECT 1 FROM loyalty_read_private.operations o WHERE o.cafe_id=j.cafe_id
    AND o.invitation_job_id=j.id AND o.status='succeeded' AND o.result->>'status'='reward_issued'),
  'brandSlug',c.slug,'brandName',c.name,'phone',cp.phone_normalized,'cardCreated',j.card_created,
  'googleIssued',EXISTS(SELECT 1 FROM public.wallet_passes wp WHERE wp.card_id=j.card_id AND wp.cafe_id=j.cafe_id AND wp.provider='google'),'stampsInCycle',lc.stamps_in_cycle,'purchasesRequired',lp.purchases_required,'rewardName',lp.reward_name)
 INTO context FROM public.cafes c JOIN public.customer_profiles cp ON cp.id=j.profile_id AND cp.cafe_id=c.id
 JOIN public.loyalty_cards lc ON lc.id=j.card_id AND lc.cafe_id=c.id
 JOIN public.cafe_loyalty_programs lp ON lp.cafe_id=c.id WHERE c.id=j.cafe_id;
 RETURN context;
END $function$;

CREATE OR REPLACE FUNCTION loyalty_read_private.named_brand_points_card_link() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE card public.loyalty_cards; first_earn boolean;
BEGIN
  -- A message job must never fail or undo the invoice it follows
  BEGIN
    SELECT lc.* INTO card FROM public.loyalty_cards lc
      JOIN public.customer_profiles cp ON cp.id=lc.customer_profile_id AND cp.cafe_id=lc.cafe_id
      WHERE lc.cafe_id=NEW.cafe_id AND lc.card_code=NEW.target_code AND lc.status='active'
        AND cp.status='active' AND cp.blocked_at IS NULL AND NOT cp.phone_auth_conflict
        AND brand_phone_private.canonical(cp.cafe_id,cp.phone_normalized);
    IF NOT FOUND THEN RETURN NULL; END IF;
    -- The customer already keeps the card in Apple Wallet
    IF EXISTS(SELECT 1 FROM public.wallet_apple_registrations ar WHERE ar.cafe_id=card.cafe_id AND ar.card_id=card.id) THEN RETURN NULL; END IF;
    -- One job a day for a card, and never a second one while a job is open
    IF EXISTS(SELECT 1 FROM loyalty_read_private.card_link_jobs j WHERE j.card_id=card.id
      AND (j.created_at>clock_timestamp()-interval '24 hours' OR j.status IN('pending','dispatching','unknown'))) THEN RETURN NULL; END IF;
    first_earn:=NOT EXISTS(SELECT 1 FROM loyalty_read_private.card_link_jobs j WHERE j.card_id=card.id)
      AND NOT EXISTS(SELECT 1 FROM public.loyalty_scan_requests r WHERE r.cafe_id=NEW.cafe_id AND r.target_code=NEW.target_code AND r.request_id<>NEW.request_id);
    INSERT INTO loyalty_read_private.card_link_jobs(cafe_id,profile_id,card_id,card_created)
      VALUES(card.cafe_id,card.customer_profile_id,card.id,first_earn) ON CONFLICT(card_id,delivery_day) DO NOTHING;
  EXCEPTION WHEN OTHERS THEN NULL;
  END;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION loyalty_read_private.named_brand_points_card_link() FROM PUBLIC,anon,authenticated,service_role;

DROP TRIGGER named_brand_points_card_link ON public.loyalty_scan_requests;
CREATE TRIGGER points_card_link AFTER INSERT ON public.loyalty_scan_requests
  FOR EACH ROW WHEN (NEW.operation='points' AND NEW.result->>'status'='points_added')
  EXECUTE FUNCTION loyalty_read_private.named_brand_points_card_link();

-- One lock for all brands, both sending numbers and both customer queues.
CREATE FUNCTION public.reserve_scheduled_card_link(p_source text,p_id uuid,p_token uuid,p_lane text,p_phone text)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $reserve$
DECLARE gate loyalty_read_private.card_link_schedule; dispatch_time timestamptz;
BEGIN
  SELECT * INTO STRICT gate FROM loyalty_read_private.card_link_schedule WHERE singleton FOR UPDATE;
  IF gate.next_send_at > clock_timestamp() THEN RETURN 'wait'; END IF;
  IF p_source='stamp' THEN
    IF NOT EXISTS(
      SELECT 1 FROM loyalty_read_private.card_link_jobs j
      JOIN public.loyalty_cards c ON c.id=j.card_id AND c.cafe_id=j.cafe_id AND c.customer_profile_id=j.profile_id
      JOIN public.customer_profiles cp ON cp.id=j.profile_id AND cp.cafe_id=j.cafe_id
      JOIN public.cafes b ON b.id=j.cafe_id JOIN public.cafe_loyalty_programs lp ON lp.cafe_id=b.id
      WHERE j.id=p_id AND j.claim_token=p_token AND j.status='dispatching' AND j.created_at>=gate.enabled_at
        AND j.attempted_at>clock_timestamp()-interval '4 minutes' AND c.status='active'
        AND cp.status='active' AND cp.blocked_at IS NULL AND NOT cp.phone_auth_conflict AND cp.phone_normalized=p_phone
        AND brand_phone_private.canonical(cp.cafe_id,p_phone) AND b.deleted_at IS NULL AND b.status IN ('active','published')
        AND public.brand_account_not_cancelled(b.id) AND lp.enabled AND platform_access_private.service_enabled(b.id,'loyalty')
        AND NOT EXISTS(SELECT 1 FROM public.wallet_apple_registrations ar WHERE ar.card_id=c.id AND ar.cafe_id=b.id)
    ) THEN RETURN 'skip'; END IF;
  ELSIF p_source='hospital' THEN
    IF NOT EXISTS(SELECT 1 FROM hospital_private.customer_messages m WHERE m.id=p_id AND m.lease_token=p_token
        AND m.kind='loyalty_card' AND m.phone=p_phone AND m.created_at>=gate.enabled_at
        AND m.status='processing' AND m.lease_until>clock_timestamp()) THEN RETURN 'skip'; END IF;
  ELSIF p_source='pos' THEN
    IF NOT EXISTS(SELECT 1 FROM public.bf_customer_message_jobs j
      JOIN public.bf_sale_customers s ON s.document_id=j.document_id AND s.cafe_id=j.cafe_id
      JOIN public.cafes b ON b.id=j.cafe_id AND b.slug='mind-hospital'
      WHERE j.id=p_id AND j.lease_token=p_token AND j.state='dispatching' AND j.lease_until>clock_timestamp()
        AND j.created_at>=gate.enabled_at AND public.brand_account_not_cancelled(b.id)
        AND s.phone=p_phone AND s.loyalty_status IN('stamped','pending_enrollment') AND brand_finance_private.customer_loyalty_enabled(b.id)
        AND NOT EXISTS(SELECT 1 FROM public.hospital_store_settings hs WHERE hs.cafe_id=b.id AND hs.enabled AND hs.whatsapp_invoice_enabled)
        AND NOT EXISTS(SELECT 1 FROM public.wallet_apple_registrations ar WHERE ar.cafe_id=b.id AND ar.card_id=s.card_id)
        AND NOT EXISTS(SELECT 1 FROM loyalty_audit_private.wallet_customer_events e WHERE e.cafe_id=b.id AND e.card_id=s.card_id AND e.kind IN('download','installed')))
    THEN RETURN 'skip'; END IF;
  ELSE RETURN 'skip';
  END IF;
  dispatch_time:=clock_timestamp();
  IF p_lane IS DISTINCT FROM (CASE WHEN extract(hour FROM dispatch_time AT TIME ZONE 'Asia/Riyadh')<12
    THEN 'primary' ELSE 'notifications' END) THEN RETURN 'wait'; END IF;
  IF p_source='hospital' AND NOT public.hospital_customer_message_authorize(p_id,p_token) THEN RETURN 'skip'; END IF;
  UPDATE loyalty_read_private.card_link_schedule SET next_send_at=clock_timestamp()+interval '5 minutes 4 seconds' WHERE singleton;
  RETURN 'ready';
END $reserve$;

-- If the permit response arrives too late or crosses noon/midnight the worker made zero POSTs.
DO $patch$
DECLARE original text:=pg_get_functiondef('public.hospital_customer_message_finish(uuid,uuid,text,text)'::regprocedure);
  anchor text:='(status=''processing'' AND p_outcome IN(''not_sent'',''skipped''))';
BEGIN
  IF strpos(original,anchor)=0 THEN RAISE EXCEPTION 'Hospital finish definition changed'; END IF;
  EXECUTE replace(original,anchor,anchor||' OR (kind=''loyalty_card'' AND status=''dispatching'' AND p_outcome=''not_sent'')');
END $patch$;

-- A delayed card-only POS job yields to invoices that are ready.
DO $patch$
DECLARE original text:=pg_get_functiondef('public.brand_finance_claim_customer_messages(uuid,integer)'::regprocedure);
  anchor text:='WITH picked AS(SELECT j.id FROM public.bf_customer_message_jobs j WHERE public.brand_account_not_cancelled(j.cafe_id) AND j.state=''pending''';
BEGIN
  IF strpos(original,anchor)=0 THEN RAISE EXCEPTION 'POS claim definition changed'; END IF;
  EXECUTE replace(original,anchor,anchor||' AND (j.lease_until IS NULL OR j.lease_until<=now())');
END $patch$;
CREATE FUNCTION public.settle_unsent_pos_card_link(p_id uuid,p_token uuid,p_retry boolean)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $settle$
BEGIN
  UPDATE public.bf_customer_message_jobs SET state=CASE WHEN p_retry THEN 'pending' ELSE 'cancelled' END,
    lease_token=NULL,lease_until=CASE WHEN p_retry THEN clock_timestamp()+interval '1 minute' END,
    finished_at=CASE WHEN NOT p_retry THEN clock_timestamp() END
  WHERE id=p_id AND lease_token=p_token AND state='dispatching'
    AND EXISTS(SELECT 1 FROM public.cafes WHERE id=bf_customer_message_jobs.cafe_id AND slug='mind-hospital');
  RETURN FOUND;
END $settle$;
REVOKE ALL ON FUNCTION public.settle_unsent_pos_card_link(uuid,uuid,boolean) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.settle_unsent_pos_card_link(uuid,uuid,boolean) TO service_role;
REVOKE ALL ON FUNCTION public.claim_stamp_card_link_v4(),public.reserve_scheduled_card_link(text,uuid,uuid,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.claim_stamp_card_link_v4(),public.reserve_scheduled_card_link(text,uuid,uuid,text,text) TO service_role;
NOTIFY pgrst,'reload schema';
COMMIT;
