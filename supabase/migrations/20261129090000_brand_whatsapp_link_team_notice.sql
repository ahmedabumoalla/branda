BEGIN;
SET LOCAL lock_timeout='5s';

CREATE SCHEMA IF NOT EXISTS brand_whatsapp_private;
CREATE TABLE brand_whatsapp_private.link_notices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  cafe_id uuid NOT NULL REFERENCES public.cafes(id) ON DELETE CASCADE,
  generation uuid NOT NULL,
  phone text NOT NULL,
  brand_name text NOT NULL,
  state text NOT NULL DEFAULT 'pending' CHECK (state IN ('existing','pending','sending','sent','uncertain')),
  due_at timestamptz NOT NULL DEFAULT now(),
  attempt uuid,
  UNIQUE(cafe_id,generation,phone)
);
ALTER TABLE brand_whatsapp_private.link_notices ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON brand_whatsapp_private.link_notices FROM PUBLIC,anon,authenticated,service_role;
CREATE INDEX link_notices_due_idx ON brand_whatsapp_private.link_notices(due_at,id)
  WHERE state IN ('pending','sending');

CREATE FUNCTION brand_whatsapp_private.queue_verified_link() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF TG_OP='UPDATE' AND OLD.status='connected' AND OLD.verified_phone=NEW.verified_phone
     AND OLD.requested_phone=NEW.requested_phone AND OLD.generation=NEW.generation THEN RETURN NULL; END IF;
  INSERT INTO brand_whatsapp_private.link_notices(cafe_id,generation,phone,brand_name)
    SELECT NEW.cafe_id,NEW.generation,NEW.verified_phone,c.name FROM public.cafes c WHERE c.id=NEW.cafe_id
    ON CONFLICT(cafe_id,generation,phone) DO NOTHING;
  RETURN NULL;
END $$;
CREATE TRIGGER notify_verified_brand_whatsapp AFTER INSERT OR UPDATE ON public.brand_marketing_connections
FOR EACH ROW WHEN (NEW.status='connected' AND NEW.verified_phone=NEW.requested_phone AND NEW.instance_id IS NOT NULL
  AND NEW.encrypted_credentials IS NOT NULL)
EXECUTE FUNCTION brand_whatsapp_private.queue_verified_link();

-- Already linked accounts stay silent even if the provider briefly drops and restores their session.
INSERT INTO brand_whatsapp_private.link_notices(cafe_id,generation,phone,brand_name,state)
  SELECT m.cafe_id,m.generation,m.verified_phone,c.name,'existing'
  FROM public.brand_marketing_connections m JOIN public.cafes c ON c.id=m.cafe_id
  WHERE m.status='connected' AND m.verified_phone=m.requested_phone
    AND m.instance_id IS NOT NULL AND m.encrypted_credentials IS NOT NULL
  ON CONFLICT(cafe_id,generation,phone) DO NOTHING;

CREATE FUNCTION public.claim_brand_whatsapp_link_notice() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE job brand_whatsapp_private.link_notices;
BEGIN
  UPDATE brand_whatsapp_private.link_notices SET state='uncertain' WHERE state='sending' AND due_at<=now();
  WITH candidate AS (
    SELECT id FROM brand_whatsapp_private.link_notices WHERE state='pending' AND due_at<=now()
    ORDER BY due_at,id LIMIT 1 FOR UPDATE SKIP LOCKED
  ) UPDATE brand_whatsapp_private.link_notices n SET state='sending',attempt=gen_random_uuid(),due_at=now()+interval '3 minutes'
    FROM candidate c WHERE n.id=c.id RETURNING n.* INTO job;
  IF NOT FOUND THEN RETURN NULL; END IF;
  RETURN jsonb_build_object('id',job.id,'attempt',job.attempt,'brandName',job.brand_name,'phone',job.phone);
END $$;

CREATE FUNCTION public.finish_brand_whatsapp_link_notice(p_id uuid,p_attempt uuid,p_result text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF p_result IS NULL OR p_result NOT IN ('sent','pending','uncertain') THEN RAISE EXCEPTION 'invalid_notice_result'; END IF;
  UPDATE brand_whatsapp_private.link_notices SET state=p_result,due_at=now()+interval '5 minutes'
    WHERE id=p_id AND attempt=p_attempt AND state='sending';
  RETURN FOUND OR EXISTS (SELECT 1 FROM brand_whatsapp_private.link_notices
    WHERE id=p_id AND attempt=p_attempt AND state=p_result);
END $$;
REVOKE ALL ON FUNCTION brand_whatsapp_private.queue_verified_link(),public.claim_brand_whatsapp_link_notice(),
 public.finish_brand_whatsapp_link_notice(uuid,uuid,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.claim_brand_whatsapp_link_notice(),public.finish_brand_whatsapp_link_notice(uuid,uuid,text) TO service_role;
NOTIFY pgrst,'reload schema';
COMMIT;
