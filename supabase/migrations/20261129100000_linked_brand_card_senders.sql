BEGIN;
SET LOCAL lock_timeout='5s';

-- A transient outage or re-pairing must not be mistaken for a brand without its own sender.
CREATE FUNCTION public.card_links_require_private_sender(p_cafe uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT p_cafe='321fd305-1883-48df-ab69-829cf7d1bc48'::uuid
    OR EXISTS(SELECT 1 FROM brand_whatsapp_private.link_notices n WHERE n.cafe_id=p_cafe)
    OR EXISTS (
    SELECT 1 FROM public.brand_marketing_connections m
    WHERE m.cafe_id=p_cafe AND m.status<>'disconnected'
      AND (m.transactional_requested_at IS NOT NULL OR (m.status='connected' AND m.verified_phone=m.requested_phone))
  )
$$;
REVOKE ALL ON FUNCTION public.card_links_require_private_sender(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.card_links_require_private_sender(uuid) TO service_role;

-- Resolve the brand from the leased job. Recheck tenant, generation and verified phone at the final permit.
DO $patch$
DECLARE src text:=pg_get_functiondef('public.reserve_scheduled_card_link(text,uuid,uuid,text,text)'::regprocedure);
  first_pos integer:=strpos(src,$a$IF p_source='stamp' AND EXISTS ($a$);
  last_pos integer:=strpos(src,$a$ELSIF p_lane IS DISTINCT FROM (CASE WHEN extract(hour FROM dispatch_time$a$);
BEGIN
  IF first_pos=0 OR last_pos<=first_pos OR strpos(src,'loco:')=0 OR strpos(src,'dispatch_time timestamptz;')=0 THEN
    RAISE EXCEPTION 'Unexpected scheduled card reservation';
  END IF;
  src:=overlay(src placing $new$
  IF p_source='hospital' THEN
    SELECT cafe_id INTO owner_id FROM hospital_private.customer_messages WHERE id=p_id;
  ELSIF p_source='pos' THEN
    SELECT cafe_id INTO owner_id FROM public.bf_customer_message_jobs WHERE id=p_id;
  ELSE
    SELECT cafe_id INTO owner_id FROM loyalty_read_private.card_link_jobs WHERE id=p_id;
  END IF;
  IF owner_id IS NULL THEN RETURN 'skip'; END IF;
  IF public.card_links_require_private_sender(owner_id) THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.brand_marketing_connections m WHERE m.cafe_id=owner_id AND m.status='connected'
        AND m.instance_id IS NOT NULL AND m.encrypted_credentials IS NOT NULL AND m.verified_phone=m.requested_phone
        AND m.verified_phone NOT IN ('966508333556','966558891694','966508424401')
        AND p_lane='brand:'||m.generation::text||':'||m.verified_phone
    ) THEN RETURN 'wait'; END IF;
  $new$ from first_pos for last_pos-first_pos);
  EXECUTE replace(src,'dispatch_time timestamptz;','dispatch_time timestamptz; owner_id uuid;');
END $patch$;

-- The PDF keeps its usual path. Its caption cannot carry the card on a platform sender.
-- Card-only POS jobs still use the verified sender and the global reservation above.
DO $patch$
DECLARE src text:=pg_get_functiondef('public.brand_finance_claim_customer_messages(uuid,integer)'::regprocedure);
  anchor text:=$a$'includeCardLink',CASE WHEN c.slug<>'mind-hospital' THEN true$a$;
  projection text:=$a$SELECT coalesce(jsonb_agg(jsonb_build_object('id',j.id,'leaseToken'$a$;
BEGIN
  IF strpos(src,anchor)=0 OR strpos(src,projection)=0 THEN RAISE EXCEPTION 'Unexpected receipt projection'; END IF;
  src:=replace(src,projection,$a$, private_card AS (
    INSERT INTO loyalty_read_private.card_link_jobs(cafe_id,profile_id,card_id)
      SELECT j.cafe_id,lc.customer_profile_id,lc.id FROM claimed j
      JOIN public.bf_sale_customers s ON s.document_id=j.document_id AND s.cafe_id=j.cafe_id
      JOIN public.loyalty_cards lc ON lc.id=s.card_id AND lc.cafe_id=j.cafe_id
      JOIN public.customer_profiles cp ON cp.id=lc.customer_profile_id AND cp.cafe_id=j.cafe_id AND cp.phone_normalized=s.phone
      JOIN public.cafes c ON c.id=j.cafe_id
      WHERE s.loyalty_status='stamped' AND lc.status='active' AND public.card_links_require_private_sender(c.id)
        AND c.id<>'ec398cf0-1ff5-47c7-bf98-9653dbe7e8e0' AND j.created_at>now()-interval '24 hours'
        AND (c.slug<>'mind-hospital' OR EXISTS(SELECT 1 FROM public.hospital_store_settings hs
          WHERE hs.cafe_id=c.id AND hs.enabled AND hs.whatsapp_invoice_enabled))
        AND NOT EXISTS(SELECT 1 FROM public.wallet_apple_registrations r WHERE r.cafe_id=c.id AND r.card_id=lc.id)
        AND NOT EXISTS(SELECT 1 FROM loyalty_audit_private.wallet_customer_events e WHERE e.cafe_id=c.id
          AND e.card_id=lc.id AND e.kind IN ('download','installed'))
        AND NOT EXISTS(SELECT 1 FROM loyalty_read_private.card_link_jobs q WHERE q.card_id=lc.id AND
          (q.created_at>clock_timestamp()-interval '24 hours' OR q.status IN ('pending','dispatching','unknown')))
      ON CONFLICT (card_id,delivery_day) DO NOTHING
  ) $a$||projection);
  EXECUTE replace(src,anchor,$a$'includeCardLink',CASE WHEN public.card_links_require_private_sender(c.id) AND
    (c.slug<>'mind-hospital' OR EXISTS(SELECT 1 FROM public.hospital_store_settings hs
      WHERE hs.cafe_id=c.id AND hs.enabled AND hs.whatsapp_invoice_enabled)) THEN false
    WHEN c.slug<>'mind-hospital' THEN true$a$);
END $patch$;
NOTIFY pgrst,'reload schema';
COMMIT;
