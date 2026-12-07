-- User's word of 2026-12-07 («فعل ميزة مدة انتهاء الاختام وتصفير العداد زي ما سوينا في الفروج الشامي في الامارات لكل البراندات»):
-- the stamp inactivity period, built for Al Farouj, opens to every brand. Off until an owner sets a period.
CREATE OR REPLACE FUNCTION public.loyalty_stamp_inactivity_settings(p_cafe uuid, p_days integer DEFAULT NULL::integer, p_revision integer DEFAULT NULL::integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE cfg loyalty_audit_private.stamp_inactivity_settings;
BEGIN
  IF auth.uid() IS NULL OR NOT EXISTS (SELECT 1 FROM public.profiles WHERE id=auth.uid() AND status='active')
     OR (public.is_cafe_owner(p_cafe) OR public.is_platform_admin()) IS NOT TRUE
     OR public.brand_account_not_cancelled(p_cafe) IS NOT TRUE OR platform_access_private.service_enabled(p_cafe,'loyalty') IS NOT TRUE
  THEN RAISE EXCEPTION 'Forbidden' USING ERRCODE='42501'; END IF;
  IF p_revision IS NULL THEN
    SELECT * INTO cfg FROM loyalty_audit_private.stamp_inactivity_settings WHERE cafe_id=p_cafe;
  ELSE
    IF p_days IS NOT NULL AND p_days NOT BETWEEN 1 AND 3650 THEN RAISE EXCEPTION 'Invalid days' USING ERRCODE='22023'; END IF;
    INSERT INTO loyalty_audit_private.stamp_inactivity_settings(cafe_id) VALUES(p_cafe) ON CONFLICT DO NOTHING;
    UPDATE loyalty_audit_private.stamp_inactivity_settings SET days=p_days,revision=revision+1
      WHERE cafe_id=p_cafe AND revision=p_revision RETURNING * INTO cfg;
    IF NOT FOUND THEN RAISE EXCEPTION 'Stale revision' USING ERRCODE='40001'; END IF;
  END IF;
  RETURN jsonb_build_object('days',cfg.days,'revision',coalesce(cfg.revision,0));
END $function$;

CREATE OR REPLACE FUNCTION loyalty_audit_private.expire_stamp_counter(p_card uuid)
 RETURNS loyalty_cards
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
DECLARE c public.loyalty_cards; cfg loyalty_audit_private.stamp_inactivity_settings; last_stamp timestamptz;
BEGIN
  SELECT * INTO STRICT c FROM public.loyalty_cards WHERE id=p_card FOR UPDATE;
  IF c.status <> 'active' OR c.stamps_in_cycle <= 0 THEN RETURN c; END IF;
  SELECT s.* INTO cfg FROM loyalty_audit_private.stamp_inactivity_settings s
    JOIN public.cafe_loyalty_programs p ON p.cafe_id=s.cafe_id AND p.enabled AND p.points_mode='stamps'
    WHERE s.cafe_id=c.cafe_id AND s.days IS NOT NULL AND public.brand_account_not_cancelled(s.cafe_id)
      AND platform_access_private.service_enabled(s.cafe_id,'loyalty') FOR SHARE OF s;
  IF cfg.days IS NULL THEN RETURN c; END IF;
  last_stamp := loyalty_audit_private.last_stamp_at(c);
  IF last_stamp <= statement_timestamp() - cfg.days * interval '24 hours' THEN
    INSERT INTO loyalty_audit_private.stamp_inactivity_resets(cafe_id,card_id,stamps_before,last_stamp_at,days)
      VALUES(c.cafe_id,c.id,c.stamps_in_cycle,last_stamp,cfg.days);
    -- The existing card update trigger enqueues a quiet wallet sync in this transaction.
    UPDATE public.loyalty_cards SET stamps_in_cycle=0,updated_at=clock_timestamp()
      WHERE id=c.id AND cafe_id=c.cafe_id RETURNING * INTO c;
  END IF;
  RETURN c;
END $function$;

CREATE OR REPLACE FUNCTION loyalty_audit_private.sweep_stamp_inactivity()
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
DECLARE cfg loyalty_audit_private.stamp_inactivity_settings; target uuid; budget integer := 250;
BEGIN
  -- Every brand with a configured period (user's word of 2026-12-07), at most 250 cards a run across all brands
  FOR cfg IN SELECT s.* FROM loyalty_audit_private.stamp_inactivity_settings s
    JOIN public.cafe_loyalty_programs p ON p.cafe_id=s.cafe_id AND p.enabled AND p.points_mode='stamps'
    WHERE s.days IS NOT NULL AND public.brand_account_not_cancelled(s.cafe_id)
      AND platform_access_private.service_enabled(s.cafe_id,'loyalty') ORDER BY s.cafe_id FOR SHARE OF s
  LOOP
    EXIT WHEN budget <= 0;
    FOR target IN SELECT c.id FROM public.loyalty_cards c
      WHERE c.cafe_id=cfg.cafe_id AND c.status='active' AND c.stamps_in_cycle>0
        AND loyalty_audit_private.last_stamp_at(c) <= statement_timestamp() - cfg.days * interval '24 hours'
      ORDER BY c.id LIMIT budget FOR UPDATE OF c SKIP LOCKED
    LOOP
      PERFORM loyalty_audit_private.expire_stamp_counter(target);
      budget := budget - 1;
    END LOOP;
  END LOOP;
END $function$;

CREATE OR REPLACE FUNCTION public.apply_rast_loyalty_stamp(p_cafe_id uuid, p_card_code text, p_request_id uuid, p_cashier_id uuid, p_actor_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_card public.loyalty_cards%ROWTYPE; v_program public.cafe_loyalty_programs%ROWTYPE;
  v_request public.loyalty_scan_requests%ROWTYPE; v_result jsonb; v_reward boolean;
  v_rewards integer; v_stamps integer; v_event_id uuid; v_code text := upper(btrim(p_card_code));
  v_reward_code text; v_expires_at timestamptz;
BEGIN
  IF p_request_id IS NULL OR v_code IS NULL OR char_length(v_code) NOT BETWEEN 4 AND 100 THEN
    RAISE EXCEPTION 'Invalid scan request';
  END IF;
  -- Serializes a request even if an attacker reuses its id for a different card.
  PERFORM pg_advisory_xact_lock(hashtextextended(p_cafe_id::text || p_request_id::text, 0));
  SELECT * INTO v_request FROM public.loyalty_scan_requests WHERE cafe_id = p_cafe_id AND request_id = p_request_id;
  IF FOUND THEN
    IF v_request.operation <> 'stamp' OR v_request.target_code <> v_code
      OR v_request.cashier_id IS DISTINCT FROM p_cashier_id OR v_request.actor_id IS DISTINCT FROM p_actor_id THEN
      RAISE EXCEPTION 'Scan request conflict';
    END IF;
    RETURN v_request.result || jsonb_build_object('replayed', true);
  END IF;
  SELECT p.* INTO v_program FROM public.cafe_loyalty_programs p
    JOIN public.cafes c ON c.id = p.cafe_id AND platform_access_private.service_enabled(c.id,'loyalty') AND c.deleted_at IS NULL
    WHERE p.cafe_id = p_cafe_id AND p.enabled FOR SHARE OF p;
  IF NOT FOUND THEN RAISE EXCEPTION 'Loyalty program disabled'; END IF;
  SELECT lc.* INTO v_card FROM public.loyalty_cards lc JOIN public.customer_profiles cp
    ON cp.id=lc.customer_profile_id AND cp.cafe_id=lc.cafe_id AND cp.status='active' AND cp.blocked_at IS NULL
    WHERE lc.cafe_id = p_cafe_id AND upper(lc.card_code) = v_code AND lc.status = 'active'
    FOR UPDATE OF lc FOR SHARE OF cp;
  IF NOT FOUND THEN RAISE EXCEPTION 'Loyalty card not found'; END IF;
  -- A camera may repeatedly decode the same static Wallet QR. Fresh request ids
  -- do not bypass this short guard; a cashier still authorizes each real purchase.
  IF (CASE WHEN p_cafe_id = 'ec9b4415-b68e-4554-acbd-c918bd5cc2f2'
      THEN NOT loyalty_read_private.farouj_stamp_allowed(v_card.id, clock_timestamp())
      ELSE (NOT loyalty_read_private.brand_stamp_allowed(p_cafe_id, v_card.id, clock_timestamp())
        OR EXISTS (SELECT 1 FROM public.loyalty_card_events WHERE card_id = v_card.id
        AND event_type = 'stamp' AND created_at > now() - interval '30 seconds')) END) THEN
    v_result := jsonb_build_object('status', 'recent_scan', 'cardCode', v_card.card_code,
      'customerName', v_card.customer_name, 'stampsInCycle', v_card.stamps_in_cycle,
      'purchasesRequired', v_program.purchases_required, 'availableRewards', v_card.available_rewards,
      'rewardIssued', false, 'rewardName', v_program.reward_name);
    INSERT INTO public.loyalty_scan_requests(cafe_id,request_id,operation,target_code,cashier_id,actor_id,result)
      VALUES(p_cafe_id,p_request_id,'stamp',v_code,p_cashier_id,p_actor_id,v_result);
    RETURN v_result;
  END IF;
  SELECT count(*) INTO v_rewards FROM public.customer_reward_instances
    WHERE cafe_id = p_cafe_id AND loyalty_card_id = v_card.id AND status = 'available'
    AND (expires_at IS NULL OR expires_at > now());
  v_card := loyalty_audit_private.expire_stamp_counter(v_card.id); v_stamps := v_card.stamps_in_cycle + 1;
  v_reward := v_stamps >= v_program.purchases_required;
  IF v_reward THEN v_stamps := 0; v_rewards := v_rewards + 1; END IF;
  UPDATE public.loyalty_cards SET stamps_in_cycle = v_stamps, available_rewards = v_rewards,
    total_purchases = total_purchases + 1, completed_cycles = completed_cycles + CASE WHEN v_reward THEN 1 ELSE 0 END,
    last_used_at = now(), updated_at = now() WHERE id = v_card.id;
  INSERT INTO public.loyalty_card_events(cafe_id,card_id,cashier_id,performed_by,event_type,invoice_barcode,
    stamps_added,reward_delta,stamps_after,rewards_after)
  VALUES (p_cafe_id,v_card.id,p_cashier_id,p_actor_id,'stamp','SCAN-' || p_request_id::text,
    1,CASE WHEN v_reward THEN 1 ELSE 0 END,v_stamps,v_rewards) RETURNING id,rewards_after INTO v_event_id,v_rewards;
  IF v_reward THEN
    SELECT reward_code, expires_at INTO v_reward_code, v_expires_at FROM public.customer_reward_instances
      WHERE source_type = 'loyalty' AND source_id = v_event_id;
  END IF;
  v_result := jsonb_build_object('status',CASE WHEN v_reward THEN 'reward_issued' ELSE 'stamped' END,
    'cardCode',v_card.card_code,'customerName',v_card.customer_name,'stampsInCycle',v_stamps,
    'purchasesRequired',v_program.purchases_required,'availableRewards',v_rewards,
    'rewardIssued',v_reward,'rewardName',v_program.reward_name,'rewardCode',v_reward_code,'expiresAt',v_expires_at);
  INSERT INTO public.loyalty_scan_requests(cafe_id,request_id,operation,target_code,cashier_id,actor_id,result)
    VALUES(p_cafe_id,p_request_id,'stamp',v_code,p_cashier_id,p_actor_id,v_result);
  IF p_cashier_id IS NOT NULL THEN
    INSERT INTO public.cafe_cashier_activity_logs(cafe_id,cashier_id,action_type,target_type,target_id,details)
      VALUES(p_cafe_id,p_cashier_id,'loyalty_stamp','loyalty_card',v_card.id,v_result);
  END IF;
  RETURN v_result;
END;
$function$;

CREATE OR REPLACE FUNCTION public.record_loyalty_card_operation_legacy(p_cafe_id uuid, p_card_code text, p_invoice_barcode text, p_invoice_amount numeric, p_operation text, p_cashier_session_token text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_card public.loyalty_cards%ROWTYPE;
  v_program public.cafe_loyalty_programs%ROWTYPE;
  v_cashier_id uuid;
  v_stamp_delta integer := 0;
  v_reward_delta integer := 0;
  v_new_stamps integer;
  v_new_rewards integer;
  v_activity text;
BEGIN IF p_cashier_session_token IS NOT NULL THEN PERFORM platform_access_private.assert_cashier_loyalty(p_cashier_session_token); END IF;
  IF p_cashier_session_token IS NOT NULL THEN
    SELECT cs.cashier_id
    INTO v_cashier_id
    FROM public.cafe_cashier_sessions cs
    WHERE cs.token = p_cashier_session_token
      AND cs.cafe_id = p_cafe_id
      AND cs.expires_at > now()
      AND cs.revoked_at IS NULL
    LIMIT 1;

    IF v_cashier_id IS NULL THEN
      RAISE EXCEPTION 'Invalid cashier session';
    END IF;
  ELSIF NOT (public.has_cafe_permission(p_cafe_id, 'loyalty') OR public.is_platform_admin()) THEN
    RAISE EXCEPTION 'Forbidden';
  END IF;

  SELECT *
  INTO v_program
  FROM public.cafe_loyalty_programs
  WHERE cafe_id = p_cafe_id
    AND enabled = true;

  IF v_program.cafe_id IS NULL THEN
    RAISE EXCEPTION 'Loyalty program disabled';
  END IF;

  SELECT *
  INTO v_card
  FROM public.loyalty_cards
  WHERE cafe_id = p_cafe_id
    AND upper(card_code) = upper(btrim(p_card_code))
    AND status = 'active'
  LIMIT 1;

  IF v_card.id IS NULL THEN
    IF v_cashier_id IS NOT NULL THEN
      INSERT INTO public.cafe_cashier_activity_logs (
        cafe_id, cashier_id, action_type, target_type, invoice_barcode, details
      )
      VALUES (
        p_cafe_id,
        v_cashier_id,
        'scan_failed',
        'loyalty_card',
        NULLIF(btrim(p_invoice_barcode), ''),
        jsonb_build_object('cardCode', p_card_code, 'reason', 'card_not_found')
      );
    END IF;
    RAISE EXCEPTION 'Loyalty card not found';
  END IF;

  
    SELECT * INTO STRICT v_card FROM public.loyalty_cards WHERE id=v_card.id AND cafe_id=p_cafe_id FOR UPDATE;
      IF v_card.status<>'active' THEN RAISE EXCEPTION 'Loyalty card suspended'; END IF;
    IF p_operation = 'stamp' THEN
    v_stamp_delta := 1;
    v_card := loyalty_audit_private.expire_stamp_counter(v_card.id); v_new_stamps := v_card.stamps_in_cycle + 1;
    v_new_rewards := v_card.available_rewards;
    v_activity := 'loyalty_stamp';

    IF v_new_stamps >= v_program.purchases_required THEN
      v_new_stamps := 0;
      v_new_rewards := v_new_rewards + 1;
      v_reward_delta := 1;

      UPDATE public.loyalty_cards
      SET stamps_in_cycle = v_new_stamps,
          completed_cycles = completed_cycles + 1,
          available_rewards = v_new_rewards,
          total_purchases = total_purchases + 1,
          last_used_at = now(),
          updated_at = now()
      WHERE id = v_card.id;
    ELSE
      UPDATE public.loyalty_cards
      SET stamps_in_cycle = v_new_stamps,
          total_purchases = total_purchases + 1,
          last_used_at = now(),
          updated_at = now()
      WHERE id = v_card.id;
    END IF;

  ELSIF p_operation = 'redeem' THEN
    IF v_card.available_rewards < 1 THEN
      RAISE EXCEPTION 'No available rewards';
    END IF;

    v_new_stamps := v_card.stamps_in_cycle;
    v_new_rewards := v_card.available_rewards - 1;
    v_reward_delta := -1;
    v_activity := 'loyalty_redeem';

    UPDATE public.loyalty_cards
    SET available_rewards = v_new_rewards,
        last_used_at = now(),
        updated_at = now()
    WHERE id = v_card.id;
  ELSE
    RAISE EXCEPTION 'Invalid operation';
  END IF;

  INSERT INTO public.loyalty_card_events (
    cafe_id, card_id, cashier_id, performed_by, event_type, invoice_barcode,
    invoice_amount, stamps_added, reward_delta, stamps_after, rewards_after
  )
  VALUES (
    p_cafe_id, v_card.id, v_cashier_id, auth.uid(), p_operation, NULLIF(btrim(p_invoice_barcode), ''),
    p_invoice_amount, v_stamp_delta, v_reward_delta, v_new_stamps, v_new_rewards
  );

  IF v_cashier_id IS NOT NULL THEN
    INSERT INTO public.cafe_cashier_activity_logs (
      cafe_id, cashier_id, action_type, target_type, target_id, invoice_barcode, details
    )
    VALUES (
      p_cafe_id,
      v_cashier_id,
      v_activity,
      'loyalty_card',
      v_card.id,
      NULLIF(btrim(p_invoice_barcode), ''),
      jsonb_build_object(
        'customerName', v_card.customer_name,
        'cardCode', v_card.card_code,
        'operation', p_operation,
        'stampsAfter', v_new_stamps,
        'rewardsAfter', v_new_rewards,
        'rewardIssued', v_reward_delta = 1,
        'invoiceAmount', p_invoice_amount
      )
    );
  END IF;

  RETURN jsonb_build_object(
    'customerName', v_card.customer_name,
    'cardCode', v_card.card_code,
    'operation', p_operation,
    'stampsInCycle', v_new_stamps,
    'purchasesRequired', v_program.purchases_required,
    'availableRewards', v_new_rewards,
    'rewardIssued', v_reward_delta = 1,
    'rewardName', v_program.reward_name
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.void_owner_cashier_stamp(p_cafe uuid, p_activity uuid)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  a public.loyalty_activity_events; e public.loyalty_card_events; c public.loyalty_cards;
  reset loyalty_audit_private.stamp_inactivity_resets; reward public.customer_reward_instances;
  balance integer; threshold integer; adjustment integer:=-1; cancelled uuid; available integer;
  void_id uuid; barcode text; milestone_cycle integer; milestone_cancelled uuid;
BEGIN
  IF NOT loyalty_audit_private.loyalty_owner(p_cafe) THEN RAISE EXCEPTION 'Forbidden' USING ERRCODE='42501'; END IF;
  SELECT * INTO a FROM public.loyalty_activity_events WHERE id=p_activity AND cafe_id=p_cafe AND kind='stamp' AND outcome='success';
  IF a.source_event_id IS NULL THEN RETURN 'unavailable'; END IF;
  SELECT * INTO e FROM public.loyalty_card_events WHERE id=a.source_event_id AND cafe_id=p_cafe AND card_id=a.card_id AND event_type='stamp' AND stamps_added=1;
  IF NOT FOUND THEN RETURN 'unavailable'; END IF;
  SELECT * INTO c FROM public.loyalty_cards WHERE cafe_id=p_cafe AND id=e.card_id FOR UPDATE;
  IF NOT FOUND THEN RETURN 'unavailable'; END IF;
  IF EXISTS(SELECT 1 FROM loyalty_audit_private.stamp_voids WHERE cafe_id=p_cafe AND source_event_id=e.id) THEN RETURN 'already_void'; END IF;
  IF e.invoice_barcode IS NOT NULL AND EXISTS(SELECT 1 FROM public.loyalty_card_events v WHERE v.cafe_id=p_cafe AND v.card_id=e.card_id AND v.event_type='void' AND v.invoice_barcode=e.invoice_barcode AND v.created_at>=e.created_at) THEN RETURN 'already_void'; END IF;

  -- Expire a due cycle before allocating the correction. A reset separates historical and current balances.
  c:=loyalty_audit_private.expire_stamp_counter(c.id);
  SELECT * INTO reset FROM loyalty_audit_private.stamp_inactivity_resets
    WHERE cafe_id=p_cafe AND card_id=c.id AND reset_at>a.occurred_at ORDER BY reset_at,id LIMIT 1;
  IF reset.id IS NULL THEN balance:=c.stamps_in_cycle;
  ELSE SELECT reset.stamps_before+coalesce(sum(v.reset_balance_delta),0) INTO balance FROM loyalty_audit_private.stamp_voids v WHERE v.cafe_id=p_cafe AND v.reset_id=reset.id;
  END IF;

  -- The first award closing this stamp's cycle owns its historical threshold.
  SELECT r.* INTO reward FROM public.loyalty_activity_events awarded
    JOIN public.customer_reward_instances r ON r.cafe_id=awarded.cafe_id AND r.loyalty_card_id=awarded.card_id
       AND r.source_type='loyalty' AND r.source_id=awarded.source_event_id
    WHERE awarded.cafe_id=p_cafe AND awarded.card_id=c.id AND awarded.kind='stamp' AND awarded.outcome='success'
      AND NOT (r.metadata @> '{"stampMilestone":true}') AND awarded.rewards_delta>0 AND awarded.occurred_at>=a.occurred_at
      AND (reset.id IS NULL OR awarded.occurred_at<reset.reset_at)
      AND NOT EXISTS(SELECT 1 FROM loyalty_audit_private.stamp_voids v WHERE v.cafe_id=p_cafe AND v.cancelled_reward_id=r.id)
    ORDER BY awarded.occurred_at,awarded.id LIMIT 1 FOR UPDATE OF r;
  IF reward.status='redeemed' THEN RETURN 'redeemed_reward'; END IF;
  IF c.total_purchases<1 OR balance<0 THEN RETURN 'unavailable'; END IF;
  IF balance=0 THEN
    IF reward.id IS NULL OR reward.status NOT IN ('available','expired') OR c.completed_cycles<1 THEN RETURN 'unavailable'; END IF;
    IF coalesce(reward.metadata->>'purchasesRequired','') !~ '^[1-9][0-9]{0,5}$' THEN RETURN 'unavailable'; END IF;
    threshold:=(reward.metadata->>'purchasesRequired')::integer;
    adjustment:=threshold-1;
    UPDATE public.customer_reward_instances SET status='cancelled',updated_at=clock_timestamp() WHERE id=reward.id AND cafe_id=p_cafe;
    cancelled:=reward.id;
  END IF;
  -- A correction to the current cycle can move the balance below an already earned threshold.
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
  SELECT count(*) INTO available FROM public.customer_reward_instances WHERE cafe_id=p_cafe AND loyalty_card_id=c.id
    AND status='available' AND (expires_at IS NULL OR expires_at>now());
  UPDATE public.loyalty_cards SET stamps_in_cycle=stamps_in_cycle+CASE WHEN reset.id IS NULL THEN adjustment ELSE 0 END,
    completed_cycles=completed_cycles-CASE WHEN cancelled IS NULL THEN 0 ELSE 1 END,
    total_purchases=total_purchases-1,available_rewards=available,updated_at=clock_timestamp()
    WHERE id=c.id AND cafe_id=p_cafe RETURNING * INTO c;
  -- Existing reporting keys voids by invoice barcode. Only reuse a unique, non-ambiguous barcode.
  IF e.invoice_barcode IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.loyalty_card_events other
    WHERE other.cafe_id=p_cafe AND other.card_id=c.id AND other.event_type='stamp' AND other.invoice_barcode=e.invoice_barcode AND other.id<>e.id)
  THEN barcode:=e.invoice_barcode; END IF;
  INSERT INTO public.loyalty_card_events(cafe_id,card_id,performed_by,event_type,invoice_barcode,stamps_added,reward_delta,stamps_after,rewards_after,note)
    VALUES(p_cafe,c.id,auth.uid(),'void',barcode,-1,CASE WHEN coalesce(cancelled,milestone_cancelled) IS NULL THEN 0 ELSE -1 END,c.stamps_in_cycle,available,'Owner reversed stamp '||e.id)
    RETURNING id INTO void_id;
  INSERT INTO loyalty_audit_private.stamp_voids(cafe_id,activity_id,source_event_id,void_event_id,card_id,owner_id,reset_id,reset_balance_delta,cancelled_reward_id)
    VALUES(p_cafe,a.id,e.id,void_id,c.id,auth.uid(),reset.id,CASE WHEN reset.id IS NULL THEN 0 ELSE adjustment END,coalesce(cancelled,milestone_cancelled));
  RETURN 'voided';
END $function$;

