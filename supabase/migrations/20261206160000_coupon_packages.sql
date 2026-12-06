-- User's word of 2026-12-06 («نفذ وعدل القاعدة وانشر التحديث ل مستر فيش»): prepaid meal packages and coupons.
-- A brand builds packages from its menu (name, price, coupons, validity, the meals each coupon buys), sells one to
-- a customer by name and mobile with the amount paid, and the coupons ride on the customer's own loyalty card.
-- Staff redeem at the counter; the customer can ask for a meal from the card's page and the brand accepts it.
-- Every coupon movement is a ledger row; nothing is deleted. Tables are private: the app reaches them only through
-- the functions below, granted to the server role, after the server has checked the owner or staff session.

CREATE SCHEMA IF NOT EXISTS coupon_private;
REVOKE ALL ON SCHEMA coupon_private FROM PUBLIC, anon, authenticated;

CREATE TABLE coupon_private.packages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  cafe_id uuid NOT NULL REFERENCES public.cafes(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 2 AND 80),
  price numeric(12,2) NOT NULL CHECK (price BETWEEN 0 AND 1000000),
  coupons integer NOT NULL CHECK (coupons BETWEEN 1 AND 500),
  validity_days integer NOT NULL CHECK (validity_days BETWEEN 1 AND 730),
  daily_limit integer CHECK (daily_limit BETWEEN 1 AND 50),
  terms text NOT NULL DEFAULT '' CHECK (char_length(terms) <= 1000),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'active', 'archived')),
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX coupon_packages_cafe ON coupon_private.packages (cafe_id, status);

CREATE TABLE coupon_private.package_items (
  package_id uuid NOT NULL REFERENCES coupon_private.packages(id) ON DELETE CASCADE,
  cafe_id uuid NOT NULL REFERENCES public.cafes(id) ON DELETE CASCADE,
  product_id uuid NOT NULL REFERENCES public.menu_products(id) ON DELETE CASCADE,
  coupon_cost integer NOT NULL DEFAULT 1 CHECK (coupon_cost BETWEEN 1 AND 20),
  PRIMARY KEY (package_id, product_id)
);

-- One sold package. Its name, meals, costs and terms are copied at sale, so editing the package never changes
-- what a customer already paid for.
CREATE TABLE coupon_private.subscriptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  cafe_id uuid NOT NULL REFERENCES public.cafes(id) ON DELETE CASCADE,
  package_id uuid REFERENCES coupon_private.packages(id) ON DELETE SET NULL,
  card_id uuid NOT NULL REFERENCES public.loyalty_cards(id) ON DELETE CASCADE,
  customer_name text NOT NULL,
  customer_phone text NOT NULL,
  amount_paid numeric(12,2) NOT NULL CHECK (amount_paid BETWEEN 0 AND 1000000),
  payment_method text NOT NULL CHECK (payment_method IN ('cash', 'transfer', 'card', 'link', 'other')),
  coupons_total integer NOT NULL CHECK (coupons_total BETWEEN 1 AND 500),
  coupons_used integer NOT NULL DEFAULT 0,
  package_name text NOT NULL,
  items jsonb NOT NULL,
  terms text NOT NULL DEFAULT '',
  daily_limit integer,
  expires_at timestamptz NOT NULL,
  access_token text NOT NULL UNIQUE,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'cancelled')),
  issued_by_kind text NOT NULL CHECK (issued_by_kind IN ('owner', 'staff', 'admin')),
  issued_by uuid,
  issued_by_name text,
  request_key text UNIQUE,
  cancelled_reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (coupons_used BETWEEN 0 AND coupons_total)
);
CREATE INDEX coupon_subscriptions_card ON coupon_private.subscriptions (cafe_id, card_id, created_at);
CREATE INDEX coupon_subscriptions_cafe ON coupon_private.subscriptions (cafe_id, created_at DESC);

CREATE TABLE coupon_private.redemptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  cafe_id uuid NOT NULL REFERENCES public.cafes(id) ON DELETE CASCADE,
  subscription_id uuid NOT NULL REFERENCES coupon_private.subscriptions(id) ON DELETE CASCADE,
  product_id uuid,
  item_name text NOT NULL,
  cost integer NOT NULL CHECK (cost BETWEEN 1 AND 20),
  source text NOT NULL CHECK (source IN ('counter', 'remote')),
  status text NOT NULL CHECK (status IN ('pending', 'confirmed', 'rejected', 'cancelled')),
  request_key text UNIQUE,
  actor_kind text,
  actor_id uuid,
  actor_name text,
  note text,
  created_at timestamptz NOT NULL DEFAULT now(),
  decided_at timestamptz
);
CREATE INDEX coupon_redemptions_subscription ON coupon_private.redemptions (subscription_id, created_at);
CREATE INDEX coupon_redemptions_pending ON coupon_private.redemptions (cafe_id, created_at) WHERE status = 'pending';
-- A card asks for one meal at a time
CREATE UNIQUE INDEX coupon_one_pending_request ON coupon_private.redemptions (subscription_id) WHERE status = 'pending';

ALTER TABLE coupon_private.packages ENABLE ROW LEVEL SECURITY;
ALTER TABLE coupon_private.package_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE coupon_private.subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE coupon_private.redemptions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ALL TABLES IN SCHEMA coupon_private FROM PUBLIC, anon, authenticated;

-- Coupons still free to spend: bought, minus spent, minus what a pending request holds
CREATE FUNCTION coupon_private.available(p_subscription uuid) RETURNS integer LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT s.coupons_total - s.coupons_used - coalesce((SELECT sum(r.cost) FROM coupon_private.redemptions r
    WHERE r.subscription_id = s.id AND r.status = 'pending'), 0)::integer
  FROM coupon_private.subscriptions s WHERE s.id = p_subscription;
$$;

CREATE FUNCTION coupon_private.subscription_json(s coupon_private.subscriptions) RETURNS jsonb LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT jsonb_build_object('id', s.id, 'packageName', s.package_name, 'customerName', s.customer_name,
    'customerPhone', s.customer_phone, 'amountPaid', s.amount_paid, 'paymentMethod', s.payment_method,
    'total', s.coupons_total, 'used', s.coupons_used, 'available', coupon_private.available(s.id),
    'expiresAt', s.expires_at, 'createdAt', s.created_at, 'status', s.status, 'items', s.items, 'terms', s.terms,
    'dailyLimit', s.daily_limit, 'token', s.access_token, 'issuedBy', s.issued_by_name,
    'cardCode', (SELECT c.card_code FROM public.loyalty_cards c WHERE c.id = s.card_id),
    'live', s.status = 'active' AND s.expires_at > now() AND s.coupons_used < s.coupons_total,
    'pending', (SELECT jsonb_build_object('id', r.id, 'itemName', r.item_name, 'cost', r.cost, 'at', r.created_at)
      FROM coupon_private.redemptions r WHERE r.subscription_id = s.id AND r.status = 'pending' LIMIT 1));
$$;

-- Everything the owner's pages show: packages with their meals, the menu to choose from, recent sales and requests
CREATE FUNCTION public.coupon_admin_read(p_cafe uuid) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT jsonb_build_object(
    'packages', coalesce((SELECT jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'price', p.price, 'coupons', p.coupons,
        'validityDays', p.validity_days, 'dailyLimit', p.daily_limit, 'terms', p.terms, 'status', p.status, 'updatedAt', p.updated_at,
        'sold', (SELECT count(*) FROM coupon_private.subscriptions s WHERE s.package_id = p.id AND s.status = 'active'),
        'items', coalesce((SELECT jsonb_agg(jsonb_build_object('productId', i.product_id, 'cost', i.coupon_cost, 'name', m.name) ORDER BY m.name)
          FROM coupon_private.package_items i JOIN public.menu_products m ON m.id = i.product_id WHERE i.package_id = p.id), '[]'::jsonb))
      ORDER BY p.status = 'archived', p.created_at DESC) FROM coupon_private.packages p WHERE p.cafe_id = p_cafe), '[]'::jsonb),
    'products', coalesce((SELECT jsonb_agg(jsonb_build_object('id', m.id, 'name', m.name, 'price', m.price, 'image', m.image_url) ORDER BY m.sort_order, m.name)
      FROM public.menu_products m WHERE m.cafe_id = p_cafe AND m.deleted_at IS NULL AND m.available), '[]'::jsonb),
    'subscriptions', coalesce((SELECT jsonb_agg(coupon_private.subscription_json(s) ORDER BY s.created_at DESC)
      FROM (SELECT * FROM coupon_private.subscriptions WHERE cafe_id = p_cafe ORDER BY created_at DESC LIMIT 200) s), '[]'::jsonb),
    'pending', coalesce((SELECT jsonb_agg(jsonb_build_object('id', r.id, 'itemName', r.item_name, 'cost', r.cost, 'at', r.created_at,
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

CREATE FUNCTION public.coupon_package_save(p_cafe uuid, p_actor uuid, p_package jsonb) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_id uuid := nullif(p_package->>'id', '')::uuid; v_items jsonb := coalesce(p_package->'items', '[]'::jsonb); v_item jsonb;
  v_status text := coalesce(p_package->>'status', 'draft');
BEGIN
  IF jsonb_typeof(v_items) <> 'array' OR jsonb_array_length(v_items) NOT BETWEEN 1 AND 100 THEN RAISE EXCEPTION 'اختر وجبة واحدة على الأقل للباقة'; END IF;
  IF v_status NOT IN ('draft', 'active') THEN RAISE EXCEPTION 'حالة الباقة غير صحيحة'; END IF;
  IF v_id IS NULL THEN
    INSERT INTO coupon_private.packages (cafe_id, name, price, coupons, validity_days, daily_limit, terms, status, created_by)
    VALUES (p_cafe, btrim(p_package->>'name'), (p_package->>'price')::numeric, (p_package->>'coupons')::integer,
      (p_package->>'validityDays')::integer, nullif(p_package->>'dailyLimit', '')::integer, coalesce(btrim(p_package->>'terms'), ''), v_status, p_actor)
    RETURNING id INTO v_id;
  ELSE
    UPDATE coupon_private.packages SET name = btrim(p_package->>'name'), price = (p_package->>'price')::numeric,
      coupons = (p_package->>'coupons')::integer, validity_days = (p_package->>'validityDays')::integer,
      daily_limit = nullif(p_package->>'dailyLimit', '')::integer, terms = coalesce(btrim(p_package->>'terms'), ''),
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

CREATE FUNCTION public.coupon_package_archive(p_cafe uuid, p_package uuid) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  UPDATE coupon_private.packages SET status = 'archived', updated_at = now() WHERE id = p_package AND cafe_id = p_cafe AND status <> 'archived';
  RETURN FOUND;
END $$;

-- Sells a package: the customer's loyalty card is found by mobile or issued, and the package is copied onto it
CREATE FUNCTION public.coupon_issue(p_cafe uuid, p_actor_kind text, p_actor uuid, p_actor_name text, p_package uuid,
  p_name text, p_phone text, p_amount numeric, p_method text, p_request_key text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_phone text := brand_phone_private.normalize(p_cafe, p_phone); v_name text := regexp_replace(btrim(p_name), '\s+', ' ', 'g');
  v_package coupon_private.packages%ROWTYPE; v_profile uuid; v_count integer; v_card public.loyalty_cards%ROWTYPE; v_code text;
  v_sub coupon_private.subscriptions%ROWTYPE; v_items jsonb;
BEGIN
  IF p_request_key IS NOT NULL THEN
    SELECT * INTO v_sub FROM coupon_private.subscriptions WHERE request_key = p_request_key AND cafe_id = p_cafe;
    IF FOUND THEN RETURN coupon_private.subscription_json(v_sub) || jsonb_build_object('repeated', true); END IF;
  END IF;
  IF v_phone IS NULL THEN RAISE EXCEPTION 'أدخل جوال العميل بصيغة دولة الحساب أو مع مفتاح الدولة'; END IF;
  IF v_name IS NULL OR char_length(v_name) NOT BETWEEN 2 AND 120 THEN RAISE EXCEPTION 'أدخل اسم العميل'; END IF;
  IF p_amount IS NULL OR p_amount NOT BETWEEN 0 AND 1000000 THEN RAISE EXCEPTION 'أدخل المبلغ المدفوع'; END IF;
  IF p_method NOT IN ('cash', 'transfer', 'card', 'link', 'other') THEN RAISE EXCEPTION 'اختر طريقة الدفع'; END IF;
  SELECT * INTO v_package FROM coupon_private.packages WHERE id = p_package AND cafe_id = p_cafe AND status = 'active';
  IF NOT FOUND THEN RAISE EXCEPTION 'الباقة غير مؤكدة أو غير متاحة'; END IF;
  SELECT jsonb_agg(jsonb_build_object('productId', m.id, 'name', m.name, 'image', m.image_url, 'cost', i.coupon_cost) ORDER BY m.sort_order, m.name)
    INTO v_items FROM coupon_private.package_items i JOIN public.menu_products m ON m.id = i.product_id AND m.deleted_at IS NULL
    WHERE i.package_id = v_package.id;
  IF v_items IS NULL THEN RAISE EXCEPTION 'الباقة بدون وجبات متاحة في المنيو'; END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('loyalty-enroll:' || p_cafe::text || ':' || v_phone, 0));
  SELECT count(*) INTO v_count FROM public.customer_profiles WHERE cafe_id = p_cafe AND phone_normalized = v_phone;
  IF v_count > 1 THEN RAISE EXCEPTION 'رقم العميل مسجل بأكثر من ملف راجع الدعم'; END IF;
  SELECT id INTO v_profile FROM public.customer_profiles WHERE cafe_id = p_cafe AND phone_normalized = v_phone;
  IF v_profile IS NULL THEN
    INSERT INTO public.customer_profiles (cafe_id, full_name, phone, phone_verification_required)
    VALUES (p_cafe, v_name, v_phone, false) RETURNING id INTO v_profile;
    PERFORM public.record_customer_registration_source(v_profile, 'loyalty');
  END IF;
  v_code := public.issue_rast_loyalty_card(v_profile);
  SELECT * INTO v_card FROM public.loyalty_cards WHERE cafe_id = p_cafe AND card_code = v_code;

  INSERT INTO coupon_private.subscriptions (cafe_id, package_id, card_id, customer_name, customer_phone, amount_paid, payment_method,
    coupons_total, package_name, items, terms, daily_limit, expires_at, access_token, issued_by_kind, issued_by, issued_by_name, request_key)
  VALUES (p_cafe, v_package.id, v_card.id, v_name, v_card.customer_phone, round(p_amount, 2), p_method, v_package.coupons,
    v_package.name, v_items, v_package.terms, v_package.daily_limit, now() + make_interval(days => v_package.validity_days),
    encode(extensions.gen_random_bytes(24), 'hex'), p_actor_kind, p_actor, left(p_actor_name, 120), p_request_key)
  RETURNING * INTO v_sub;
  RETURN coupon_private.subscription_json(v_sub);
END $$;

-- The staff screen: a card code or a mobile shows the customer's live packages
CREATE FUNCTION public.coupon_lookup(p_cafe uuid, p_identifier text) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_value text := btrim(coalesce(p_identifier, '')); v_phone text; v_card public.loyalty_cards%ROWTYPE;
BEGIN
  IF v_value = '' OR length(v_value) > 500 THEN RETURN jsonb_build_object('found', false); END IF;
  SELECT * INTO v_card FROM public.loyalty_cards WHERE cafe_id = p_cafe AND (card_code = v_value OR card_code = regexp_replace(v_value, '^.*[/:]', '')) LIMIT 1;
  IF NOT FOUND THEN
    v_phone := brand_phone_private.normalize(p_cafe, v_value);
    IF v_phone IS NOT NULL THEN
      SELECT c.* INTO v_card FROM public.loyalty_cards c JOIN public.customer_profiles p ON p.id = c.customer_profile_id
      WHERE c.cafe_id = p_cafe AND p.phone_normalized = v_phone ORDER BY c.issued_at LIMIT 1;
    END IF;
  END IF;
  IF v_card.id IS NULL THEN RETURN jsonb_build_object('found', false); END IF;
  RETURN jsonb_build_object('found', true, 'customerName', v_card.customer_name, 'cardCode', v_card.card_code,
    'subscriptions', coalesce((SELECT jsonb_agg(coupon_private.subscription_json(s) ORDER BY s.expires_at)
      FROM coupon_private.subscriptions s WHERE s.card_id = v_card.id AND s.status = 'active' AND s.expires_at > now()
        AND s.coupons_used < s.coupons_total), '[]'::jsonb));
END $$;

-- Spends coupons on one meal. Counter: confirmed at once. Remote: held as a pending request for the brand.
CREATE FUNCTION coupon_private.spend(p_cafe uuid, p_subscription uuid, p_product uuid, p_source text, p_status text,
  p_actor_kind text, p_actor uuid, p_actor_name text, p_request_key text) RETURNS jsonb LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE v_sub coupon_private.subscriptions%ROWTYPE; v_item jsonb; v_cost integer; v_red coupon_private.redemptions%ROWTYPE; v_today integer;
BEGIN
  IF p_request_key IS NOT NULL THEN
    SELECT * INTO v_red FROM coupon_private.redemptions WHERE request_key = p_request_key AND cafe_id = p_cafe;
    IF FOUND THEN RETURN jsonb_build_object('id', v_red.id, 'status', v_red.status, 'repeated', true); END IF;
  END IF;
  SELECT * INTO v_sub FROM coupon_private.subscriptions WHERE id = p_subscription AND cafe_id = p_cafe FOR UPDATE;
  IF NOT FOUND OR v_sub.status <> 'active' THEN RAISE EXCEPTION 'الباقة غير متاحة'; END IF;
  IF v_sub.expires_at <= now() THEN RAISE EXCEPTION 'انتهت صلاحية الباقة'; END IF;
  SELECT value INTO v_item FROM jsonb_array_elements(v_sub.items) WHERE value->>'productId' = p_product::text LIMIT 1;
  IF v_item IS NULL THEN RAISE EXCEPTION 'هذه الوجبة ليست ضمن الباقة'; END IF;
  v_cost := coalesce((v_item->>'cost')::integer, 1);
  IF coupon_private.available(v_sub.id) < v_cost THEN RAISE EXCEPTION 'الكوبونات المتبقية لا تكفي لهذه الوجبة'; END IF;
  IF v_sub.daily_limit IS NOT NULL THEN
    SELECT coalesce(sum(cost), 0) INTO v_today FROM coupon_private.redemptions
    WHERE subscription_id = v_sub.id AND status IN ('confirmed', 'pending') AND created_at > now() - interval '24 hours';
    IF v_today + v_cost > v_sub.daily_limit THEN RAISE EXCEPTION 'تجاوز الحد اليومي لهذه الباقة'; END IF;
  END IF;
  IF p_status = 'pending' AND EXISTS (SELECT 1 FROM coupon_private.redemptions WHERE subscription_id = v_sub.id AND status = 'pending') THEN
    RAISE EXCEPTION 'لديك طلب قيد المراجعة انتظر رد المطعم';
  END IF;
  INSERT INTO coupon_private.redemptions (cafe_id, subscription_id, product_id, item_name, cost, source, status, request_key,
    actor_kind, actor_id, actor_name, decided_at)
  VALUES (p_cafe, v_sub.id, p_product, coalesce(v_item->>'name', ''), v_cost, p_source, p_status, p_request_key,
    p_actor_kind, p_actor, left(p_actor_name, 120), CASE WHEN p_status = 'confirmed' THEN now() END)
  RETURNING * INTO v_red;
  IF p_status = 'confirmed' THEN
    UPDATE coupon_private.subscriptions SET coupons_used = coupons_used + v_cost, updated_at = now() WHERE id = v_sub.id;
  END IF;
  RETURN jsonb_build_object('id', v_red.id, 'status', v_red.status, 'available', coupon_private.available(v_sub.id),
    'cardCode', (SELECT card_code FROM public.loyalty_cards WHERE id = v_sub.card_id));
END $$;

CREATE FUNCTION public.coupon_redeem(p_cafe uuid, p_subscription uuid, p_product uuid, p_actor_kind text, p_actor uuid,
  p_actor_name text, p_request_key text) RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  SELECT coupon_private.spend(p_cafe, p_subscription, p_product, 'counter', 'confirmed', p_actor_kind, p_actor, p_actor_name, p_request_key);
$$;

-- The brand accepts or refuses a meal the customer asked for from the card's page
CREATE FUNCTION public.coupon_decide(p_cafe uuid, p_redemption uuid, p_accept boolean, p_actor_kind text, p_actor uuid,
  p_actor_name text, p_note text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_red coupon_private.redemptions%ROWTYPE; v_sub coupon_private.subscriptions%ROWTYPE;
BEGIN
  SELECT * INTO v_red FROM coupon_private.redemptions WHERE id = p_redemption AND cafe_id = p_cafe AND status = 'pending' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'الطلب لم يعد بانتظار الرد'; END IF;
  SELECT * INTO v_sub FROM coupon_private.subscriptions WHERE id = v_red.subscription_id FOR UPDATE;
  IF p_accept AND (v_sub.status <> 'active' OR v_sub.expires_at <= now() OR v_sub.coupons_total - v_sub.coupons_used < v_red.cost) THEN
    UPDATE coupon_private.redemptions SET status = 'rejected', decided_at = now(), actor_kind = p_actor_kind, actor_id = p_actor,
      actor_name = left(p_actor_name, 120), note = 'الباقة لم تعد تكفي لهذا الطلب' WHERE id = v_red.id;
    RAISE EXCEPTION 'الباقة لم تعد تكفي لهذا الطلب ورُفض الطلب';
  END IF;
  UPDATE coupon_private.redemptions SET status = CASE WHEN p_accept THEN 'confirmed' ELSE 'rejected' END, decided_at = now(),
    actor_kind = p_actor_kind, actor_id = p_actor, actor_name = left(p_actor_name, 120), note = left(p_note, 300) WHERE id = v_red.id;
  IF p_accept THEN UPDATE coupon_private.subscriptions SET coupons_used = coupons_used + v_red.cost, updated_at = now() WHERE id = v_sub.id; END IF;
  RETURN jsonb_build_object('status', CASE WHEN p_accept THEN 'confirmed' ELSE 'rejected' END,
    'cardCode', (SELECT card_code FROM public.loyalty_cards WHERE id = v_sub.card_id), 'available', coupon_private.available(v_sub.id));
END $$;

CREATE FUNCTION public.coupon_cancel(p_cafe uuid, p_subscription uuid, p_reason text) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF char_length(btrim(coalesce(p_reason, ''))) < 3 THEN RAISE EXCEPTION 'اكتب سبب الإلغاء'; END IF;
  UPDATE coupon_private.redemptions SET status = 'cancelled', decided_at = now() WHERE subscription_id = p_subscription AND cafe_id = p_cafe AND status = 'pending';
  UPDATE coupon_private.subscriptions SET status = 'cancelled', cancelled_reason = left(btrim(p_reason), 300), updated_at = now()
  WHERE id = p_subscription AND cafe_id = p_cafe AND status = 'active';
  RETURN FOUND;
END $$;

-- The card's own page, opened by its secret link: the customer's live packages on that card and the pending request
CREATE FUNCTION public.coupon_public_card(p_token text) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_sub coupon_private.subscriptions%ROWTYPE; v_card public.loyalty_cards%ROWTYPE;
BEGIN
  IF p_token IS NULL OR p_token !~ '^[a-f0-9]{48}$' THEN RETURN NULL; END IF;
  SELECT * INTO v_sub FROM coupon_private.subscriptions WHERE access_token = p_token;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT * INTO v_card FROM public.loyalty_cards WHERE id = v_sub.card_id;
  RETURN jsonb_build_object('cafeId', v_sub.cafe_id, 'cardCode', v_card.card_code, 'displayNumber', v_card.display_number,
    'customerName', v_card.customer_name, 'stamps', v_card.stamps_in_cycle,
    'current', coupon_private.subscription_json(v_sub) - 'customerPhone' - 'amountPaid' - 'paymentMethod' - 'issuedBy',
    'others', coalesce((SELECT jsonb_agg(coupon_private.subscription_json(s) - 'customerPhone' - 'amountPaid' - 'paymentMethod' - 'issuedBy' ORDER BY s.expires_at)
      FROM coupon_private.subscriptions s WHERE s.card_id = v_card.id AND s.id <> v_sub.id AND s.status = 'active'
        AND s.expires_at > now() AND s.coupons_used < s.coupons_total), '[]'::jsonb));
END $$;

CREATE FUNCTION public.coupon_public_request(p_token text, p_subscription uuid, p_product uuid, p_request_key text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_owner coupon_private.subscriptions%ROWTYPE; v_target coupon_private.subscriptions%ROWTYPE;
BEGIN
  SELECT * INTO v_owner FROM coupon_private.subscriptions WHERE access_token = p_token;
  IF NOT FOUND THEN RAISE EXCEPTION 'الرابط غير صالح'; END IF;
  -- The link opens the card: any live package on the same card can be used from it
  SELECT * INTO v_target FROM coupon_private.subscriptions WHERE id = p_subscription AND card_id = v_owner.card_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'الباقة غير متاحة'; END IF;
  RETURN coupon_private.spend(v_target.cafe_id, v_target.id, p_product, 'remote', 'pending', 'customer', NULL, v_target.customer_name, p_request_key);
END $$;

-- For the wallet pass: the live coupons on a card and the link to its page
CREATE FUNCTION public.coupon_card_summary(p_card uuid) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT CASE WHEN count(*) = 0 THEN NULL ELSE jsonb_build_object('available', sum(coupon_private.available(s.id)),
    'total', sum(s.coupons_total), 'packageName', (array_agg(s.package_name ORDER BY s.expires_at))[1],
    'expiresAt', min(s.expires_at), 'token', (array_agg(s.access_token ORDER BY s.created_at DESC))[1]) END
  FROM coupon_private.subscriptions s WHERE s.card_id = p_card AND s.status = 'active' AND s.expires_at > now() AND s.coupons_used < s.coupons_total;
$$;

DO $grants$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['coupon_admin_read(uuid)', 'coupon_package_save(uuid,uuid,jsonb)', 'coupon_package_archive(uuid,uuid)',
    'coupon_issue(uuid,text,uuid,text,uuid,text,text,numeric,text,text)', 'coupon_lookup(uuid,text)',
    'coupon_redeem(uuid,uuid,uuid,text,uuid,text,text)', 'coupon_decide(uuid,uuid,boolean,text,uuid,text,text)',
    'coupon_cancel(uuid,uuid,text)', 'coupon_public_card(text)', 'coupon_public_request(text,uuid,uuid,text)', 'coupon_card_summary(uuid)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon, authenticated', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO service_role', f);
  END LOOP;
END $grants$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA coupon_private FROM PUBLIC, anon, authenticated;
GRANT USAGE ON SCHEMA coupon_private TO service_role;
