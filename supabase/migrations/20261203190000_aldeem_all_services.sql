-- Khayal Aldeem is outside Branda's plans: every platform service is on for it whatever its subscription or plan features,
-- unless the account itself is cancelled or deleted. Other brands keep their plan and subscription rules unchanged.
BEGIN;
DO $svc$
DECLARE d text := pg_get_functiondef('platform_access_private.service_enabled(uuid,text)'::regprocedure);
  a text := $x$ SELECT NOT brand_cancellation_private.cancelled(p_cafe_id) AND CASE$x$;
  b text := $x$ ELSE brand_cancellation_private.service_enabled_previous(p_cafe_id,p_feature) END;$x$;
BEGIN
  IF (length(d) - length(replace(d, a, ''))) / length(a) <> 1 OR (length(d) - length(replace(d, b, ''))) / length(b) <> 1 THEN
    RAISE EXCEPTION 'service_enabled changed, review the anchors'; END IF;
  d := replace(d, a, $x$ SELECT NOT brand_cancellation_private.cancelled(p_cafe_id) AND (EXISTS(SELECT 1 FROM public.cafes a WHERE a.id=p_cafe_id AND a.slug='khayal-aldeem' AND a.deleted_at IS NULL) OR CASE$x$);
  d := replace(d, b, $x$ ELSE brand_cancellation_private.service_enabled_previous(p_cafe_id,p_feature) END);$x$);
  EXECUTE d;
END $svc$;
COMMIT;
