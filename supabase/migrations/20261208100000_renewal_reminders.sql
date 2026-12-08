-- Renewal reminders on WhatsApp (user's word of 2026-12-08). A brand with more than ten loyalty cards whose period ends
-- within 72 hours, still on trial or paying without automatic renewal, is reminded 72, 48, 24 and 12 hours before,
-- with the payment link, until its owner answers. A saved card that fails to renew brings a message with the link and
-- the choice to try the card again («جدد»); an owner who asks to cancel stops the reminders and automatic renewal.
-- Everything here runs with the service role from the agent's job; nothing is reachable from a browser session.
BEGIN;

CREATE TABLE public.subscription_renewal_notices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  cafe_id uuid NOT NULL REFERENCES public.cafes(id) ON DELETE CASCADE,
  period_end timestamptz,
  stage text NOT NULL CHECK (stage IN ('72h', '48h', '24h', '12h', 'card_failed', 'retry_requested', 'retry_result')),
  attempt_id uuid,
  chat_id text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX subscription_renewal_notices_stage ON public.subscription_renewal_notices (cafe_id, period_end, stage) WHERE attempt_id IS NULL;
CREATE UNIQUE INDEX subscription_renewal_notices_attempt ON public.subscription_renewal_notices (attempt_id, stage) WHERE attempt_id IS NOT NULL;
CREATE INDEX subscription_renewal_notices_recent ON public.subscription_renewal_notices (cafe_id, created_at DESC);
ALTER TABLE public.subscription_renewal_notices ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.subscription_renewal_notices FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, DELETE ON public.subscription_renewal_notices TO service_role;

-- The owner asked to cancel: no reminder for that period. A later paid period has another end and is reminded again
CREATE TABLE public.subscription_renewal_optouts (
  cafe_id uuid NOT NULL REFERENCES public.cafes(id) ON DELETE CASCADE,
  period_end timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (cafe_id, period_end)
);
ALTER TABLE public.subscription_renewal_optouts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.subscription_renewal_optouts FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.subscription_renewal_optouts TO service_role;

-- The brand's current end: its standing plans share one end date
CREATE FUNCTION subscription_card_private.current_period_end(p_cafe_id uuid)
RETURNS timestamptz LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO '' AS $function$
  SELECT max(s.expires_at) FROM public.subscriptions s
  WHERE s.cafe_id = p_cafe_id AND s.status IN ('active', 'trialing') AND s.expires_at > now()
    AND (s.started_at IS NULL OR s.started_at <= now());
$function$;

-- Brands to remind, or to tell that their card failed. Ten cards or fewer, test accounts and owners without a phone
-- are filtered here or by the caller
CREATE FUNCTION public.renewal_reminder_candidates()
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO '' AS $function$
  WITH brand AS (
    SELECT c.id, c.name, c.slug, subscription_card_private.current_period_end(c.id) AS period_end
    FROM public.cafes c
    WHERE c.deleted_at IS NULL AND c.status = 'active' AND public.brand_account_not_cancelled(c.id)
      AND (SELECT count(*) FROM public.loyalty_cards l WHERE l.cafe_id = c.id) > 10
  ), failed AS (
    SELECT DISTINCT ON (a.cafe_id) a.cafe_id, a.id, a.try_number, a.updated_at
    FROM subscription_card_private.renewal_attempts a
    WHERE a.status = 'failed' AND a.request_id IS NOT NULL AND a.updated_at > now() - interval '4 days'
    ORDER BY a.cafe_id, a.updated_at DESC
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'cafeId', b.id, 'name', b.name, 'slug', b.slug, 'periodEnd', b.period_end,
    'ownerPhone', nullif(regexp_replace(coalesce(s.owner_phone, ''), '[^0-9]', '', 'g'), ''),
    'ownerName', nullif(trim(coalesce(s.owner_name, '')), ''),
    'trial', NOT EXISTS (SELECT 1 FROM public.subscriptions x WHERE x.cafe_id = b.id AND x.status = 'active' AND x.expires_at > now()),
    'autoRenew', EXISTS (SELECT 1 FROM subscription_card_private.cards k WHERE k.cafe_id = b.id AND k.auto_renew)
      AND EXISTS (SELECT 1 FROM subscription_card_private.renewable(b.id)),
    'optedOut', EXISTS (SELECT 1 FROM public.subscription_renewal_optouts o WHERE o.cafe_id = b.id AND o.period_end = b.period_end),
    'failedAttempt', CASE WHEN f.id IS NULL THEN NULL ELSE jsonb_build_object('id', f.id, 'try', f.try_number, 'at', f.updated_at) END
  )), '[]'::jsonb)
  FROM brand b
  LEFT JOIN public.cafe_settings s ON s.cafe_id = b.id
  LEFT JOIN failed f ON f.cafe_id = b.id
  WHERE (b.period_end IS NOT NULL AND b.period_end <= now() + interval '73 hours') OR f.id IS NOT NULL;
$function$;

-- The owner answered «جدد»: the saved card is tried again now. Only a card that renews automatically is charged; any
-- other case returns why, and the owner is sent to the payment page
CREATE FUNCTION public.agent_request_card_renewal(p_cafe_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $function$
DECLARE
  v_open subscription_card_private.renewal_attempts%ROWTYPE;
  v_failed subscription_card_private.renewal_attempts%ROWTYPE;
  v_due record;
  v_id uuid;
BEGIN
  IF p_cafe_id IS NULL THEN RETURN jsonb_build_object('result', 'nothing_due'); END IF;
  PERFORM 1 FROM public.cafes WHERE id = p_cafe_id AND deleted_at IS NULL FOR UPDATE;
  IF NOT FOUND OR public.brand_account_not_cancelled(p_cafe_id) IS NOT TRUE THEN RETURN jsonb_build_object('result', 'nothing_due'); END IF;
  IF NOT EXISTS (SELECT 1 FROM subscription_card_private.cards WHERE cafe_id = p_cafe_id AND token IS NOT NULL) THEN
    RETURN jsonb_build_object('result', 'no_card');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM subscription_card_private.cards WHERE cafe_id = p_cafe_id AND auto_renew) THEN
    RETURN jsonb_build_object('result', 'auto_renew_off');
  END IF;

  SELECT * INTO v_open FROM subscription_card_private.renewal_attempts
    WHERE cafe_id = p_cafe_id AND status IN ('queued', 'charging') ORDER BY created_at DESC LIMIT 1 FOR UPDATE;
  IF FOUND THEN
    IF v_open.status = 'queued' THEN
      UPDATE subscription_card_private.renewal_attempts SET available_at = now(), updated_at = now() WHERE id = v_open.id;
    END IF;
    RETURN jsonb_build_object('result', 'queued', 'attemptId', v_open.id);
  END IF;

  SELECT * INTO v_failed FROM subscription_card_private.renewal_attempts
    WHERE cafe_id = p_cafe_id AND status = 'failed' AND updated_at > now() - interval '4 days' ORDER BY updated_at DESC LIMIT 1;
  IF FOUND THEN
    IF v_failed.try_number >= 3 THEN RETURN jsonb_build_object('result', 'exhausted'); END IF;
    IF NOT EXISTS (SELECT 1 FROM subscription_card_private.renewable(p_cafe_id) x WHERE x.subscription_id = v_failed.subscription_id) THEN
      RETURN jsonb_build_object('result', 'nothing_due');
    END IF;
    INSERT INTO subscription_card_private.renewal_attempts (subscription_id, cafe_id, renews_from, amount_sar, try_number, available_at)
    VALUES (v_failed.subscription_id, p_cafe_id, v_failed.renews_from, v_failed.amount_sar, v_failed.try_number + 1, now())
    ON CONFLICT (subscription_id, renews_from, try_number) DO NOTHING
    RETURNING id INTO v_id;
    IF v_id IS NULL THEN RETURN jsonb_build_object('result', 'exhausted'); END IF;
    RETURN jsonb_build_object('result', 'queued', 'attemptId', v_id);
  END IF;

  -- No try yet: a renewable plan ending within three days, or ended in the last three, is charged now
  SELECT x.* INTO v_due FROM subscription_card_private.renewable(p_cafe_id) x
    WHERE x.expires_at <= now() + interval '3 days' AND x.expires_at > now() - interval '3 days'
      AND NOT EXISTS (SELECT 1 FROM subscription_card_private.renewal_attempts a WHERE a.subscription_id = x.subscription_id AND a.created_at > now() - interval '10 days')
    ORDER BY x.expires_at LIMIT 1;
  IF NOT FOUND THEN RETURN jsonb_build_object('result', 'nothing_due'); END IF;
  INSERT INTO subscription_card_private.renewal_attempts (subscription_id, cafe_id, renews_from, amount_sar, try_number, available_at)
  VALUES (v_due.subscription_id, p_cafe_id, v_due.expires_at, v_due.amount_sar, 1, now())
  ON CONFLICT (subscription_id, renews_from, try_number) DO NOTHING
  RETURNING id INTO v_id;
  IF v_id IS NULL THEN RETURN jsonb_build_object('result', 'nothing_due'); END IF;
  RETURN jsonb_build_object('result', 'queued', 'attemptId', v_id);
END;
$function$;

-- The owner answered «الغ الاشتراك»: no more reminders for this period, automatic renewal stops and a waiting try is
-- dropped. The period runs to its end and then closes, as the published cancellation policy says
CREATE FUNCTION public.agent_stop_subscription_renewal(p_cafe_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $function$
DECLARE
  v_end timestamptz;
  v_stopped boolean := false;
BEGIN
  IF p_cafe_id IS NULL THEN RAISE EXCEPTION 'Invalid brand'; END IF;
  PERFORM 1 FROM public.cafes WHERE id = p_cafe_id AND deleted_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Invalid brand'; END IF;
  v_end := subscription_card_private.current_period_end(p_cafe_id);
  IF v_end IS NOT NULL THEN
    INSERT INTO public.subscription_renewal_optouts (cafe_id, period_end) VALUES (p_cafe_id, v_end) ON CONFLICT DO NOTHING;
  END IF;
  UPDATE subscription_card_private.cards SET auto_renew = false, stopped_at = now(), updated_at = now()
    WHERE cafe_id = p_cafe_id AND auto_renew;
  v_stopped := FOUND;
  UPDATE subscription_card_private.renewal_attempts SET status = 'failed', message = 'stopped by the owner on WhatsApp', updated_at = now()
    WHERE cafe_id = p_cafe_id AND status = 'queued';
  PERFORM public.write_audit_log(p_cafe_id, 'owner_stop_subscription_renewal_whatsapp', 'cafes', p_cafe_id,
    jsonb_build_object('period_end', v_end, 'auto_renew_stopped', v_stopped));
  RETURN jsonb_build_object('periodEnd', v_end, 'autoRenewStopped', v_stopped);
END;
$function$;

-- Tries the owner asked for that have finished, and not yet reported back to the owner
CREATE FUNCTION public.renewal_requested_outcomes()
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO '' AS $function$
  SELECT coalesce(jsonb_agg(jsonb_build_object('cafeId', n.cafe_id, 'attemptId', n.attempt_id, 'chatId', n.chat_id, 'status', a.status,
    'name', c.name, 'periodEnd', subscription_card_private.current_period_end(n.cafe_id))), '[]'::jsonb)
  FROM public.subscription_renewal_notices n
  JOIN subscription_card_private.renewal_attempts a ON a.id = n.attempt_id
  JOIN public.cafes c ON c.id = n.cafe_id
  WHERE n.stage = 'retry_requested' AND n.created_at > now() - interval '3 days' AND a.status IN ('paid', 'failed')
    AND NOT EXISTS (SELECT 1 FROM public.subscription_renewal_notices r WHERE r.attempt_id = n.attempt_id AND r.stage = 'retry_result');
$function$;

REVOKE ALL ON FUNCTION subscription_card_private.current_period_end(uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.renewal_reminder_candidates(), public.agent_request_card_renewal(uuid),
  public.agent_stop_subscription_renewal(uuid), public.renewal_requested_outcomes() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.renewal_reminder_candidates(), public.agent_request_card_renewal(uuid),
  public.agent_stop_subscription_renewal(uuid), public.renewal_requested_outcomes() TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
