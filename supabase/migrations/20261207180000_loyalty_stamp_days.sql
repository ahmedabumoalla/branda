-- User 2026-12-07 for every brand, first asked by a Syrian salon: the owner chooses the weekdays on which stamps
-- are allowed. On other days no stamp is added from any path (cashier, wallet QR, finance sale) and the cashier sees
-- why. NULL means every day, as before. Days are 0 Sunday to 6 Saturday in the brand's local time
CREATE TABLE IF NOT EXISTS loyalty_audit_private.stamp_day_settings (
  cafe_id uuid PRIMARY KEY REFERENCES public.cafes(id) ON DELETE CASCADE,
  days smallint[] CHECK (days IS NULL OR (cardinality(days) BETWEEN 1 AND 6 AND days <@ ARRAY[0,1,2,3,4,5,6]::smallint[])),
  revision integer NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid
);
ALTER TABLE loyalty_audit_private.stamp_day_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON loyalty_audit_private.stamp_day_settings FROM PUBLIC, anon, authenticated;

-- The brand's clock from its account country. Arab Gulf and Levant brands share Riyadh time
CREATE OR REPLACE FUNCTION loyalty_audit_private.brand_time_zone(p_cafe uuid)
RETURNS text LANGUAGE sql STABLE SET search_path TO '' AS $$
  SELECT CASE (SELECT upper(coalesce(phone_country, 'SA')) FROM public.cafes WHERE id = p_cafe)
    WHEN 'AE' THEN 'Asia/Dubai' WHEN 'OM' THEN 'Asia/Muscat' WHEN 'EG' THEN 'Africa/Cairo'
    WHEN 'PS' THEN 'Asia/Hebron' WHEN 'IL' THEN 'Asia/Hebron' WHEN 'LB' THEN 'Asia/Beirut'
    WHEN 'MA' THEN 'Africa/Casablanca' WHEN 'DZ' THEN 'Africa/Algiers' WHEN 'TN' THEN 'Africa/Tunis'
    WHEN 'LY' THEN 'Africa/Tripoli' WHEN 'SD' THEN 'Africa/Khartoum' WHEN 'TR' THEN 'Europe/Istanbul'
    WHEN 'NO' THEN 'Europe/Oslo' WHEN 'NL' THEN 'Europe/Amsterdam' WHEN 'GB' THEN 'Europe/London'
    WHEN 'DE' THEN 'Europe/Berlin' WHEN 'SE' THEN 'Europe/Stockholm' WHEN 'DK' THEN 'Europe/Copenhagen'
    WHEN 'FR' THEN 'Europe/Paris' WHEN 'BE' THEN 'Europe/Brussels'
    ELSE 'Asia/Riyadh' END
$$;

CREATE OR REPLACE FUNCTION loyalty_audit_private.stamp_day_allowed(p_cafe uuid, p_at timestamptz)
RETURNS boolean LANGUAGE sql STABLE SET search_path TO '' AS $$
  SELECT coalesce((
    SELECT s.days IS NULL OR extract(dow FROM p_at AT TIME ZONE loyalty_audit_private.brand_time_zone(p_cafe))::smallint = ANY (s.days)
    FROM loyalty_audit_private.stamp_day_settings s WHERE s.cafe_id = p_cafe), true)
$$;

-- Every stamp passes this row; the message is mapped to stamp_day_closed for the cashier screens
CREATE OR REPLACE FUNCTION loyalty_audit_private.enforce_stamp_days()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
BEGIN
  IF NOT loyalty_audit_private.stamp_day_allowed(NEW.cafe_id, clock_timestamp()) THEN
    RAISE EXCEPTION 'Stamp day closed' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS enforce_stamp_days ON public.loyalty_card_events;
CREATE TRIGGER enforce_stamp_days BEFORE INSERT ON public.loyalty_card_events
  FOR EACH ROW WHEN (NEW.stamps_added > 0) EXECUTE FUNCTION loyalty_audit_private.enforce_stamp_days();

-- Paths that check before stamping (finance sales, wallet scans) skip quietly on a closed day instead of failing the sale
CREATE OR REPLACE FUNCTION loyalty_read_private.brand_stamp_allowed(p_cafe uuid, p_card uuid, p_at timestamp with time zone)
 RETURNS boolean
 LANGUAGE sql
 SET search_path TO ''
AS $function$
  SELECT loyalty_audit_private.stamp_day_allowed(p_cafe, p_at) AND NOT EXISTS (
    SELECT FROM public.cafe_loyalty_experience x
    JOIN public.loyalty_card_events e ON e.cafe_id = x.cafe_id
    WHERE x.cafe_id = p_cafe AND x.stamp_interval_minutes IS NOT NULL
      AND e.card_id = p_card AND e.stamps_added > 0
      AND e.created_at > p_at - make_interval(mins => x.stamp_interval_minutes)
  )
$function$;

-- Owner and platform admin read (p_revision NULL) or save. Saving all seven days or none stores NULL (every day)
CREATE OR REPLACE FUNCTION public.loyalty_stamp_days_settings(p_cafe uuid, p_days smallint[] DEFAULT NULL, p_revision integer DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE cfg loyalty_audit_private.stamp_day_settings; v_days smallint[];
BEGIN
  IF auth.uid() IS NULL OR NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = auth.uid() AND status = 'active')
     OR (public.is_cafe_owner(p_cafe) OR public.is_platform_admin()) IS NOT TRUE
     OR public.brand_account_not_cancelled(p_cafe) IS NOT TRUE OR platform_access_private.service_enabled(p_cafe, 'loyalty') IS NOT TRUE
  THEN RAISE EXCEPTION 'Forbidden' USING ERRCODE = '42501'; END IF;
  IF p_revision IS NOT NULL THEN
    SELECT array_agg(DISTINCT d ORDER BY d) INTO v_days FROM unnest(coalesce(p_days, '{}'::smallint[])) d;
    IF EXISTS (SELECT 1 FROM unnest(coalesce(v_days, '{}'::smallint[])) d WHERE d NOT BETWEEN 0 AND 6) THEN RAISE EXCEPTION 'Invalid days' USING ERRCODE = '22023'; END IF;
    IF coalesce(cardinality(v_days), 0) IN (0, 7) THEN v_days := NULL; END IF;
    INSERT INTO loyalty_audit_private.stamp_day_settings(cafe_id) VALUES (p_cafe) ON CONFLICT DO NOTHING;
    UPDATE loyalty_audit_private.stamp_day_settings SET days = v_days, revision = revision + 1, updated_at = now(), updated_by = auth.uid()
      WHERE cafe_id = p_cafe AND revision = p_revision RETURNING * INTO cfg;
    IF NOT FOUND THEN RAISE EXCEPTION 'Stale revision' USING ERRCODE = '40001'; END IF;
  ELSE
    SELECT * INTO cfg FROM loyalty_audit_private.stamp_day_settings WHERE cafe_id = p_cafe;
  END IF;
  RETURN jsonb_build_object('days', to_jsonb(cfg.days), 'revision', coalesce(cfg.revision, 0), 'timeZone', loyalty_audit_private.brand_time_zone(p_cafe));
END $$;
REVOKE ALL ON FUNCTION public.loyalty_stamp_days_settings(uuid, smallint[], integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.loyalty_stamp_days_settings(uuid, smallint[], integer) TO authenticated;

-- The WhatsApp agent sets the same days for the owner it is talking to (same checks as its other owner settings)
CREATE OR REPLACE FUNCTION public.agent_owner_set_stamp_days(p_cafe uuid, p_phone text, p_days smallint[])
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE v_owner uuid := whatsapp_agent_private.act_as_owner(p_cafe, p_phone); v_days smallint[];
BEGIN
  IF NOT public.brand_account_not_cancelled(p_cafe) OR NOT platform_access_private.service_enabled(p_cafe, 'loyalty') THEN
    RAISE EXCEPTION 'AGENT_LOYALTY_UNAVAILABLE' USING ERRCODE = '42501';
  END IF;
  SELECT array_agg(DISTINCT d ORDER BY d) INTO v_days FROM unnest(coalesce(p_days, '{}'::smallint[])) d;
  IF EXISTS (SELECT 1 FROM unnest(coalesce(v_days, '{}'::smallint[])) d WHERE d NOT BETWEEN 0 AND 6) THEN RAISE EXCEPTION 'AGENT_DAYS_INVALID' USING ERRCODE = '22023'; END IF;
  IF coalesce(cardinality(v_days), 0) IN (0, 7) THEN v_days := NULL; END IF;
  INSERT INTO loyalty_audit_private.stamp_day_settings(cafe_id, days, revision, updated_by) VALUES (p_cafe, v_days, 1, v_owner)
  ON CONFLICT (cafe_id) DO UPDATE SET days = excluded.days, revision = loyalty_audit_private.stamp_day_settings.revision + 1, updated_at = now(), updated_by = v_owner;
  PERFORM whatsapp_agent_private.record(v_owner, p_cafe, 'whatsapp_agent_stamp_days', 'loyalty_stamp_days', jsonb_build_object('days', v_days));
  RETURN jsonb_build_object('days', to_jsonb(v_days));
END $$;
REVOKE ALL ON FUNCTION public.agent_owner_set_stamp_days(uuid, text, smallint[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.agent_owner_set_stamp_days(uuid, text, smallint[]) TO service_role;

-- Cashier screens: the closed day reaches them as its own reason instead of a generic failure
DO $m$
DECLARE f regprocedure; d text;
BEGIN
  FOREACH f IN ARRAY ARRAY['employee_access_private.execute_loyalty_before_policy(text,text,uuid,text)'::regprocedure,
                           'loyalty_read_private.process_one_before_employee_policy(uuid,uuid)'::regprocedure] LOOP
    d := pg_get_functiondef(f);
    IF position('''Stamp day closed''' IN d) = 0 THEN
      IF position('WHEN ''Daily stamp limit reached'' THEN ''daily_stamp_limit''' IN d) = 0 THEN RAISE EXCEPTION 'mapping anchor missing in %', f; END IF;
      EXECUTE replace(d, 'WHEN ''Daily stamp limit reached'' THEN ''daily_stamp_limit''',
        'WHEN ''Daily stamp limit reached'' THEN ''daily_stamp_limit'' WHEN ''Stamp day closed'' THEN ''stamp_day_closed''');
    END IF;
  END LOOP;
END $m$;
