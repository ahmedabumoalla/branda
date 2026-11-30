-- The WhatsApp agent sets the card system (stamps or points), the points rate and how points are redeemed,
-- and the discount while collecting stamps, for an owner writing from the phone they sign in with.
-- User's word of 2026-11-30: «إيه خله يضبطها بنفسه». Like every agent_owner_* function, each one checks the
-- owner's sign-in phone, then runs the owner's own save from the «إدارة المكافآت» page and nothing else:
-- the same checks, the same validation trigger and the same conflict answer as the dashboard.
-- Service role only. Nothing is changed by this migration itself.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

-- «خصم أثناء جمع الأختام»: a stamp number and a percentage, or both NULL to turn it off.
CREATE FUNCTION public.agent_owner_set_stamp_milestone(p_cafe uuid, p_phone text, p_stamp integer, p_percent integer)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_owner uuid := whatsapp_agent_private.act_as_owner(p_cafe, p_phone);
BEGIN
  PERFORM public.set_stamp_milestone(p_cafe, p_stamp, p_percent);
  PERFORM whatsapp_agent_private.record(v_owner, p_cafe, 'whatsapp_agent_stamp_milestone', 'cafe_loyalty_programs',
    jsonb_build_object('stamp', p_stamp, 'percent', p_percent));
END $$;

-- «نظام بطاقة الولاء» and the points settings. p_expected is the program the caller read before deciding,
-- so a change made meanwhile from the dashboard is answered with PT409 instead of being overwritten.
-- The owner's save is chosen as the dashboard chooses it: the one that knows invoice credit when a credit
-- is given or was there before, else the plain one, which refuses a program that gained a credit meanwhile.
CREATE FUNCTION public.agent_owner_save_points_program(
  p_cafe uuid, p_phone text, p_mode text, p_rate_sar numeric, p_rate_quantity integer,
  p_milestones jsonb, p_credit jsonb, p_expected jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_owner uuid := whatsapp_agent_private.act_as_owner(p_cafe, p_phone);
  v_credit jsonb := NULLIF(p_credit, 'null'::jsonb);
BEGIN
  IF p_expected IS NULL OR jsonb_typeof(p_expected) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'AGENT_POINTS_EXPECTED_REQUIRED' USING ERRCODE = '22023';
  END IF;
  IF v_credit IS NOT NULL OR jsonb_typeof(p_expected->'credit') = 'object' THEN
    PERFORM public.save_loyalty_points_terms(p_cafe, p_mode, p_rate_sar, p_rate_quantity, p_milestones, p_expected, v_credit);
  ELSE
    PERFORM public.save_loyalty_points_program(p_cafe, p_mode, p_rate_sar, p_rate_quantity, p_milestones, p_expected);
  END IF;
  PERFORM whatsapp_agent_private.record(v_owner, p_cafe, 'whatsapp_agent_points_program', 'cafe_loyalty_programs',
    jsonb_build_object('mode', p_mode, 'rateSar', p_rate_sar, 'rateQuantity', p_rate_quantity, 'milestones', p_milestones, 'credit', v_credit));
END $$;

DO $grants$
DECLARE fn regprocedure;
BEGIN
  FOREACH fn IN ARRAY ARRAY[
    'public.agent_owner_set_stamp_milestone(uuid,text,integer,integer)'::regprocedure,
    'public.agent_owner_save_points_program(uuid,text,text,numeric,integer,jsonb,jsonb,jsonb)'::regprocedure
  ] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', fn);
  END LOOP;
END $grants$;

NOTIFY pgrst, 'reload schema';
COMMIT;
