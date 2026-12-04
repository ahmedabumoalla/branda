-- Khayal Aldeem seller definitions, the last options (2026-12-04):
-- «إضافة عملاء نقديين»: the cashier registers a cash customer (name and mobile) from the till; an existing customer with the
--   same mobile is returned instead of a duplicate. Same original customer record the customers page uses.
-- «إدخال عميل نقدي»: a sale without a registered customer may carry the cash customer's name and mobile on the invoice note.
-- «استخدام الكروت الخاصة»: the cashier scans a customer's own card (the customer barcode or code saved in the customer file).
-- «إصدار التصحيح الضريبي مباشرة»: the switch is the existing direct tax correction permission (tax_direct): saving the seller
--   definition grants or removes it, and the definition shows its current state.
-- «تنبيه في الجرد»: each POS item says whether an open stocktake of the point's warehouse covers it, for the cashier's alert.
BEGIN;

CREATE FUNCTION public.aldeem_pos_add_customer(p_cafe uuid, p_point uuid, p_name text, p_phone text, p_request uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $$
DECLARE c uuid := p_cafe; p aldeem_pos_private.points; v_name text := btrim(coalesce(p_name, '')); v_phone text := btrim(coalesce(p_phone, '')); found_id uuid;
  before_context text := current_setting('aldeem.pos_context', true);
BEGIN
  PERFORM aldeem_pos_private.role_for(c);
  p := aldeem_pos_private.point(c, p_point); PERFORM aldeem_pos_private.enter(c, p.id);
  IF NOT aldeem_pos_private.seller_has(aldeem_pos_private.my_seller(c), 'إضافة عملاء نقديين') THEN RAISE EXCEPTION 'إضافة العملاء من الكاشير غير مسموحة لك في تعريف البائع' USING ERRCODE = '42501'; END IF;
  IF p_request IS NULL OR length(v_name) NOT BETWEEN 2 AND 150 OR public.normalize_customer_phone(v_phone) IS NULL OR NOT brand_phone_private.valid_mobile(public.normalize_customer_phone(v_phone)) THEN
    RAISE EXCEPTION 'أدخل اسم العميل ورقم جوال صحيحًا' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(c::text, 60412));
  SELECT id INTO found_id FROM public.bf_parties WHERE cafe_id = c AND kind = 'customer' AND (id = p_request OR public.normalize_customer_phone(bf_parties.phone) = public.normalize_customer_phone(v_phone)) ORDER BY (id = p_request) DESC, active DESC LIMIT 1;
  IF found_id IS NULL THEN
    INSERT INTO public.bf_parties (id, cafe_id, kind, name, phone, details) VALUES (p_request, c, 'customer', v_name, public.normalize_customer_phone(v_phone), '{"customerType":"cash"}'::jsonb) RETURNING id INTO found_id;
  END IF;
  PERFORM set_config('aldeem.pos_context', coalesce(before_context, ''), true);
  RETURN (SELECT to_jsonb(x) || jsonb_build_object('points', public.erp_points_balance(c, x.phone)) FROM (SELECT a.id, a.name, a.phone, a.kind, a.email, a.tax_number, a.active, 0 balance FROM public.bf_parties a WHERE a.cafe_id = c AND a.id = found_id) x);
END $$;

CREATE FUNCTION public.aldeem_pos_customer_card(p_cafe uuid, p_point uuid, p_code text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $$
DECLARE c uuid := p_cafe; p aldeem_pos_private.points; code text := btrim(translate(coalesce(p_code, ''), '٠١٢٣٤٥٦٧٨٩', '0123456789')); result jsonb;
  before_context text := current_setting('aldeem.pos_context', true);
BEGIN
  PERFORM aldeem_pos_private.role_for(c);
  p := aldeem_pos_private.point(c, p_point); PERFORM aldeem_pos_private.enter(c, p.id);
  IF NOT aldeem_pos_private.seller_has(aldeem_pos_private.my_seller(c), 'استخدام الكروت الخاصة') THEN RAISE EXCEPTION 'استخدام الكروت الخاصة غير مسموح لك في تعريف البائع' USING ERRCODE = '42501'; END IF;
  IF length(code) NOT BETWEEN 1 AND 100 THEN RETURN '[]'::jsonb; END IF;
  SELECT coalesce(jsonb_agg(to_jsonb(x) || jsonb_build_object('points', public.erp_points_balance(c, x.phone))), '[]'::jsonb) INTO result FROM (
    SELECT a.id, a.name, a.phone, a.kind, a.email, a.tax_number, a.active, 0 balance FROM public.bf_parties a
    WHERE a.cafe_id = c AND a.kind = 'customer' AND a.active AND erp_branch_private.allowed_resource(c, p.branch_id, 'customer', a.id)
      AND (lower(btrim(coalesce(a.details->>'customerBarcode', ''))) = lower(code) OR lower(btrim(coalesce(a.details->>'customerCode', ''))) = lower(code))
    ORDER BY a.name, a.id LIMIT 5) x;
  PERFORM set_config('aldeem.pos_context', coalesce(before_context, ''), true);
  RETURN result;
END $$;

-- «إدخال عميل نقدي»: the cash customer's name and mobile on a sale without a registered customer
CREATE FUNCTION aldeem_pos_private.cash_customer_note(c uuid, p_payload jsonb) RETURNS text LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO ''
AS $$
DECLARE name text := left(btrim(coalesce(p_payload#>>'{cashCustomer,name}', '')), 80); phone text := left(btrim(coalesce(p_payload#>>'{cashCustomer,phone}', '')), 20);
BEGIN
  IF name = '' AND phone = '' THEN RETURN NULL; END IF;
  IF NOT aldeem_pos_private.seller_has(aldeem_pos_private.my_seller(c), 'إدخال عميل نقدي') THEN RAISE EXCEPTION 'إدخال بيانات العميل النقدي غير مسموح لك في تعريف البائع' USING ERRCODE = '42501'; END IF;
  IF nullif(p_payload->>'partyId', '') IS NOT NULL THEN RAISE EXCEPTION 'العميل المسجل يغني عن بيانات العميل النقدي' USING ERRCODE = '22023'; END IF;
  IF phone <> '' AND phone !~ '^[0-9+ ]{5,20}$' THEN RAISE EXCEPTION 'راجع رقم جوال العميل النقدي' USING ERRCODE = '22023'; END IF;
  RETURN concat_ws(' ', 'العميل النقدي', nullif(name, ''), nullif(phone, ''));
END $$;

-- «إصدار التصحيح الضريبي مباشرة» is the direct tax correction permission of the employee's user
CREATE OR REPLACE FUNCTION aldeem_pos_private.seller_definition(c uuid, employee uuid) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO ''
AS $$
  WITH base AS (
    SELECT coalesce(
      (SELECT jsonb_build_object('flags', to_jsonb(s.flags), 'choices', aldeem_pos_private.seller_defaults()->'choices' || s.choices,
         'limits', aldeem_pos_private.seller_defaults()->'limits' || s.limits, 'revision', s.revision, 'saved', true)
       FROM aldeem_pos_private.seller_permissions s WHERE s.cafe_id = c AND s.employee_id = employee),
      aldeem_pos_private.seller_defaults() || '{"revision":0,"saved":false}'::jsonb) AS d
  ), direct AS (
    SELECT EXISTS (SELECT 1 FROM aldeem_pos_private.tax_direct t JOIN public.erp_hr_employees e ON e.cafe_id = t.cafe_id AND e.user_id = t.actor
      WHERE t.cafe_id = c AND e.id = employee) AS is_on
  )
  SELECT jsonb_set(base.d, '{flags}', coalesce((SELECT jsonb_agg(f) FROM jsonb_array_elements_text(base.d->'flags') f WHERE f <> 'إصدار التصحيح الضريبي مباشرة'), '[]'::jsonb)
    || CASE WHEN direct.is_on THEN '["إصدار التصحيح الضريبي مباشرة"]'::jsonb ELSE '[]'::jsonb END)
  FROM base, direct;
$$;

DO $save$
DECLARE d text := pg_get_functiondef('public.aldeem_seller_permissions_save(uuid,text[],jsonb,jsonb,integer)'::regprocedure);
  a text := $x$  PERFORM public.write_audit_log(c, 'aldeem_seller_permissions'$x$;
BEGIN
  IF (length(d) - length(replace(d, a, ''))) / length(a) <> 1 THEN RAISE EXCEPTION 'seller save anchor changed'; END IF;
  EXECUTE replace(d, a, $x$  IF 'إصدار التصحيح الضريبي مباشرة' = ANY (p_flags) THEN
    INSERT INTO aldeem_pos_private.tax_direct (cafe_id, actor) SELECT c, e.user_id FROM public.erp_hr_employees e WHERE e.cafe_id = c AND e.id = p_employee AND e.user_id IS NOT NULL ON CONFLICT DO NOTHING;
  ELSE
    DELETE FROM aldeem_pos_private.tax_direct t USING public.erp_hr_employees e WHERE t.cafe_id = c AND e.cafe_id = c AND e.id = p_employee AND t.actor = e.user_id;
  END IF;
$x$ || a);
END $save$;

DO $execute$
DECLARE d text := pg_get_functiondef('public.aldeem_pos_execute(uuid,text,jsonb,uuid)'::regprocedure);
  a text := $x$nullif(left(btrim(p_payload->>'note'),240),''),$x$;
BEGIN
  IF (length(d) - length(replace(d, a, ''))) / length(a) <> 1 THEN RAISE EXCEPTION 'pos execute anchor changed'; END IF;
  EXECUTE replace(d, a, a || $x$aldeem_pos_private.cash_customer_note(c,p_payload),$x$);
END $execute$;

-- «تنبيه في الجرد»: an open stocktake of the point's warehouse that lists the item
DO $product$
DECLARE d text := pg_get_functiondef('aldeem_pos_private.stock_product(uuid,uuid,uuid)'::regprocedure);
  a text := $x$ RETURN v||jsonb_build_object('maxPerSale',$x$;
BEGIN
  IF (length(d) - length(replace(d, a, ''))) / length(a) <> 1 THEN RAISE EXCEPTION 'stock product anchor changed'; END IF;
  EXECUTE replace(d, a, $x$ RETURN v||jsonb_build_object('inStocktake',EXISTS(SELECT 1 FROM public.erp_inventory_documents x WHERE x.cafe_id=c AND x.kind='stocktake' AND x.status IN('draft','pending','counted') AND x.warehouse_id=p.warehouse_id AND strpos(x.payload::text,i::text)>0),'maxPerSale',$x$);
END $product$;

REVOKE ALL ON FUNCTION aldeem_pos_private.cash_customer_note(uuid, jsonb), aldeem_pos_private.seller_definition(uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.aldeem_pos_add_customer(uuid, uuid, text, text, uuid), public.aldeem_pos_customer_card(uuid, uuid, text) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.aldeem_pos_add_customer(uuid, uuid, text, text, uuid), public.aldeem_pos_customer_card(uuid, uuid, text) TO authenticated;
COMMIT;
