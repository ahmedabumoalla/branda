BEGIN;
SET LOCAL lock_timeout='5s';

-- Old workers can only request a platform lane. A LOCO job must instead present
-- the generation of the verified private connection selected for this POST.
DO $patch$
DECLARE
  src text:=pg_get_functiondef('public.reserve_scheduled_card_link(text,uuid,uuid,text,text)'::regprocedure);
  anchor text:=$old$IF p_lane IS DISTINCT FROM (CASE WHEN extract(hour FROM dispatch_time AT TIME ZONE 'Asia/Riyadh')<12$old$;
BEGIN
  IF strpos(src,anchor)=0 OR strpos(src,'loco:')>0 THEN RAISE EXCEPTION 'Unexpected card-link reservation definition'; END IF;
  EXECUTE replace(src,anchor,$new$IF p_source='stamp' AND EXISTS (
    SELECT 1 FROM loyalty_read_private.card_link_jobs j
    WHERE j.id=p_id AND j.cafe_id='321fd305-1883-48df-ab69-829cf7d1bc48'::uuid
  ) THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.brand_marketing_connections b
      WHERE b.cafe_id='321fd305-1883-48df-ab69-829cf7d1bc48'::uuid
        AND b.status='connected' AND b.transactional_requested_at IS NOT NULL
        AND b.instance_id IS NOT NULL AND b.encrypted_credentials IS NOT NULL
        AND b.verified_phone=b.requested_phone AND b.verified_phone NOT IN ('966558891694','966508424401')
        AND p_lane='loco:'||b.generation::text
    ) THEN RETURN 'wait'; END IF;
  ELSIF p_lane IS DISTINCT FROM (CASE WHEN extract(hour FROM dispatch_time AT TIME ZONE 'Asia/Riyadh')<12$new$);
END $patch$;
COMMIT;
