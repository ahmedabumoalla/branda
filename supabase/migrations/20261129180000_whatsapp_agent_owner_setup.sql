-- WhatsApp agent, owner setup (user's word of 2026-11-29): the owner of a brand asks the agent on
-- WhatsApp to set up their own account, and the change is applied directly.
--
-- The proof of ownership is the phone the owner signs in with (auth.users.phone), not the editable
-- contact phone. Every change goes through the owner's own existing function, run as that owner, so
-- its checks, locks and wallet updates stay exactly as they are in the dashboard. Only the service
-- role may call these wrappers, and each change is written to audit_logs as coming from the agent.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

CREATE SCHEMA IF NOT EXISTS whatsapp_agent_private;
REVOKE ALL ON SCHEMA whatsapp_agent_private FROM PUBLIC, anon, authenticated, service_role;

-- Brands whose owner signs in with this phone.
CREATE FUNCTION public.agent_owned_brands(p_phone text)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name, 'slug', c.slug, 'category', c.business_category)
    ORDER BY c.created_at), '[]'::jsonb)
  FROM public.cafes c
  JOIN auth.users u ON u.id = c.owner_user_id
  JOIN public.profiles p ON p.id = u.id AND p.status = 'active'
  WHERE p_phone ~ '^[1-9][0-9]{7,15}$' AND u.phone = p_phone
    AND c.deleted_at IS NULL AND c.status IN ('active', 'published')
$$;
REVOKE ALL ON FUNCTION public.agent_owned_brands(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.agent_owned_brands(text) TO service_role;

-- Runs the rest of this transaction as the brand's owner, only when the phone is that owner's login.
CREATE FUNCTION whatsapp_agent_private.act_as_owner(p_cafe uuid, p_phone text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_owner uuid;
BEGIN
  SELECT c.owner_user_id INTO v_owner
  FROM public.cafes c JOIN auth.users u ON u.id = c.owner_user_id
  WHERE c.id = p_cafe AND c.deleted_at IS NULL AND c.status IN ('active', 'published')
    AND p_phone ~ '^[1-9][0-9]{7,15}$' AND u.phone = p_phone;
  IF v_owner IS NULL THEN RAISE EXCEPTION 'AGENT_NOT_OWNER' USING ERRCODE = '42501'; END IF;
  PERFORM set_config('request.jwt.claim.sub', v_owner::text, true);
  PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', v_owner, 'role', 'authenticated')::text, true);
  RETURN v_owner;
END $$;
REVOKE ALL ON FUNCTION whatsapp_agent_private.act_as_owner(uuid, text) FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION whatsapp_agent_private.record(p_owner uuid, p_cafe uuid, p_action text, p_table text, p_new jsonb)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  INSERT INTO public.audit_logs (actor_id, cafe_id, action, entity_table, entity_id, new_data)
  VALUES (p_owner, p_cafe, p_action, p_table, p_cafe, coalesce(p_new, '{}'::jsonb) || jsonb_build_object('actorSource', 'whatsapp_agent'))
$$;
REVOKE ALL ON FUNCTION whatsapp_agent_private.record(uuid, uuid, text, text, jsonb) FROM PUBLIC, anon, authenticated, service_role;

-- Stamps, reward and reward validity: the owner's own save, with the full settings the caller read first.
CREATE FUNCTION public.agent_owner_set_loyalty(p_cafe uuid, p_phone text, p_program jsonb, p_experience jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_owner uuid := whatsapp_agent_private.act_as_owner(p_cafe, p_phone);
BEGIN
  PERFORM public.set_rast_loyalty_settings(p_cafe, p_program, p_experience);
  PERFORM whatsapp_agent_private.record(v_owner, p_cafe, 'whatsapp_agent_loyalty_settings', 'cafe_loyalty_programs', jsonb_build_object(
    'enabled', p_program->'enabled', 'purchasesRequired', p_program->'purchasesRequired', 'rewardName', p_program->'rewardName',
    'rewardValidityDays', p_experience->'rewardValidityDays'));
END $$;

-- A branch with its map location and nearby message.
CREATE FUNCTION public.agent_owner_save_branch(p_cafe uuid, p_phone text, p_input jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_owner uuid := whatsapp_agent_private.act_as_owner(p_cafe, p_phone); v_id uuid;
BEGIN
  v_id := public.save_loyalty_branch(p_cafe, p_input);
  PERFORM whatsapp_agent_private.record(v_owner, p_cafe, 'whatsapp_agent_branch_saved', 'branches', jsonb_build_object(
    'branchId', v_id, 'name', p_input->'name', 'latitude', p_input->'latitude', 'longitude', p_input->'longitude', 'nearbyMessage', p_input->'nearbyMessage'));
  RETURN v_id;
END $$;

-- The daily periods of the nearby message.
CREATE FUNCTION public.agent_owner_save_nearby_schedule(p_cafe uuid, p_phone text, p_enabled boolean, p_periods jsonb, p_revision integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_owner uuid := whatsapp_agent_private.act_as_owner(p_cafe, p_phone); v_saved jsonb;
BEGIN
  v_saved := public.save_loyalty_nearby_schedule(p_cafe, p_enabled, p_periods, p_revision);
  PERFORM whatsapp_agent_private.record(v_owner, p_cafe, 'whatsapp_agent_nearby_periods', 'loyalty_nearby_schedules', jsonb_build_object('enabled', p_enabled, 'periods', p_periods));
  RETURN v_saved;
END $$;

-- The offer on the face of the wallet card. An empty text removes it.
CREATE FUNCTION public.agent_owner_save_front_offer(p_cafe uuid, p_phone text, p_offer text)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_owner uuid := whatsapp_agent_private.act_as_owner(p_cafe, p_phone); v_saved text;
BEGIN
  v_saved := public.save_wallet_front_offer(p_cafe, p_offer);
  PERFORM whatsapp_agent_private.record(v_owner, p_cafe, 'whatsapp_agent_front_offer', 'cafe_wallet_front_offers', jsonb_build_object('offer', p_offer));
  RETURN v_saved;
END $$;

-- Menu items the owner confirmed. The menu has no owner function: the dashboard writes the tables
-- directly, so this follows the same rules as its import (categories by name, no duplicates) and the
-- tables' own triggers still check the plan, the branch catalogue and cancelled accounts.
CREATE FUNCTION public.agent_owner_add_menu_items(p_cafe uuid, p_phone text, p_items jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_owner uuid := whatsapp_agent_private.act_as_owner(p_cafe, p_phone);
  v_cafe public.cafes;
  v_root uuid;
  v_kind text;
  v_item jsonb;
  v_name text;
  v_category_name text;
  v_category uuid;
  v_price numeric;
  v_sort integer;
  v_category_sort integer;
  v_added integer := 0;
  v_skipped integer := 0;
  v_categories integer := 0;
BEGIN
  SELECT * INTO v_cafe FROM public.cafes WHERE id = p_cafe AND deleted_at IS NULL;
  IF NOT FOUND OR NOT public.brand_account_not_cancelled(p_cafe) OR NOT platform_access_private.service_enabled(p_cafe, 'menu') THEN
    RAISE EXCEPTION 'AGENT_MENU_UNAVAILABLE' USING ERRCODE = '42501';
  END IF;
  -- Finance brands and Aldeem keep their catalogue in inventory; butcher products need cut details.
  IF platform_access_private.service_enabled(p_cafe, 'finance') OR v_cafe.slug::text = 'khayal-aldeem' OR v_cafe.business_category = 'butcher_shops' THEN
    RAISE EXCEPTION 'AGENT_MENU_MANAGED_ELSEWHERE' USING ERRCODE = '42501';
  END IF;
  IF jsonb_typeof(p_items) IS DISTINCT FROM 'array' OR jsonb_array_length(p_items) NOT BETWEEN 1 AND 200 THEN
    RAISE EXCEPTION 'AGENT_MENU_INVALID' USING ERRCODE = '22023';
  END IF;
  SELECT id INTO v_root FROM public.branches WHERE cafe_id = p_cafe AND is_brand_menu_root AND deleted_at IS NULL ORDER BY created_at LIMIT 1;
  v_kind := CASE WHEN v_cafe.business_category = 'hair_salons' THEN 'service' ELSE 'product' END;
  SELECT coalesce(max(sort_order), 0) INTO v_sort FROM public.menu_products WHERE cafe_id = p_cafe AND branch_id IS NOT DISTINCT FROM v_root AND deleted_at IS NULL;
  SELECT coalesce(max(sort_order), 0) INTO v_category_sort FROM public.menu_categories WHERE cafe_id = p_cafe AND branch_id IS NOT DISTINCT FROM v_root;

  FOR v_item IN SELECT value FROM jsonb_array_elements(p_items) LOOP
    v_name := btrim(v_item->>'name');
    v_category_name := coalesce(nullif(btrim(coalesce(v_item->>'category', '')), ''), 'المنيو');
    IF jsonb_typeof(v_item->'price') IS DISTINCT FROM 'number' OR v_name IS NULL OR length(v_name) NOT BETWEEN 1 AND 160
      OR length(v_category_name) > 80 OR length(coalesce(v_item->>'description', '')) > 600 THEN
      RAISE EXCEPTION 'AGENT_MENU_INVALID' USING ERRCODE = '22023';
    END IF;
    v_price := (v_item->>'price')::numeric;
    IF v_price < 0 OR v_price > 1000000 THEN RAISE EXCEPTION 'AGENT_MENU_INVALID' USING ERRCODE = '22023'; END IF;

    -- The name is unique per catalogue even for removed categories: bring a removed one back instead.
    SELECT id INTO v_category FROM public.menu_categories
    WHERE cafe_id = p_cafe AND branch_id IS NOT DISTINCT FROM v_root AND lower(name) = lower(v_category_name)
    ORDER BY (deleted_at IS NULL) DESC LIMIT 1;
    IF v_category IS NULL THEN
      v_category_sort := v_category_sort + 1;
      v_categories := v_categories + 1;
      INSERT INTO public.menu_categories (cafe_id, branch_id, name, sort_order, visible)
      VALUES (p_cafe, v_root, v_category_name, v_category_sort, true) RETURNING id INTO v_category;
    ELSE
      UPDATE public.menu_categories SET deleted_at = NULL, visible = true WHERE id = v_category AND deleted_at IS NOT NULL;
    END IF;

    IF EXISTS (SELECT 1 FROM public.menu_products WHERE cafe_id = p_cafe AND category_id = v_category AND deleted_at IS NULL AND lower(name) = lower(v_name)) THEN
      v_skipped := v_skipped + 1;
    ELSE
      v_sort := v_sort + 1;
      v_added := v_added + 1;
      INSERT INTO public.menu_products (cafe_id, branch_id, category_id, name, description, price, catalog_kind, available, sort_order,
        loyalty_points, redeemable_with_points, created_by, updated_by)
      VALUES (p_cafe, v_root, v_category, v_name, coalesce(btrim(v_item->>'description'), ''), v_price, v_kind, true, v_sort, 0, false, v_owner, v_owner);
    END IF;
  END LOOP;

  PERFORM whatsapp_agent_private.record(v_owner, p_cafe, 'whatsapp_agent_menu_items', 'menu_products',
    jsonb_build_object('added', v_added, 'skipped', v_skipped, 'categories', v_categories));
  RETURN jsonb_build_object('added', v_added, 'skipped', v_skipped, 'categories', v_categories);
END $$;

DO $grants$
DECLARE fn regprocedure;
BEGIN
  FOREACH fn IN ARRAY ARRAY[
    'public.agent_owner_set_loyalty(uuid,text,jsonb,jsonb)'::regprocedure,
    'public.agent_owner_save_branch(uuid,text,jsonb)'::regprocedure,
    'public.agent_owner_save_nearby_schedule(uuid,text,boolean,jsonb,integer)'::regprocedure,
    'public.agent_owner_save_front_offer(uuid,text,text)'::regprocedure,
    'public.agent_owner_add_menu_items(uuid,text,jsonb)'::regprocedure
  ] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', fn);
  END LOOP;
END $grants$;

-- A menu read from photos waits here for the owner's confirmation before anything is added.
CREATE TABLE public.whatsapp_agent_menu_drafts (
  chat_id text PRIMARY KEY REFERENCES public.whatsapp_agent_chats(chat_id) ON DELETE CASCADE,
  cafe_id uuid NOT NULL REFERENCES public.cafes(id) ON DELETE CASCADE,
  items jsonb NOT NULL CHECK (jsonb_typeof(items) = 'array' AND jsonb_array_length(items) BETWEEN 1 AND 200),
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.whatsapp_agent_menu_drafts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.whatsapp_agent_menu_drafts FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.whatsapp_agent_menu_drafts TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
