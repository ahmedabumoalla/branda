-- A brand may ask for a longer wait between two stamps on the same card (user's word of
-- 2026-11-29). Until now only Al Farouj had one, written for it alone. This adds an optional
-- per-brand interval in minutes: NULL keeps today's behaviour for every brand, and Al Farouj keeps
-- its own rule untouched. Same shape as migration 20261127173000: the two stamp paths check before
-- writing, and a trigger on the ledger is the backstop for every other path.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

ALTER TABLE public.cafe_loyalty_experience
  ADD COLUMN stamp_interval_minutes integer CHECK (stamp_interval_minutes BETWEEN 1 AND 1440);

-- Callers lock the card before checking the ledger. Only credited stamps start an interval.
CREATE FUNCTION loyalty_read_private.brand_stamp_allowed(p_cafe uuid, p_card uuid, p_at timestamptz)
RETURNS boolean LANGUAGE sql VOLATILE SECURITY INVOKER SET search_path = '' AS $$
  SELECT NOT EXISTS (
    SELECT FROM public.cafe_loyalty_experience x
    JOIN public.loyalty_card_events e ON e.cafe_id = x.cafe_id
    WHERE x.cafe_id = p_cafe AND x.stamp_interval_minutes IS NOT NULL
      AND e.card_id = p_card AND e.stamps_added > 0
      AND e.created_at > p_at - make_interval(mins => x.stamp_interval_minutes)
  )
$$;
REVOKE ALL ON FUNCTION loyalty_read_private.brand_stamp_allowed(uuid, uuid, timestamptz) FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION loyalty_read_private.enforce_brand_stamp_interval()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_minutes integer;
BEGIN
  SELECT stamp_interval_minutes INTO v_minutes FROM public.cafe_loyalty_experience WHERE cafe_id = NEW.cafe_id;
  IF v_minutes IS NULL THEN RETURN NEW; END IF;
  PERFORM 1 FROM public.loyalty_cards WHERE id = NEW.card_id AND cafe_id = NEW.cafe_id FOR UPDATE;
  IF NOT loyalty_read_private.brand_stamp_allowed(NEW.cafe_id, NEW.card_id, clock_timestamp()) THEN
    RAISE EXCEPTION 'يُسمح بختم واحد لكل بطاقة كل % دقيقة', v_minutes;
  END IF;
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION loyalty_read_private.enforce_brand_stamp_interval() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER enforce_brand_stamp_interval BEFORE INSERT ON public.loyalty_card_events
  FOR EACH ROW WHEN (NEW.stamps_added > 0 AND NEW.cafe_id <> 'ec9b4415-b68e-4554-acbd-c918bd5cc2f2')
  EXECUTE FUNCTION loyalty_read_private.enforce_brand_stamp_interval();

DO $patch$
DECLARE
  signature regprocedure;
  original text;
  replacement text;
  definition text;
BEGIN
  FOR signature, original, replacement IN SELECT * FROM (VALUES
    ('public.apply_rast_loyalty_stamp(uuid,text,uuid,uuid,uuid)'::regprocedure,
     $old$ELSE EXISTS (SELECT 1 FROM public.loyalty_card_events WHERE card_id = v_card.id
        AND event_type = 'stamp' AND created_at > now() - interval '30 seconds') END) THEN$old$,
     $new$ELSE (NOT loyalty_read_private.brand_stamp_allowed(p_cafe_id, v_card.id, clock_timestamp())
        OR EXISTS (SELECT 1 FROM public.loyalty_card_events WHERE card_id = v_card.id
        AND event_type = 'stamp' AND created_at > now() - interval '30 seconds')) END) THEN$new$),
    ('brand_finance_private.stamp_sale_customer(uuid,uuid)'::regprocedure,
     $old$OR NOT loyalty_read_private.french_daily_stamp_allowed(s.cafe_id,c.id,1) THEN$old$,
     $new$OR NOT loyalty_read_private.brand_stamp_allowed(s.cafe_id, c.id, clock_timestamp())
      OR NOT loyalty_read_private.french_daily_stamp_allowed(s.cafe_id,c.id,1) THEN$new$)
  ) AS edits(target, old_text, new_text)
  LOOP
    definition := replace(pg_get_functiondef(signature), chr(13), '');
    IF array_length(string_to_array(definition, original), 1) IS DISTINCT FROM 2 THEN
      RAISE EXCEPTION 'Unexpected stamp function definition: %', signature;
    END IF;
    EXECUTE replace(definition, original, replacement);
  END LOOP;
END
$patch$;

-- The owner sets the interval through the WhatsApp agent. NULL returns to the platform's default.
CREATE FUNCTION public.agent_owner_set_stamp_interval(p_cafe uuid, p_phone text, p_minutes integer)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_owner uuid := whatsapp_agent_private.act_as_owner(p_cafe, p_phone);
BEGIN
  IF NOT public.brand_account_not_cancelled(p_cafe) OR NOT platform_access_private.service_enabled(p_cafe, 'loyalty') THEN
    RAISE EXCEPTION 'AGENT_LOYALTY_UNAVAILABLE' USING ERRCODE = '42501';
  END IF;
  IF p_cafe = 'ec9b4415-b68e-4554-acbd-c918bd5cc2f2' THEN RAISE EXCEPTION 'AGENT_INTERVAL_FIXED' USING ERRCODE = '42501'; END IF;
  IF p_minutes IS NOT NULL AND p_minutes NOT BETWEEN 1 AND 1440 THEN RAISE EXCEPTION 'AGENT_INTERVAL_INVALID' USING ERRCODE = '22023'; END IF;
  INSERT INTO public.cafe_loyalty_experience (cafe_id, stamp_interval_minutes) VALUES (p_cafe, p_minutes)
  ON CONFLICT (cafe_id) DO UPDATE SET stamp_interval_minutes = excluded.stamp_interval_minutes, updated_at = now();
  PERFORM whatsapp_agent_private.record(v_owner, p_cafe, 'whatsapp_agent_stamp_interval', 'cafe_loyalty_experience', jsonb_build_object('stampIntervalMinutes', p_minutes));
  RETURN p_minutes;
END $$;
REVOKE ALL ON FUNCTION public.agent_owner_set_stamp_interval(uuid, text, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.agent_owner_set_stamp_interval(uuid, text, integer) TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
