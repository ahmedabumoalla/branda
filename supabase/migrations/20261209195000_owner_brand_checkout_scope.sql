BEGIN;

-- Keep legacy signatures for single-brand clients. A request without a selected
-- brand must never charge whichever of a multi-brand owner's rows sorts first.
CREATE FUNCTION subscription_card_private.only_owned_brand() RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT (SELECT c.id FROM public.cafes c
          WHERE c.owner_user_id = auth.uid() AND c.deleted_at IS NULL
            AND c.status IN ('active', 'published'))
$$;
REVOKE ALL ON FUNCTION subscription_card_private.only_owned_brand() FROM PUBLIC, anon, authenticated, service_role;

-- Preserve the installed pricing, locks, coupon checks and payment workflow.
-- Change only the tenant lookup and nested quote call. Abort if either moved.
DO $migration$
DECLARE
  fn regprocedure;
  original text;
  scoped text;
  lookup_pattern constant text := 'SELECT id INTO v_cafe_id FROM public\.cafes WHERE owner_user_id\s*=\s*auth\.uid\(\) AND deleted_at IS NULL ORDER BY id LIMIT 1 FOR UPDATE;';
  lookup_scoped constant text := 'SELECT id INTO v_cafe_id FROM public.cafes WHERE id = p_cafe_id AND owner_user_id = auth.uid() AND deleted_at IS NULL AND status IN (''active'', ''published'') FOR UPDATE;';
BEGIN
  FOREACH fn IN ARRAY ARRAY[
    'public.quote_bank_subscription(text,integer,text)'::regprocedure,
    'public.create_bank_subscription_request(text,integer,text,numeric,numeric,bigint)'::regprocedure,
    'public.create_subscription_checkout(jsonb,numeric)'::regprocedure
  ] LOOP
    original := pg_get_functiondef(fn);
    IF regexp_count(original, lookup_pattern) <> 1 THEN
      RAISE EXCEPTION 'Unrecognized checkout tenant lookup in %', fn;
    END IF;
    scoped := regexp_replace(original, 'FUNCTION public\.([a-z_]+)\(', 'FUNCTION public.\1_for_brand(p_cafe_id uuid, ');
    scoped := regexp_replace(scoped, lookup_pattern, lookup_scoped);
    IF fn <> 'public.quote_bank_subscription(text,integer,text)'::regprocedure THEN
      IF regexp_count(scoped, 'public\.quote_bank_subscription\(') <> 1 THEN
        RAISE EXCEPTION 'Unrecognized nested quote in %', fn;
      END IF;
      scoped := replace(scoped, 'public.quote_bank_subscription(', 'public.quote_bank_subscription_for_brand(p_cafe_id, ');
    END IF;
    EXECUTE scoped;
  END LOOP;
END $migration$;

REVOKE ALL ON FUNCTION public.quote_bank_subscription_for_brand(uuid,text,integer,text),
  public.create_bank_subscription_request_for_brand(uuid,text,integer,text,numeric,numeric,bigint),
  public.create_subscription_checkout_for_brand(uuid,jsonb,numeric) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.quote_bank_subscription_for_brand(uuid,text,integer,text),
  public.create_bank_subscription_request_for_brand(uuid,text,integer,text,numeric,numeric,bigint),
  public.create_subscription_checkout_for_brand(uuid,jsonb,numeric) TO authenticated;

CREATE OR REPLACE FUNCTION public.quote_bank_subscription(p_plan_id text, p_duration_months integer, p_coupon_code text DEFAULT NULL)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  SELECT public.quote_bank_subscription_for_brand(subscription_card_private.only_owned_brand(), $1, $2, $3)
$$;
CREATE OR REPLACE FUNCTION public.create_bank_subscription_request(p_plan_id text, p_duration_months integer, p_coupon_code text DEFAULT NULL,
  p_expected_total_amount numeric DEFAULT NULL, p_expected_upgrade_credit_amount numeric DEFAULT NULL, p_expected_extension_seconds bigint DEFAULT NULL)
RETURNS uuid LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  SELECT public.create_bank_subscription_request_for_brand(subscription_card_private.only_owned_brand(), $1, $2, $3, $4, $5, $6)
$$;
CREATE OR REPLACE FUNCTION public.create_subscription_checkout(p_items jsonb, p_expected_total numeric)
RETURNS uuid LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  SELECT public.create_subscription_checkout_for_brand(subscription_card_private.only_owned_brand(), $1, $2)
$$;

NOTIFY pgrst, 'reload schema';
COMMIT;
