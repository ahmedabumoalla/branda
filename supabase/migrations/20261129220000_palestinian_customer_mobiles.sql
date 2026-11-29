-- A Palestinian brand's customers also carry +972 numbers (user's word of 2026-11-29, after a cashier of a
-- Palestinian brand could not stamp a customer by mobile). The two Palestinian operators (59 and 56) answer under
-- both codes and stay one identity in the +970 form; Israeli-operator lines, common in the West Bank, keep +972.
-- Only the customer path changes (p_allow_other_country = false) and only for PS. Staff and owner numbers, and
-- every other country, normalise exactly as before. The body is the live function with one block added.
-- lib/auth/brand-phone.ts normalizeCustomerPhone mirrors this.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

CREATE OR REPLACE FUNCTION brand_phone_private.normalize_country(p_country text, p_value text, p_allow_other_country boolean DEFAULT false)
RETURNS text LANGUAGE plpgsql STABLE STRICT SET search_path TO '' AS $function$
DECLARE chosen brand_phone_private.mobile_plans; other brand_phone_private.mobile_plans;
        v text; marked boolean; digits text; normalized text; candidate text;
BEGIN
  IF length(p_value)>64 THEN RETURN NULL; END IF;
  SELECT * INTO chosen FROM brand_phone_private.mobile_plans WHERE code=p_country;
  IF NOT FOUND THEN RETURN NULL; END IF;
  v:=regexp_replace(translate(btrim(p_value),'٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹','01234567890123456789'),'[[:space:]()-]','','g');
  v:=translate(v,chr(1564)||chr(8203)||chr(8204)||chr(8205)||chr(8206)||chr(8207)||chr(8234)||chr(8235)||chr(8236)||chr(8237)||chr(8238)||chr(8288)||chr(8294)||chr(8295)||chr(8296)||chr(8297)||chr(65279),'');
  IF v !~ '^\+?[0-9]+$' THEN RETURN NULL; END IF;
  marked:=starts_with(v,'+') OR starts_with(v,'00');
  digits:=CASE WHEN starts_with(v,'+') THEN substr(v,2) WHEN starts_with(v,'00') THEN substr(v,3) ELSE v END;
  IF starts_with(digits,chosen.calling_code) THEN
    normalized:=brand_phone_private.national_mobile(chosen,substr(digits,length(chosen.calling_code)+1),false);
    IF normalized IS NOT NULL THEN RETURN normalized; END IF;
  END IF;
  IF NOT marked THEN
    normalized:=brand_phone_private.national_mobile(chosen,digits,true);
    IF normalized IS NOT NULL THEN RETURN normalized; END IF;
  END IF;
  -- A Palestinian brand's customer written with +972, or holding an Israeli-operator line.
  IF p_country='PS' AND NOT p_allow_other_country THEN
    SELECT * INTO other FROM brand_phone_private.mobile_plans WHERE code='IL';
    IF FOUND THEN
      IF starts_with(digits,other.calling_code) THEN
        normalized:=brand_phone_private.national_mobile(other,substr(digits,length(other.calling_code)+1),false);
      END IF;
      IF normalized IS NULL AND NOT marked THEN
        normalized:=brand_phone_private.national_mobile(other,digits,true);
      END IF;
      IF normalized IS NOT NULL THEN
        v:=substr(normalized,length(other.calling_code)+1);
        IF v ~ ('^(?:'||chosen.mobile_pattern||')$') THEN RETURN chosen.calling_code||v; END IF;
        RETURN normalized;
      END IF;
    END IF;
    RETURN NULL;
  END IF;
  IF p_allow_other_country THEN
    FOR other IN SELECT p.* FROM brand_phone_private.mobile_plans p
      WHERE p.calling_code IN (left(digits,1),left(digits,2),left(digits,3)) AND p.code<>p_country ORDER BY p.code
    LOOP
      normalized:=brand_phone_private.national_mobile(other,substr(digits,length(other.calling_code)+1),false);
      IF candidate IS NOT NULL AND normalized IS NOT NULL AND candidate<>normalized THEN RETURN NULL; END IF;
      candidate:=coalesce(candidate,normalized);
    END LOOP;
  END IF;
  RETURN candidate;
END $function$;

NOTIFY pgrst, 'reload schema';
COMMIT;
