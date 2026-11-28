-- Open massage and personal care centers to administrator-created brands and self signup.
-- public.cafes already accepts massage_centers; only the two category allowlists change.
-- No account, subscription, default-plan, Auth, Storage or permission changes.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

DO $update$
DECLARE
  edit text[];
  body text;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.cafes'::regclass AND conname = 'cafes_business_category_check'
      AND pg_get_constraintdef(oid) LIKE '%massage_centers%'
  ) THEN
    RAISE EXCEPTION 'cafes_business_category_check does not accept massage_centers';
  END IF;

  FOREACH edit SLICE 1 IN ARRAY ARRAY[
    ARRAY['owner_onboarding_private.signup_category(jsonb)',
      $old$IN ('cafes_coffee','restaurants','butcher_shops','hair_salons','gifts_flowers','retail_stores','car_washes')$old$,
      $new$IN ('cafes_coffee','restaurants','butcher_shops','hair_salons','gifts_flowers','retail_stores','car_washes','massage_centers')$new$],
    ARRAY['public.admin_prepare_brand_account(uuid,uuid,jsonb,text,text)',
      $old$NOT IN ('cafes_coffee','restaurants','hair_salons','gifts_flowers','butcher_shops','retail_stores','car_washes')$old$,
      $new$NOT IN ('cafes_coffee','restaurants','hair_salons','gifts_flowers','butcher_shops','retail_stores','car_washes','massage_centers')$new$]
  ] LOOP
    body := pg_get_functiondef(edit[1]::regprocedure);
    IF (length(body) - length(replace(body, edit[2], ''))) / length(edit[2]) <> 1 THEN
      RAISE EXCEPTION 'Unexpected category anchor in %', edit[1];
    END IF;
    EXECUTE replace(body, edit[2], edit[3]);
  END LOOP;

  IF has_function_privilege('anon','public.admin_prepare_brand_account(uuid,uuid,jsonb,text,text)','EXECUTE')
    OR has_function_privilege('authenticated','public.admin_prepare_brand_account(uuid,uuid,jsonb,text,text)','EXECUTE')
    OR has_function_privilege('anon','owner_onboarding_private.signup_category(jsonb)','EXECUTE')
    OR has_function_privilege('authenticated','owner_onboarding_private.signup_category(jsonb)','EXECUTE') THEN
    RAISE EXCEPTION 'Unexpected category function grants';
  END IF;
END $update$;

COMMIT;
