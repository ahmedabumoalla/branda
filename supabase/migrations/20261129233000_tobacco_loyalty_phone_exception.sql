BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

-- Entries are provisioned privately. Browser clients cannot list or add mobile numbers.
CREATE TABLE brand_phone_private.loyalty_phone_exceptions (
  cafe_id uuid NOT NULL REFERENCES public.cafes(id) ON DELETE CASCADE,
  phone text NOT NULL CHECK (phone ~ '^9665[0-9]{8}$'),
  PRIMARY KEY (cafe_id, phone)
);
ALTER TABLE brand_phone_private.loyalty_phone_exceptions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON brand_phone_private.loyalty_phone_exceptions FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON brand_phone_private.loyalty_phone_exceptions TO service_role;

-- Preserve the existing country rules and privileges. The extra lookup only runs for a
-- non-local customer number at Tobacco Hut. Staff and owner login keep their own rules.
DO $migration$
DECLARE
  definition text := replace(pg_get_functiondef('brand_phone_private.normalize(uuid,text)'::regprocedure), chr(13), '');
  original text := 'RETURN (SELECT brand_phone_private.normalize_country(c.phone_country,p_value,false) FROM public.cafes c WHERE c.id=p_cafe);';
  revised text := $body$SELECT brand_phone_private.normalize_country(c.phone_country,p_value,false)
      INTO digits FROM public.cafes c WHERE c.id=p_cafe;
    IF digits IS NOT NULL OR p_cafe <> 'cb32bc9f-998c-449c-a6b6-69daba4741fe' THEN RETURN digits; END IF;
    digits := brand_phone_private.normalize_country('SA',p_value,false);
    RETURN (SELECT e.phone FROM brand_phone_private.loyalty_phone_exceptions e
      WHERE e.cafe_id=p_cafe AND e.phone=digits);$body$;
BEGIN
  IF cardinality(string_to_array(definition,original)) <> 2 THEN
    RAISE EXCEPTION 'Unexpected customer phone normalizer';
  END IF;
  EXECUTE replace(definition, original, revised);
END $migration$;
COMMIT;
