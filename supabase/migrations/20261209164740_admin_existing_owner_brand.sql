BEGIN;
SET LOCAL lock_timeout = '5s';

-- Keep the request receipt after permanent brand deletion so an old retry
-- cannot silently recreate a brand. No customer or credential data is stored.
CREATE TABLE brand_onboarding_private.existing_owner_requests (
  request_id uuid PRIMARY KEY,
  actor_id uuid NOT NULL,
  request_data jsonb NOT NULL,
  cafe_id uuid UNIQUE REFERENCES public.cafes(id) ON DELETE SET NULL
);
ALTER TABLE brand_onboarding_private.existing_owner_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON brand_onboarding_private.existing_owner_requests FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.admin_create_existing_owner_brand(
  p_request_id uuid, p_source_cafe_id uuid, p_expected_owner_id uuid, p_name text,
  p_name_en text, p_slug text, p_category text, p_plan_ids text[]
) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $function$
DECLARE
  actor uuid := auth.uid();
  source_brand public.cafes%ROWTYPE;
  owner_profile public.profiles%ROWTYPE;
  receipt brand_onboarding_private.existing_owner_requests%ROWTYPE;
  request_data jsonb;
  plans text[];
  brand_id uuid;
  next_order integer;
  starts_at timestamptz := now();
BEGIN
  PERFORM brand_onboarding_private.require_admin(actor);
  p_name := btrim(p_name);
  p_name_en := nullif(btrim(p_name_en), '');
  p_slug := coalesce(nullif(lower(btrim(p_slug)), ''), 'brand-' || left(replace(p_request_id::text, '-', ''), 12));
  IF p_request_id IS NULL OR p_source_cafe_id IS NULL OR p_expected_owner_id IS NULL
    OR length(coalesce(p_name, '')) NOT BETWEEN 2 AND 120 OR length(coalesce(p_name_en, '')) > 120
    OR length(p_slug) NOT BETWEEN 3 AND 60 OR p_slug !~ '^[a-z0-9]+(-[a-z0-9]+)*$'
    OR owner_onboarding_private.signup_category(jsonb_build_object('category', p_category)) IS NULL THEN
    RAISE EXCEPTION 'INVALID_BRAND';
  END IF;
  IF p_plan_ids IS NULL OR cardinality(p_plan_ids) NOT BETWEEN 1 AND 50
    OR EXISTS (SELECT FROM unnest(p_plan_ids) AS id WHERE id IS NULL OR id !~ '^[a-z0-9_-]{1,60}$') THEN
    RAISE EXCEPTION 'INVALID_PLAN';
  END IF;
  SELECT array_agg(DISTINCT id ORDER BY id) INTO plans FROM unnest(p_plan_ids) AS id;
  request_data := jsonb_build_object('source', p_source_cafe_id, 'owner', p_expected_owner_id,
    'name', p_name, 'nameEn', p_name_en, 'slug', p_slug, 'category', p_category, 'plans', plans);
  PERFORM pg_advisory_xact_lock(hashtextextended('new-existing-owner-brand:' || p_request_id::text, 0));
  SELECT * INTO receipt FROM brand_onboarding_private.existing_owner_requests WHERE request_id = p_request_id;
  IF FOUND THEN
    IF receipt.actor_id <> actor OR receipt.request_data <> request_data THEN RAISE EXCEPTION 'REQUEST_CHANGED'; END IF;
    IF receipt.cafe_id IS NULL THEN RAISE EXCEPTION 'BRAND_REMOVED'; END IF;
    RETURN receipt.cafe_id;
  END IF;

  SELECT * INTO source_brand FROM public.cafes
    WHERE id = p_source_cafe_id AND owner_user_id = p_expected_owner_id AND deleted_at IS NULL
      AND status IN ('active', 'published') FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'OWNER_SOURCE_UNAVAILABLE'; END IF;
  -- Serialize independent additions for the same owner, including from separate source brands.
  SELECT * INTO owner_profile FROM public.profiles
    WHERE id = source_brand.owner_user_id AND status = 'active' AND role = 'cafe_owner' FOR NO KEY UPDATE;
  IF NOT FOUND OR NOT public.brand_account_not_cancelled(source_brand.id)
    OR EXISTS (SELECT FROM owner_onboarding_private.approvals WHERE owner_id = p_expected_owner_id AND activated_at IS NULL)
    OR EXISTS (SELECT FROM brand_onboarding_private.accounts WHERE cafe_id = source_brand.id AND state <> 'sent')
    THEN RAISE EXCEPTION 'OWNER_SOURCE_UNAVAILABLE';
  END IF;
  PERFORM 1 FROM public.platform_plans WHERE id = ANY(plans) ORDER BY id FOR SHARE;
  IF (SELECT count(*) FROM public.platform_plans WHERE id = ANY(plans) AND active) <> cardinality(plans) THEN
    RAISE EXCEPTION 'INVALID_PLAN';
  END IF;

  INSERT INTO public.cafes(slug, name, name_en, owner_user_id, status, is_public, business_category, phone_country, default_language)
    VALUES(p_slug, p_name, p_name_en, owner_profile.id, 'active', true, p_category, source_brand.phone_country, source_brand.default_language)
    ON CONFLICT (slug) DO NOTHING RETURNING id INTO brand_id;
  IF brand_id IS NULL THEN RAISE EXCEPTION 'SLUG_EXISTS'; END IF;
  INSERT INTO public.cafe_members(cafe_id, user_id, role, permissions) VALUES(brand_id, owner_profile.id, 'owner', '{}');
  INSERT INTO public.cafe_settings(cafe_id, owner_name, owner_phone, owner_email)
    VALUES(brand_id, owner_profile.full_name, owner_profile.phone, owner_profile.email);
  -- This owner already has a login. Start the normal seven-day selected-package trial immediately.
  INSERT INTO public.subscriptions(cafe_id, plan_id, status, amount_sar, base_amount_sar, discount_amount_sar,
    plan_name_snapshot, duration_unit, duration_count, activation_source, payment_provider, payment_method_label, started_at, expires_at)
    SELECT brand_id, p.id, 'trialing', 0, 0, 0, p.name,
      CASE WHEN p.id = 'finance' THEN p.duration_unit ELSE 'day' END,
      CASE WHEN p.id = 'finance' THEN p.duration_count ELSE 7 END,
      'admin_existing_owner_trial', 'admin', 'تفعيل علامة إضافية', starts_at, starts_at + interval '7 days'
    FROM public.platform_plans p WHERE p.id = ANY(plans) AND p.active;

  INSERT INTO public.brand_management_accounts(user_id, name)
    VALUES(owner_profile.id, CASE WHEN length(btrim(owner_profile.full_name)) BETWEEN 2 AND 120
      THEN btrim(owner_profile.full_name) ELSE 'علاماتي التجارية' END) ON CONFLICT(user_id) DO NOTHING;
  SELECT coalesce(max(sort_order), -1) + 1 INTO next_order FROM public.brand_management_brands WHERE user_id = owner_profile.id;
  -- An owner entering the chooser for the first time must keep their existing brands.
  -- Existing group names, ordering and unrelated memberships are preserved.
  INSERT INTO public.brand_management_brands(user_id, cafe_id, sort_order)
    SELECT owner_profile.id, c.id, next_order + (row_number() OVER (ORDER BY c.created_at, c.id) - 1)::integer
    FROM public.cafes c WHERE c.owner_user_id = owner_profile.id AND c.id <> brand_id AND c.deleted_at IS NULL
      AND c.status IN ('active', 'published') AND public.brand_account_not_cancelled(c.id)
      AND NOT EXISTS (SELECT FROM public.brand_management_brands b WHERE b.user_id = owner_profile.id AND b.cafe_id = c.id)
    ON CONFLICT (user_id, cafe_id) DO NOTHING;
  INSERT INTO public.brand_management_brands(user_id, cafe_id, sort_order)
    SELECT owner_profile.id, brand_id, coalesce(max(sort_order), -1) + 1 FROM public.brand_management_brands WHERE user_id = owner_profile.id;
  INSERT INTO brand_onboarding_private.existing_owner_requests(request_id, actor_id, request_data, cafe_id)
    VALUES(p_request_id, actor, request_data, brand_id);
  INSERT INTO public.audit_logs(actor_id, cafe_id, action, entity_table, entity_id, new_data)
    VALUES(actor, brand_id, 'admin_existing_owner_brand_created', 'cafes', brand_id,
      jsonb_build_object('source_cafe_id', source_brand.id, 'owner_user_id', owner_profile.id, 'plan_ids', plans));
  RETURN brand_id;
END $function$;

REVOKE ALL ON FUNCTION public.admin_create_existing_owner_brand(uuid, uuid, uuid, text, text, text, text, text[]) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_create_existing_owner_brand(uuid, uuid, uuid, text, text, text, text, text[]) TO authenticated;
NOTIFY pgrst, 'reload schema';
COMMIT;
