BEGIN;
SET LOCAL lock_timeout='5s';
ALTER TABLE public.wallet_notification_jobs
  ADD COLUMN private_customer_id uuid,
  DROP CONSTRAINT wallet_notification_jobs_kind_check,
  DROP CONSTRAINT wallet_notification_jobs_check,
  ADD CONSTRAINT wallet_job_target CHECK (
    (kind='sync' AND card_id IS NOT NULL AND private_customer_id IS NULL)
    OR (kind='message' AND card_id IS NULL AND private_customer_id IS NULL AND title IS NOT NULL AND body IS NOT NULL)
    OR (kind='private_message' AND card_id IS NOT NULL AND private_customer_id IS NOT NULL AND title IS NOT NULL AND body IS NOT NULL));
CREATE INDEX wallet_private_card_history_idx ON public.wallet_notification_jobs(cafe_id,card_id,private_customer_id,created_at DESC)
  WHERE kind='private_message';

CREATE FUNCTION public.enqueue_private_wallet_notice(p_cafe uuid,p_customer uuid,p_card uuid,p_request uuid,p_title text,p_body text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE prior public.wallet_notification_jobs%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.cafes b JOIN public.profiles u ON u.id=b.owner_user_id AND u.status='active'
    WHERE b.id=p_cafe AND b.owner_user_id=auth.uid() AND b.deleted_at IS NULL AND b.status IN ('active','published')
  ) OR platform_access_private.service_enabled(p_cafe,'loyalty') IS NOT TRUE THEN
    RAISE EXCEPTION 'Not authorized' USING ERRCODE='42501';
  END IF;
  IF p_request IS NULL OR coalesce(length(btrim(p_title)),0) NOT BETWEEN 1 AND 80
    OR coalesce(length(btrim(p_body)),0) NOT BETWEEN 1 AND 240 THEN RAISE EXCEPTION 'Invalid notice'; END IF;
  PERFORM 1 FROM public.loyalty_cards k JOIN public.customer_profiles c ON c.id=k.customer_profile_id AND c.cafe_id=k.cafe_id
    WHERE k.id=p_card AND k.cafe_id=p_cafe AND c.id=p_customer AND c.status='active' AND c.blocked_at IS NULL AND k.status='active'
    FOR UPDATE OF k;
  IF NOT FOUND THEN RAISE EXCEPTION 'Card unavailable' USING ERRCODE='42501'; END IF;
  SELECT * INTO prior FROM public.wallet_notification_jobs WHERE id=p_request;
  IF FOUND THEN
    IF prior.kind='private_message' AND prior.card_id=p_card AND prior.cafe_id=p_cafe AND prior.private_customer_id=p_customer
      AND prior.title=btrim(p_title) AND prior.body=btrim(p_body) THEN RETURN prior.id; END IF;
    RAISE EXCEPTION 'Request conflict';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.wallet_passes w JOIN public.cafe_loyalty_programs p ON p.cafe_id=w.cafe_id AND p.enabled
    WHERE w.cafe_id=p_cafe AND w.card_id=p_card AND ((w.provider='google' AND p.google_wallet_enabled)
      OR (w.provider='apple' AND p.apple_wallet_enabled AND EXISTS (
        SELECT 1 FROM public.wallet_apple_registrations r WHERE r.cafe_id=p_cafe AND r.card_id=p_card)))
  ) THEN RAISE EXCEPTION 'No customer wallet' USING ERRCODE='PT422'; END IF;
  INSERT INTO public.wallet_notification_jobs (id,cafe_id,card_id,private_customer_id,kind,title,body)
    VALUES(p_request,p_cafe,p_card,p_customer,'private_message',btrim(p_title),btrim(p_body));
  UPDATE public.wallet_passes SET updated_at=greatest(clock_timestamp(),updated_at+interval '1 microsecond')
    WHERE cafe_id=p_cafe AND card_id=p_card AND provider='apple';
  RETURN p_request;
END $$;
REVOKE ALL ON FUNCTION public.enqueue_private_wallet_notice(uuid,uuid,uuid,uuid,text,text) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.enqueue_private_wallet_notice(uuid,uuid,uuid,uuid,text,text) TO authenticated;

CREATE FUNCTION public.latest_private_wallet_notice(p_cafe uuid,p_card uuid)
RETURNS text LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
 SELECT j.title || chr(10) || j.body FROM public.wallet_notification_jobs j
 JOIN public.loyalty_cards k ON k.id=j.card_id AND k.cafe_id=j.cafe_id AND k.customer_profile_id=j.private_customer_id AND k.status='active'
 WHERE j.cafe_id=p_cafe AND j.card_id=p_card AND j.kind='private_message'
 ORDER BY j.created_at DESC,j.id DESC LIMIT 1
$$;
REVOKE ALL ON FUNCTION public.latest_private_wallet_notice(uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.latest_private_wallet_notice(uuid,uuid) TO service_role;
NOTIFY pgrst,'reload schema';
COMMIT;
