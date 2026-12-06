-- Mr. Fish coupons, second step (user's word of 2026-12-06, «كوبون واحد يغطي عدة أصناف» and «ابنه الحين وانشره»):
-- 1) A package may let one coupon cover several menu items at once, up to a number the brand sets. It is the brand's
--    switch: off means one item per coupon, as before. The coupons taken are those of the dearest item chosen.
-- 2) Requests carry their items, so the brand's screens show each item's photo.
-- 3) Devices of the owner and the staff that asked for lock-screen notices of new requests.

ALTER TABLE coupon_private.packages ADD COLUMN max_items integer NOT NULL DEFAULT 1 CHECK (max_items BETWEEN 1 AND 10);
ALTER TABLE coupon_private.subscriptions ADD COLUMN max_items integer NOT NULL DEFAULT 1 CHECK (max_items BETWEEN 1 AND 10);
ALTER TABLE coupon_private.redemptions ADD COLUMN items jsonb;

-- The items of a request or a redemption, with the rows made before this step read from their single product
CREATE FUNCTION coupon_private.redemption_items(r coupon_private.redemptions) RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT coalesce(r.items, jsonb_build_array(jsonb_build_object('productId', r.product_id, 'name', r.item_name, 'cost', r.cost)));
$$;

CREATE OR REPLACE FUNCTION coupon_private.subscription_json(s coupon_private.subscriptions) RETURNS jsonb LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT jsonb_build_object('id', s.id, 'packageName', s.package_name, 'customerName', s.customer_name,
    'customerPhone', s.customer_phone, 'amountPaid', s.amount_paid, 'paymentMethod', s.payment_method,
    'total', s.coupons_total, 'used', s.coupons_used, 'available', coupon_private.available(s.id),
    'expiresAt', s.expires_at, 'createdAt', s.created_at, 'status', s.status, 'items', s.items, 'terms', s.terms,
    'dailyLimit', s.daily_limit, 'maxItems', s.max_items, 'token', s.access_token, 'issuedBy', s.issued_by_name,
    'cardCode', (SELECT c.card_code FROM public.loyalty_cards c WHERE c.id = s.card_id),
    'live', s.status = 'active' AND s.expires_at > now() AND s.coupons_used < s.coupons_total,
    'pending', (SELECT jsonb_build_object('id', r.id, 'itemName', r.item_name, 'cost', r.cost, 'at', r.created_at,
        'items', coupon_private.redemption_items(r))
      FROM coupon_private.redemptions r WHERE r.subscription_id = s.id AND r.status = 'pending' LIMIT 1));
$$;

CREATE OR REPLACE FUNCTION public.coupon_admin_read(p_cafe uuid) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT jsonb_build_object(
    'packages', coalesce((SELECT jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'price', p.price, 'coupons', p.coupons,
        'validityDays', p.validity_days, 'dailyLimit', p.daily_limit, 'maxItems', p.max_items, 'terms', p.terms, 'status', p.status, 'updatedAt', p.updated_at,
        'sold', (SELECT count(*) FROM coupon_private.subscriptions s WHERE s.package_id = p.id AND s.status = 'active'),
        'items', coalesce((SELECT jsonb_agg(jsonb_build_object('productId', i.product_id, 'cost', i.coupon_cost, 'name', m.name) ORDER BY m.name)
          FROM coupon_private.package_items i JOIN public.menu_products m ON m.id = i.product_id WHERE i.package_id = p.id), '[]'::jsonb))
      ORDER BY p.status = 'archived', p.created_at DESC) FROM coupon_private.packages p WHERE p.cafe_id = p_cafe), '[]'::jsonb),
    'products', coalesce((SELECT jsonb_agg(jsonb_build_object('id', m.id, 'name', m.name, 'price', m.price, 'image', m.image_url) ORDER BY m.sort_order, m.name)
      FROM public.menu_products m WHERE m.cafe_id = p_cafe AND m.deleted_at IS NULL AND m.available), '[]'::jsonb),
    'subscriptions', coalesce((SELECT jsonb_agg(coupon_private.subscription_json(s) ORDER BY s.created_at DESC)
      FROM (SELECT * FROM coupon_private.subscriptions WHERE cafe_id = p_cafe ORDER BY created_at DESC LIMIT 200) s), '[]'::jsonb),
    'pending', coalesce((SELECT jsonb_agg(jsonb_build_object('id', r.id, 'itemName', r.item_name, 'cost', r.cost, 'at', r.created_at,
        'items', coupon_private.redemption_items(r),
        'customerName', s.customer_name, 'customerPhone', s.customer_phone, 'packageName', s.package_name, 'available', coupon_private.available(s.id))
      ORDER BY r.created_at) FROM coupon_private.redemptions r JOIN coupon_private.subscriptions s ON s.id = r.subscription_id
      WHERE r.cafe_id = p_cafe AND r.status = 'pending'), '[]'::jsonb),
    'sales', jsonb_build_object(
      'count', (SELECT count(*) FROM coupon_private.subscriptions WHERE cafe_id = p_cafe AND status = 'active'),
      'revenue', (SELECT coalesce(sum(amount_paid), 0) FROM coupon_private.subscriptions WHERE cafe_id = p_cafe AND status = 'active'),
      'outstanding', (SELECT coalesce(sum(coupons_total - coupons_used), 0) FROM coupon_private.subscriptions
        WHERE cafe_id = p_cafe AND status = 'active' AND expires_at > now()),
      'redeemed', (SELECT count(*) FROM coupon_private.redemptions WHERE cafe_id = p_cafe AND status = 'confirmed')));
$$;

-- Saving a package now keeps the brand's switch: maxItems 1 is one item per coupon
CREATE OR REPLACE FUNCTION public.coupon_package_save(p_cafe uuid, p_actor uuid, p_package jsonb) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_id uuid := nullif(p_package->>'id', '')::uuid; v_items jsonb := coalesce(p_package->'items', '[]'::jsonb); v_item jsonb;
  v_status text := coalesce(p_package->>'status', 'draft');
  v_max integer := least(greatest(coalesce(nullif(p_package->>'maxItems', '')::integer, 1), 1), 10);
BEGIN
  IF jsonb_typeof(v_items) <> 'array' OR jsonb_array_length(v_items) NOT BETWEEN 1 AND 100 THEN RAISE EXCEPTION 'اختر وجبة واحدة على الأقل للباقة'; END IF;
  IF v_status NOT IN ('draft', 'active') THEN RAISE EXCEPTION 'حالة الباقة غير صحيحة'; END IF;
  IF v_id IS NULL THEN
    INSERT INTO coupon_private.packages (cafe_id, name, price, coupons, validity_days, daily_limit, max_items, terms, status, created_by)
    VALUES (p_cafe, btrim(p_package->>'name'), (p_package->>'price')::numeric, (p_package->>'coupons')::integer,
      (p_package->>'validityDays')::integer, nullif(p_package->>'dailyLimit', '')::integer, v_max, coalesce(btrim(p_package->>'terms'), ''), v_status, p_actor)
    RETURNING id INTO v_id;
  ELSE
    UPDATE coupon_private.packages SET name = btrim(p_package->>'name'), price = (p_package->>'price')::numeric,
      coupons = (p_package->>'coupons')::integer, validity_days = (p_package->>'validityDays')::integer,
      daily_limit = nullif(p_package->>'dailyLimit', '')::integer, max_items = v_max, terms = coalesce(btrim(p_package->>'terms'), ''),
      status = v_status, updated_at = now()
    WHERE id = v_id AND cafe_id = p_cafe AND status <> 'archived';
    IF NOT FOUND THEN RAISE EXCEPTION 'الباقة غير متاحة للتعديل'; END IF;
    DELETE FROM coupon_private.package_items WHERE package_id = v_id;
  END IF;
  FOR v_item IN SELECT * FROM jsonb_array_elements(v_items) LOOP
    IF NOT EXISTS (SELECT 1 FROM public.menu_products m WHERE m.id = (v_item->>'productId')::uuid AND m.cafe_id = p_cafe AND m.deleted_at IS NULL) THEN
      RAISE EXCEPTION 'إحدى الوجبات لم تعد في المنيو';
    END IF;
    INSERT INTO coupon_private.package_items (package_id, cafe_id, product_id, coupon_cost)
    VALUES (v_id, p_cafe, (v_item->>'productId')::uuid, coalesce(nullif(v_item->>'cost', '')::integer, 1))
    ON CONFLICT (package_id, product_id) DO UPDATE SET coupon_cost = excluded.coupon_cost;
  END LOOP;
  RETURN v_id;
END $$;

-- A sold package keeps the switch it was sold with, the same way it keeps its items and terms
CREATE FUNCTION coupon_private.copy_package_max_items() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF NEW.package_id IS NOT NULL THEN
    NEW.max_items := coalesce((SELECT p.max_items FROM coupon_private.packages p WHERE p.id = NEW.package_id), 1);
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER coupon_subscription_max_items BEFORE INSERT ON coupon_private.subscriptions
  FOR EACH ROW EXECUTE FUNCTION coupon_private.copy_package_max_items();

-- Spends coupons on one or several items: one coupon covers them all when the package allows it, at the cost of the
-- dearest item. Counter: confirmed at once. Remote: held as a pending request for the brand.
CREATE FUNCTION coupon_private.spend_items(p_cafe uuid, p_subscription uuid, p_products uuid[], p_source text, p_status text,
  p_actor_kind text, p_actor uuid, p_actor_name text, p_request_key text) RETURNS jsonb LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE v_sub coupon_private.subscriptions%ROWTYPE; v_items jsonb := '[]'::jsonb; v_item jsonb; v_product uuid; v_cost integer := 0;
  v_names text; v_red coupon_private.redemptions%ROWTYPE; v_today integer; v_products uuid[];
BEGIN
  IF p_request_key IS NOT NULL THEN
    SELECT * INTO v_red FROM coupon_private.redemptions WHERE request_key = p_request_key AND cafe_id = p_cafe;
    IF FOUND THEN RETURN jsonb_build_object('id', v_red.id, 'status', v_red.status, 'repeated', true); END IF;
  END IF;
  -- Each item once, in the order chosen
  SELECT array_agg(p ORDER BY first_at) INTO v_products FROM (
    SELECT p, min(o) first_at FROM unnest(p_products) WITH ORDINALITY AS u(p, o) WHERE p IS NOT NULL GROUP BY p) d;
  IF v_products IS NULL OR cardinality(v_products) = 0 THEN RAISE EXCEPTION 'اختر وجبة'; END IF;
  SELECT * INTO v_sub FROM coupon_private.subscriptions WHERE id = p_subscription AND cafe_id = p_cafe FOR UPDATE;
  IF NOT FOUND OR v_sub.status <> 'active' THEN RAISE EXCEPTION 'الباقة غير متاحة'; END IF;
  IF v_sub.expires_at <= now() THEN RAISE EXCEPTION 'انتهت صلاحية الباقة'; END IF;
  IF cardinality(v_products) > v_sub.max_items THEN
    IF v_sub.max_items = 1 THEN RAISE EXCEPTION 'هذه الباقة تسمح بصنف واحد في كل كوبون'; END IF;
    RAISE EXCEPTION 'هذه الباقة تسمح بـ % أصناف في الكوبون الواحد', v_sub.max_items;
  END IF;
  FOREACH v_product IN ARRAY v_products LOOP
    SELECT value INTO v_item FROM jsonb_array_elements(v_sub.items) WHERE value->>'productId' = v_product::text LIMIT 1;
    IF v_item IS NULL THEN RAISE EXCEPTION 'هذه الوجبة ليست ضمن الباقة'; END IF;
    v_cost := greatest(v_cost, coalesce((v_item->>'cost')::integer, 1));
    v_items := v_items || jsonb_build_array(jsonb_build_object('productId', v_product, 'name', coalesce(v_item->>'name', ''), 'cost', coalesce((v_item->>'cost')::integer, 1)));
  END LOOP;
  SELECT left(string_agg(value->>'name', ' + '), 300) INTO v_names FROM jsonb_array_elements(v_items);
  IF coupon_private.available(v_sub.id) < v_cost THEN RAISE EXCEPTION 'الكوبونات المتبقية لا تكفي لهذه الوجبة'; END IF;
  IF v_sub.daily_limit IS NOT NULL THEN
    SELECT coalesce(sum(cost), 0) INTO v_today FROM coupon_private.redemptions
    WHERE subscription_id = v_sub.id AND status IN ('confirmed', 'pending') AND created_at > now() - interval '24 hours';
    IF v_today + v_cost > v_sub.daily_limit THEN RAISE EXCEPTION 'تجاوز الحد اليومي لهذه الباقة'; END IF;
  END IF;
  IF p_status = 'pending' AND EXISTS (SELECT 1 FROM coupon_private.redemptions WHERE subscription_id = v_sub.id AND status = 'pending') THEN
    RAISE EXCEPTION 'لديك طلب قيد المراجعة انتظر رد المطعم';
  END IF;
  INSERT INTO coupon_private.redemptions (cafe_id, subscription_id, product_id, item_name, items, cost, source, status, request_key,
    actor_kind, actor_id, actor_name, decided_at)
  VALUES (p_cafe, v_sub.id, v_products[1], coalesce(v_names, ''), v_items, v_cost, p_source, p_status, p_request_key,
    p_actor_kind, p_actor, left(p_actor_name, 120), CASE WHEN p_status = 'confirmed' THEN now() END)
  RETURNING * INTO v_red;
  IF p_status = 'confirmed' THEN
    UPDATE coupon_private.subscriptions SET coupons_used = coupons_used + v_cost, updated_at = now() WHERE id = v_sub.id;
  END IF;
  RETURN jsonb_build_object('id', v_red.id, 'status', v_red.status, 'available', coupon_private.available(v_sub.id), 'itemName', v_red.item_name,
    'cost', v_cost, 'customerName', v_sub.customer_name, 'cardCode', (SELECT card_code FROM public.loyalty_cards WHERE id = v_sub.card_id));
END $$;

-- The one-item path used by the code already in production goes through the same rules
CREATE OR REPLACE FUNCTION coupon_private.spend(p_cafe uuid, p_subscription uuid, p_product uuid, p_source text, p_status text,
  p_actor_kind text, p_actor uuid, p_actor_name text, p_request_key text) RETURNS jsonb LANGUAGE sql SET search_path = '' AS $$
  SELECT coupon_private.spend_items(p_cafe, p_subscription, ARRAY[p_product], p_source, p_status, p_actor_kind, p_actor, p_actor_name, p_request_key);
$$;

CREATE FUNCTION public.coupon_redeem_items(p_cafe uuid, p_subscription uuid, p_products uuid[], p_actor_kind text, p_actor uuid,
  p_actor_name text, p_request_key text) RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  SELECT coupon_private.spend_items(p_cafe, p_subscription, p_products, 'counter', 'confirmed', p_actor_kind, p_actor, p_actor_name, p_request_key);
$$;

CREATE FUNCTION public.coupon_public_request_items(p_token text, p_subscription uuid, p_products uuid[], p_request_key text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_owner coupon_private.subscriptions%ROWTYPE; v_target coupon_private.subscriptions%ROWTYPE;
BEGIN
  SELECT * INTO v_owner FROM coupon_private.subscriptions WHERE access_token = p_token;
  IF NOT FOUND THEN RAISE EXCEPTION 'الرابط غير صالح'; END IF;
  -- The link opens the card: any live package on the same card can be used from it
  SELECT * INTO v_target FROM coupon_private.subscriptions WHERE id = p_subscription AND card_id = v_owner.card_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'الباقة غير متاحة'; END IF;
  RETURN coupon_private.spend_items(v_target.cafe_id, v_target.id, p_products, 'remote', 'pending', 'customer', NULL, v_target.customer_name, p_request_key)
    || jsonb_build_object('cafeId', v_target.cafe_id);
END $$;

-- Lock-screen notices: one row per browser push subscription, tied to the account and the person who turned it on
CREATE TABLE coupon_private.push_devices (
  endpoint text PRIMARY KEY CHECK (endpoint ~ '^https://' AND char_length(endpoint) <= 1000),
  cafe_id uuid NOT NULL REFERENCES public.cafes(id) ON DELETE CASCADE,
  p256dh text NOT NULL CHECK (char_length(p256dh) BETWEEN 40 AND 200),
  auth text NOT NULL CHECK (char_length(auth) BETWEEN 10 AND 100),
  actor_kind text NOT NULL CHECK (actor_kind IN ('owner', 'staff', 'admin')),
  actor_id uuid,
  actor_name text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX coupon_push_devices_cafe ON coupon_private.push_devices (cafe_id);
ALTER TABLE coupon_private.push_devices ENABLE ROW LEVEL SECURITY;

-- A browser has one subscription: turning notices on for another account or person moves it there
CREATE FUNCTION public.coupon_push_save(p_cafe uuid, p_actor_kind text, p_actor uuid, p_actor_name text, p_endpoint text, p_p256dh text, p_auth text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF (SELECT count(*) FROM coupon_private.push_devices WHERE cafe_id = p_cafe) >= 50 AND NOT EXISTS (SELECT 1 FROM coupon_private.push_devices WHERE endpoint = p_endpoint) THEN
    RAISE EXCEPTION 'وصل الحساب للحد الأعلى من الأجهزة';
  END IF;
  INSERT INTO coupon_private.push_devices (endpoint, cafe_id, p256dh, auth, actor_kind, actor_id, actor_name)
  VALUES (p_endpoint, p_cafe, p_p256dh, p_auth, p_actor_kind, p_actor, left(p_actor_name, 120))
  ON CONFLICT (endpoint) DO UPDATE SET cafe_id = excluded.cafe_id, p256dh = excluded.p256dh, auth = excluded.auth,
    actor_kind = excluded.actor_kind, actor_id = excluded.actor_id, actor_name = excluded.actor_name, updated_at = now();
  RETURN true;
END $$;

CREATE FUNCTION public.coupon_push_remove(p_cafe uuid, p_endpoint text) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  WITH gone AS (DELETE FROM coupon_private.push_devices WHERE endpoint = p_endpoint AND (p_cafe IS NULL OR cafe_id = p_cafe) RETURNING 1)
  SELECT EXISTS (SELECT 1 FROM gone);
$$;

CREATE FUNCTION public.coupon_push_targets(p_cafe uuid) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('endpoint', d.endpoint, 'p256dh', d.p256dh, 'auth', d.auth, 'kind', d.actor_kind)), '[]'::jsonb)
  FROM coupon_private.push_devices d WHERE d.cafe_id = p_cafe;
$$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'coupon_admin_read(uuid)', 'coupon_package_save(uuid,uuid,jsonb)',
    'coupon_redeem_items(uuid,uuid,uuid[],text,uuid,text,text)', 'coupon_public_request_items(text,uuid,uuid[],text)',
    'coupon_push_save(uuid,text,uuid,text,text,text,text)', 'coupon_push_remove(uuid,text)', 'coupon_push_targets(uuid)'
  ] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon, authenticated', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO service_role', f);
  END LOOP;
END $$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA coupon_private FROM PUBLIC, anon, authenticated;
REVOKE ALL ON ALL TABLES IN SCHEMA coupon_private FROM PUBLIC, anon, authenticated;
