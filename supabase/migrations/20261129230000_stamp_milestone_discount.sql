BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public.cafe_loyalty_programs
  ADD COLUMN stamp_milestone_at integer,
  ADD COLUMN stamp_milestone_percent integer,
  ADD CONSTRAINT stamp_milestone_bounds CHECK (
    (stamp_milestone_at IS NULL AND stamp_milestone_percent IS NULL) OR
    (stamp_milestone_at IS NOT NULL AND stamp_milestone_percent IS NOT NULL
      AND stamp_milestone_at BETWEEN 1 AND purchases_required - 1
      AND stamp_milestone_percent BETWEEN 1 AND 100)
  );

-- A voided stamp can be earned again. Redemption and expiry consume the cycle's entitlement.
CREATE UNIQUE INDEX loyalty_one_stamp_discount_per_cycle
  ON public.customer_reward_instances(loyalty_card_id, (metadata->>'cycleNumber'))
  WHERE metadata @> '{"stampMilestone":true}' AND status <> 'cancelled';

-- An inactivity restart leaves completed_cycles intact. Track it separately so a
-- customer can earn the next discount and a later void identifies the correct cycle.
ALTER TABLE public.loyalty_cards ADD COLUMN stamp_milestone_resets integer NOT NULL DEFAULT 0;
ALTER TABLE loyalty_audit_private.stamp_inactivity_resets ADD COLUMN stamp_milestone_cycle integer;
CREATE FUNCTION loyalty_audit_private.start_new_milestone_cycle() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  UPDATE public.loyalty_cards SET stamp_milestone_resets=stamp_milestone_resets+1
    WHERE id=NEW.card_id AND cafe_id=NEW.cafe_id
    RETURNING completed_cycles+stamp_milestone_resets INTO STRICT NEW.stamp_milestone_cycle;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION loyalty_audit_private.start_new_milestone_cycle() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER start_new_milestone_cycle BEFORE INSERT ON loyalty_audit_private.stamp_inactivity_resets FOR EACH ROW
  EXECUTE FUNCTION loyalty_audit_private.start_new_milestone_cycle();

CREATE FUNCTION loyalty_read_private.issue_stamp_milestone(
  program public.cafe_loyalty_programs, p_card uuid, p_event uuid
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  card public.loyalty_cards; code text; title text; cycle integer;
BEGIN
  IF NOT program.enabled OR program.points_mode IS DISTINCT FROM 'stamps' OR program.stamp_milestone_at IS NULL THEN
    RETURN false;
  END IF;
  SELECT c.* INTO card FROM public.loyalty_cards c JOIN public.customer_profiles cp
    ON cp.id=c.customer_profile_id AND cp.cafe_id=c.cafe_id AND cp.status='active' AND cp.blocked_at IS NULL
    WHERE c.id=p_card AND c.cafe_id=program.cafe_id AND c.status='active'
      AND c.stamps_in_cycle>=program.stamp_milestone_at AND c.stamps_in_cycle<program.purchases_required
    FOR UPDATE OF c;
  IF NOT FOUND THEN RETURN false; END IF;
  cycle := card.completed_cycles + card.stamp_milestone_resets + 1;
  IF EXISTS (SELECT 1 FROM public.customer_reward_instances r
    WHERE r.loyalty_card_id=card.id AND r.metadata @> '{"stampMilestone":true}'
      AND r.status<>'cancelled' AND r.metadata->>'cycleNumber'=cycle::text) THEN
    RETURN false;
  END IF;
  code := public.make_customer_reward_code('LOY');
  title := 'خصم ' || program.stamp_milestone_percent || '٪';
  INSERT INTO public.customer_reward_instances(cafe_id,customer_id,loyalty_card_id,source_type,source_id,
    reward_title,reward_description,reward_code,qr_payload,metadata)
  VALUES (program.cafe_id,card.customer_profile_id,card.id,'loyalty',p_event,title,title,code,'BARNDAKSA_REWARD:'||code,
    jsonb_build_object('source','stamp_milestone','stampMilestone',true,'cycleNumber',cycle,
      'cardCode',card.card_code,'stampNumber',program.stamp_milestone_at,
      'discountPercent',program.stamp_milestone_percent,'purchasesRequired',program.purchases_required));
  UPDATE public.loyalty_cards SET available_rewards=(SELECT count(*) FROM public.customer_reward_instances r
    WHERE r.cafe_id=card.cafe_id AND r.loyalty_card_id=card.id AND r.status='available'
      AND (r.expires_at IS NULL OR r.expires_at>now())), updated_at=clock_timestamp() WHERE id=card.id;
  RETURN true;
END $$;
REVOKE ALL ON FUNCTION loyalty_read_private.issue_stamp_milestone(public.cafe_loyalty_programs,uuid,uuid)
  FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION loyalty_read_private.stamp_event_milestone() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE program public.cafe_loyalty_programs;
BEGIN
  SELECT * INTO program FROM public.cafe_loyalty_programs
    WHERE cafe_id=NEW.cafe_id AND enabled AND points_mode='stamps' AND stamp_milestone_at<=NEW.stamps_after;
  IF FOUND AND loyalty_read_private.issue_stamp_milestone(program,NEW.card_id,NEW.id) THEN
    NEW.reward_delta := 1;
    SELECT available_rewards INTO NEW.rewards_after FROM public.loyalty_cards WHERE id=NEW.card_id AND cafe_id=NEW.cafe_id;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION loyalty_read_private.stamp_event_milestone() FROM PUBLIC,anon,authenticated,service_role;
-- Runs after the ledger guard. The ordinary final-reward trigger recognizes our existing event-bound voucher.
CREATE TRIGGER stamp_event_milestone BEFORE INSERT ON public.loyalty_card_events FOR EACH ROW
  WHEN (NEW.event_type='stamp' AND NEW.stamps_added>0 AND NEW.reward_delta=0 AND NEW.stamps_after>0)
  EXECUTE FUNCTION loyalty_read_private.stamp_event_milestone();

CREATE FUNCTION loyalty_read_private.backfill_current_stamp_milestones() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE card uuid;
BEGIN
  IF TG_OP='UPDATE' AND (OLD.enabled,OLD.points_mode,OLD.stamp_milestone_at,OLD.stamp_milestone_percent)
    IS NOT DISTINCT FROM (NEW.enabled,NEW.points_mode,NEW.stamp_milestone_at,NEW.stamp_milestone_percent) THEN RETURN NEW; END IF;
  FOR card IN SELECT c.id FROM public.loyalty_cards c WHERE c.cafe_id=NEW.cafe_id AND c.status='active'
    AND c.stamps_in_cycle BETWEEN NEW.stamp_milestone_at AND NEW.purchases_required-1 ORDER BY c.id LOOP
    IF NEW.cafe_id='ec9b4415-b68e-4554-acbd-c918bd5cc2f2' THEN
      PERFORM loyalty_audit_private.expire_stamp_counter(card);
    END IF;
    PERFORM loyalty_read_private.issue_stamp_milestone(NEW,card,NULL);
  END LOOP;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION loyalty_read_private.backfill_current_stamp_milestones() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER backfill_current_stamp_milestones AFTER INSERT OR UPDATE OF enabled,points_mode,stamp_milestone_at,stamp_milestone_percent
  ON public.cafe_loyalty_programs FOR EACH ROW WHEN (NEW.enabled AND NEW.points_mode='stamps' AND NEW.stamp_milestone_at IS NOT NULL)
  EXECUTE FUNCTION loyalty_read_private.backfill_current_stamp_milestones();

CREATE FUNCTION public.set_stamp_milestone(p_cafe uuid,p_stamp integer,p_percent integer)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE program public.cafe_loyalty_programs;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id=auth.uid() AND status='active')
    OR platform_access_private.service_enabled(p_cafe,'loyalty') IS NOT TRUE
    OR public.brand_account_not_cancelled(p_cafe) IS NOT TRUE
    OR (public.is_cafe_owner(p_cafe) OR public.is_platform_admin()) IS NOT TRUE THEN
    RAISE EXCEPTION 'Loyalty settings denied' USING ERRCODE='42501';
  END IF;
  SELECT * INTO STRICT program FROM public.cafe_loyalty_programs WHERE cafe_id=p_cafe FOR UPDATE;
  IF (p_stamp IS NULL)<>(p_percent IS NULL) OR (p_stamp IS NOT NULL AND
    (program.points_mode IS DISTINCT FROM 'stamps' OR p_stamp NOT BETWEEN 1 AND program.purchases_required-1
      OR p_percent NOT BETWEEN 1 AND 100)) THEN
    RAISE EXCEPTION 'Invalid stamp milestone' USING ERRCODE='22023';
  END IF;
  UPDATE public.cafe_loyalty_programs SET stamp_milestone_at=p_stamp,stamp_milestone_percent=p_percent,updated_at=now()
    WHERE cafe_id=p_cafe AND (stamp_milestone_at,stamp_milestone_percent) IS DISTINCT FROM (p_stamp,p_percent);
END $$;
REVOKE ALL ON FUNCTION public.set_stamp_milestone(uuid,integer,integer) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.set_stamp_milestone(uuid,integer,integer) TO authenticated;

-- Keep the existing final reward, idempotent cashier request, immutable terms and audit entry points.
DO $patch$
DECLARE edit record; definition text;
BEGIN
  FOR edit IN SELECT * FROM (VALUES
    ('public.queue_rast_wallet_update()', $old$DECLARE v_cafe_id uuid := NEW.cafe_id;$old$,
      $new$DECLARE v_cafe_id uuid := NEW.cafe_id; milestone_settings_only boolean := false;$new$),
    ('public.queue_rast_wallet_update()', $old$INSERT INTO public.wallet_notification_jobs(cafe_id,card_id,kind)
      SELECT DISTINCT v_cafe_id,card_id,'sync'$old$,
      $new$IF TG_TABLE_NAME = 'cafe_loyalty_programs' AND TG_OP = 'UPDATE' THEN
      milestone_settings_only := (NEW.stamp_milestone_at,NEW.stamp_milestone_percent)
          IS DISTINCT FROM (OLD.stamp_milestone_at,OLD.stamp_milestone_percent)
        AND (to_jsonb(NEW) - ARRAY['stamp_milestone_at','stamp_milestone_percent','updated_at'])
          = (to_jsonb(OLD) - ARRAY['stamp_milestone_at','stamp_milestone_percent','updated_at']);
    END IF;
    INSERT INTO public.wallet_notification_jobs(cafe_id,card_id,kind,nearby_refresh)
      SELECT DISTINCT v_cafe_id,card_id,'sync',milestone_settings_only$new$),
    ('public.snapshot_rast_loyalty_reward()', $old$NEW.metadata := NEW.metadata || jsonb_build_object('termsSnapshot', jsonb_build_object($old$,
      $new$IF NEW.metadata @> '{"stampMilestone":true}' THEN
    NEW.metadata := NEW.metadata || jsonb_build_object('termsSnapshot',jsonb_build_object(
      'rewardName',NEW.reward_title,'rewardKind','discount','discountPercent',NEW.metadata->'discountPercent',
      'stampNumber',NEW.metadata->'stampNumber','purchasesRequired',v_program.purchases_required,'validityDays',v_days));
    RETURN NEW;
  END IF;
  NEW.metadata := NEW.metadata || jsonb_build_object('termsSnapshot', jsonb_build_object($new$),
    ('public.get_loyalty_brand_read_snapshot(text)', $old$'purchases_required',p.purchases_required$old$,
      $new$'purchases_required',p.purchases_required,'stamp_milestone_at',p.stamp_milestone_at,'stamp_milestone_percent',p.stamp_milestone_percent$new$),
    ('public.apply_rast_loyalty_stamp(uuid,text,uuid,uuid,uuid)', $old$RETURNING id INTO v_event_id;$old$,
      $new$RETURNING id,rewards_after INTO v_event_id,v_rewards;$new$),
    ('public.void_owner_cashier_stamp(uuid,uuid)', $old$AND awarded.rewards_delta>0$old$,
      $new$AND NOT (r.metadata @> '{"stampMilestone":true}') AND awarded.rewards_delta>0$new$),
    ('public.void_owner_cashier_stamp(uuid,uuid)', $old$void_id uuid; barcode text;$old$,
      $new$void_id uuid; barcode text; milestone_cycle integer; milestone_cancelled uuid;$new$),
    ('public.void_owner_cashier_stamp(uuid,uuid)', $old$  SELECT count(*) INTO available$old$,
      $new$  -- A correction to the current cycle can move the balance below an already earned threshold.
  IF adjustment<0 THEN
    milestone_cycle:=CASE WHEN reset.id IS NULL THEN c.completed_cycles+c.stamp_milestone_resets+1 ELSE reset.stamp_milestone_cycle END;
    IF EXISTS(SELECT 1 FROM public.customer_reward_instances r WHERE r.cafe_id=p_cafe AND r.loyalty_card_id=c.id
      AND r.metadata @> '{"stampMilestone":true}' AND r.metadata->>'cycleNumber'=milestone_cycle::text
      AND (r.metadata->>'stampNumber')::integer>balance+adjustment AND r.status='redeemed') THEN
      RETURN 'redeemed_reward';
    END IF;
    UPDATE public.customer_reward_instances r SET status='cancelled',updated_at=clock_timestamp()
      WHERE r.cafe_id=p_cafe AND r.loyalty_card_id=c.id AND r.metadata @> '{"stampMilestone":true}'
        AND r.metadata->>'cycleNumber'=milestone_cycle::text AND (r.metadata->>'stampNumber')::integer>balance+adjustment
        AND r.status IN ('available','expired') RETURNING r.id INTO milestone_cancelled;
  END IF;
  SELECT count(*) INTO available$new$),
    ('public.void_owner_cashier_stamp(uuid,uuid)', $old$-1,CASE WHEN cancelled IS NULL THEN 0 ELSE -1 END$old$,
      $new$-1,CASE WHEN coalesce(cancelled,milestone_cancelled) IS NULL THEN 0 ELSE -1 END$new$),
    ('public.void_owner_cashier_stamp(uuid,uuid)', $old$THEN 0 ELSE adjustment END,cancelled);$old$,
      $new$THEN 0 ELSE adjustment END,coalesce(cancelled,milestone_cancelled));$new$)
  ) AS edits(signature,needle,replacement) LOOP
    definition:=replace(pg_get_functiondef(edit.signature::regprocedure),chr(13),'');
    IF array_length(string_to_array(definition,edit.needle),1) IS DISTINCT FROM 2 THEN
      RAISE EXCEPTION 'Unexpected loyalty function: %',edit.signature;
    END IF;
    EXECUTE replace(definition,edit.needle,edit.replacement);
  END LOOP;
END $patch$;

-- Apply the requested offer to this confirmed account only. Other brands opt in from owner settings.
UPDATE public.cafe_loyalty_programs p SET stamp_milestone_at=5,stamp_milestone_percent=20,updated_at=now()
  FROM public.cafes c WHERE p.cafe_id=c.id AND c.id='cb32bc9f-998c-449c-a6b6-69daba4741fe'
    AND c.slug='brand-8700b85d85b9' AND p.points_mode='stamps' AND p.purchases_required=8;
NOTIFY pgrst,'reload schema';
COMMIT;
