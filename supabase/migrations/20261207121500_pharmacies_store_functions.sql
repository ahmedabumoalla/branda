-- User's word of 2026-12-07 («عدل القاعدة»): pharmacies open accounts and run the store catalogue like retail stores
CREATE OR REPLACE FUNCTION public.admin_prepare_brand_account(p_id uuid, p_actor uuid, p_draft jsonb, p_fingerprint text, p_ciphertext text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE v brand_onboarding_private.accounts%ROWTYPE; v_plan text;
BEGIN
  PERFORM brand_onboarding_private.require_admin(p_actor);
  PERFORM pg_advisory_xact_lock(hashtextextended('admin-brand-create:'||p_id::text,0));
  SELECT * INTO v FROM brand_onboarding_private.accounts WHERE id=p_id FOR UPDATE;
  IF FOUND THEN
    IF v.created_by<>p_actor OR v.fingerprint<>p_fingerprint THEN RAISE EXCEPTION 'REQUEST_CHANGED'; END IF;
    RETURN jsonb_build_object('cafeId',v.cafe_id,'proof',v.proof,'ciphertext',v.password_ciphertext);
  END IF;
  IF NOT p_draft ? 'phoneCountry' THEN
    p_draft:=p_draft||jsonb_build_object('phoneCountry',coalesce(brand_phone_private.country_for_phone(p_draft->>'phone'),'SA'));
  END IF;
  IF p_draft->>'slug' !~ '^[a-z0-9]+(-[a-z0-9]+)*$' OR length(p_draft->>'slug') NOT BETWEEN 3 AND 60
    OR (p_draft ? 'phoneCountry' AND coalesce(p_draft->>'phoneCountry','') NOT IN ('AC','AD','AE','AF','AG','AI','AL','AM','AO','AR','AS','AT','AU','AW','AX','AZ','BA','BB','BD','BE','BF','BG','BH','BI','BJ','BL','BM','BN','BO','BQ','BR','BS','BT','BW','BY','BZ','CA','CC','CD','CF','CG','CH','CI','CK','CL','CM','CN','CO','CR','CU','CV','CW','CX','CY','CZ','DE','DJ','DK','DM','DO','DZ','EC','EE','EG','EH','ER','ES','ET','FI','FJ','FK','FM','FO','FR','GA','GB','GD','GE','GF','GG','GH','GI','GL','GM','GN','GP','GQ','GR','GT','GU','GW','GY','HK','HN','HR','HT','HU','ID','IE','IL','IM','IN','IO','IQ','IR','IS','IT','JE','JM','JO','JP','KE','KG','KH','KI','KM','KN','KP','KR','KW','KY','KZ','LA','LB','LC','LI','LK','LR','LS','LT','LU','LV','LY','MA','MC','MD','ME','MF','MG','MH','MK','ML','MM','MN','MO','MP','MQ','MR','MS','MT','MU','MV','MW','MX','MY','MZ','NA','NC','NE','NF','NG','NI','NL','NO','NP','NR','NU','NZ','OM','PA','PE','PF','PG','PH','PK','PL','PM','PR','PS','PT','PW','PY','QA','RE','RO','RS','RU','RW','SA','SB','SC','SD','SE','SG','SH','SI','SJ','SK','SL','SM','SN','SO','SR','SS','ST','SV','SX','SY','SZ','TA','TC','TD','TG','TH','TJ','TK','TL','TM','TN','TO','TR','TT','TV','TW','TZ','UA','UG','US','UY','UZ','VA','VC','VE','VG','VI','VN','VU','WF','WS','XK','YE','YT','ZA','ZM','ZW'))
    OR (coalesce(p_draft->>'phone','')<>'' AND p_draft->>'phone' IS DISTINCT FROM brand_phone_private.normalize_country(coalesce(p_draft->>'phoneCountry','SA'),p_draft->>'phone',false)) OR length(coalesce(p_draft->>'brandName','')) NOT BETWEEN 2 AND 120
    OR length(coalesce(p_draft->>'ownerName',''))>120
    OR coalesce(p_draft->>'category','') NOT IN ('cafes_coffee','restaurants','hair_salons','gifts_flowers','butcher_shops','retail_stores','pharmacies','car_washes','massage_centers')
    OR length(coalesce(p_ciphertext,'')) NOT BETWEEN 40 AND 1000 OR length(coalesce(p_fingerprint,''))<>64 THEN
    RAISE EXCEPTION 'INVALID_ACCOUNT_DATA';
  END IF;
  IF EXISTS(SELECT 1 FROM public.cafes WHERE slug=p_draft->>'slug') THEN RAISE EXCEPTION 'SLUG_EXISTS'; END IF;
  IF coalesce(p_draft->>'phone','')<>'' AND (EXISTS(SELECT 1 FROM auth.users WHERE regexp_replace(coalesce(phone,''),'[^0-9]','','g')=p_draft->>'phone')
    OR EXISTS(SELECT 1 FROM public.profiles WHERE regexp_replace(coalesce(phone,''),'[^0-9]','','g')=p_draft->>'phone')) THEN
    RAISE EXCEPTION 'PHONE_EXISTS';
  END IF;
  SELECT p.id INTO v_plan FROM public.platform_plans p
    WHERE p.id=coalesce((SELECT default_plan_id FROM public.category_default_plans WHERE category_id=p_draft->>'category'),
      (SELECT default_plan_id FROM public.platform_settings WHERE id='default'))
    AND p.active AND p.price_sar=0 AND p.trial_days>0;
  IF NOT FOUND THEN RAISE EXCEPTION 'TRIAL_PLAN_UNAVAILABLE'; END IF;
  INSERT INTO brand_onboarding_private.accounts(id,created_by,draft,fingerprint,password_ciphertext)
    VALUES(p_id,p_actor,p_draft||jsonb_build_object('planId',v_plan),p_fingerprint,p_ciphertext) RETURNING * INTO v;
  RETURN jsonb_build_object('cafeId',NULL,'proof',v.proof,'ciphertext',v.password_ciphertext);
END $function$
;

CREATE OR REPLACE FUNCTION gift_commerce_private.can_manage(p_cafe uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
 SELECT auth.uid() IS NOT NULL AND EXISTS(SELECT 1 FROM public.profiles WHERE id=auth.uid() AND status='active')
 AND EXISTS(SELECT 1 FROM public.cafes c WHERE c.id=p_cafe AND c.business_category IN ('gifts_flowers','clothing_stores','retail_stores','pharmacies') AND c.status IN('active','published') AND c.deleted_at IS NULL)
 AND platform_access_private.service_enabled(p_cafe,'menu')
 AND (public.is_platform_admin() OR public.is_cafe_owner(p_cafe) OR EXISTS(SELECT 1 FROM public.cafe_members m WHERE m.cafe_id=p_cafe AND m.user_id=auth.uid() AND m.role='manager'))
$function$
;

CREATE OR REPLACE FUNCTION public.gift_store_config(p_slug text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE c uuid;s public.gift_store_settings%ROWTYPE;v numeric;inc boolean;
BEGIN
 SELECT id INTO c FROM public.cafes WHERE slug=p_slug AND business_category IN ('gifts_flowers','clothing_stores','retail_stores','pharmacies') AND status IN('active','published') AND deleted_at IS NULL;
 IF c IS NULL OR NOT platform_access_private.service_enabled(c,'menu') THEN RETURN NULL;END IF;
 SELECT * INTO s FROM public.gift_store_settings WHERE cafe_id=c;
 IF NOT FOUND THEN RETURN NULL;END IF;
 SELECT vat_rate,tax_inclusive INTO v,inc FROM public.bf_settings WHERE cafe_id=c;
 RETURN jsonb_build_object('enabled',s.enabled,'deliveryEnabled',s.delivery_enabled,'pickupEnabled',s.pickup_enabled,'deliveryFee',s.delivery_fee,'paymentMethods',s.payment_methods,'pickupLocation',s.pickup_location,'deliveryNotes',s.delivery_notes,'bankInstructions',s.bank_instructions,'vatRate',coalesce(v,0),'taxInclusive',coalesce(inc,true));
END $function$
;

CREATE OR REPLACE FUNCTION public.storage_menu_product_is_public(p_cafe_id uuid, p_product_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
 SELECT public.storage_cafe_is_public(p_cafe_id) AND EXISTS(
  SELECT 1 FROM public.menu_products mp
  WHERE mp.id=p_product_id AND mp.cafe_id=p_cafe_id AND mp.deleted_at IS NULL
   AND CASE WHEN EXISTS(SELECT 1 FROM public.cafes c WHERE c.id=p_cafe_id AND c.business_category IN ('gifts_flowers','clothing_stores','retail_stores','pharmacies')) THEN
    platform_access_private.service_enabled(p_cafe_id,'menu')
    AND (mp.category_id IS NULL OR EXISTS(SELECT 1 FROM public.menu_categories mc WHERE mc.id=mp.category_id AND mc.cafe_id=p_cafe_id AND mc.visible AND mc.deleted_at IS NULL))
   ELSE mp.available=true AND mp.available_for_pickup=true END
 );
$function$
;

CREATE OR REPLACE FUNCTION owner_onboarding_private.signup_category(draft jsonb)
 RETURNS text
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
DECLARE
  category text := draft->>'category';
  label text;
BEGIN
  IF jsonb_typeof(draft) IS DISTINCT FROM 'object' THEN RETURN NULL; END IF;
  IF NOT (draft ? 'category') THEN RETURN 'cafes_coffee'; END IF;
  IF category IN ('cafes_coffee','restaurants','butcher_shops','hair_salons','gifts_flowers','retail_stores','pharmacies','car_washes','massage_centers') THEN
    RETURN category;
  END IF;
  IF category = 'other' AND jsonb_typeof(draft->'customCategoryName') = 'string' THEN
    label := regexp_replace(draft->>'customCategoryName', '^[[:space:]]+|[[:space:]]+$', '', 'g');
    IF char_length(label) BETWEEN 1 AND 80 THEN RETURN category; END IF;
  END IF;
  RETURN NULL;
END $function$
;

