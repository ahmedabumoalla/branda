-- Khayal Aldeem tax identity in «إعدادات الضرائب» (2026-12-09): the owner enters the VAT number, the seller identifier and the national
-- address in the tax settings card. Acts for Khayal Aldeem only, every other brand keeps its current behaviour.
-- T1 aldeem_tax_private.missing: readiness also needs the seller identifier and a complete national address (building 4 digits, street,
--    district, city, postal code 5 digits), the same rules the card checks before saving
-- T2 aldeem_tax_private.guard_sale: its messages point to «إعدادات الضرائب»
-- T3 brand_finance_private.issue_manual_invoice_shipping_actor and issue_company_invoice_actor: an Aldeem invoice with incomplete tax
--    identity is refused with the same message as the cashier, before the generic seller check
-- T4 public.aldeem_tax_status: readable by the Aldeem owner, a platform admin in maintenance and Aldeem staff with the config-taxes or
--    account-settings view tick; returns each identity field
--    and the edit rights (canEdit for the rate, owner only as before; canEditIdentity for the identity)
-- T5 public.aldeem_tax_identity_save (new): saves only the tax identity into the central settings (erp_system_settings general and
--    cafe_settings tax_number and commercial_register, the same places the account settings form writes), with the central lock,
--    revision and request rules. Allowed for the owner, a platform admin in maintenance and Aldeem staff with the config-taxes update tick
BEGIN;

CREATE FUNCTION pg_temp.patch(p_fn regprocedure, p_anchor text, p_replacement text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE d text := pg_get_functiondef(p_fn); n int := (length(d) - length(replace(d, p_anchor, ''))) / length(p_anchor);
BEGIN
  IF n <> 1 THEN RAISE EXCEPTION 'anchor in % found % times: %', p_fn, n, left(p_anchor, 90); END IF;
  EXECUTE replace(d, p_anchor, p_replacement);
END $$;

-- T1
CREATE OR REPLACE FUNCTION aldeem_tax_private.missing(c uuid)
RETURNS text[] LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO '' AS $$
  WITH g AS (SELECT coalesce((SELECT payload FROM public.erp_system_settings WHERE cafe_id = c AND kind = 'general'), '{}'::jsonb) p)
  SELECT array_remove(ARRAY[
    CASE WHEN coalesce((SELECT vat_rate FROM public.bf_settings WHERE cafe_id = c), 0) <= 0 THEN 'نسبة ضريبة القيمة المضافة' END,
    CASE WHEN coalesce((SELECT btrim(tax_number) FROM public.cafe_settings WHERE cafe_id = c), '') !~ '^3[0-9]{13}3$' THEN 'الرقم الضريبي للمنشأة' END,
    CASE WHEN coalesce(g.p->>'identifierType', '') NOT IN ('CRN', 'MOM', 'MLS', 'SAG', '700', 'TIN', 'NAT', 'IQA', 'GCC')
      OR length(btrim(coalesce(g.p->>'identifier', ''))) NOT BETWEEN 1 AND 50
      OR (g.p->>'identifierType' IN ('CRN', '700', 'NAT', 'IQA') AND btrim(coalesce(g.p->>'identifier', '')) !~ '^[0-9]{10}$') THEN 'معرّف المنشأة' END,
    CASE WHEN btrim(coalesce(g.p->>'building', '')) !~ '^[0-9]{4}$' OR length(btrim(coalesce(g.p->>'street', ''))) < 2
      OR length(btrim(coalesce(g.p->>'district', ''))) < 2 OR length(btrim(coalesce(g.p->>'city', ''))) < 2
      OR btrim(coalesce(g.p->>'postal', '')) !~ '^[0-9]{5}$' THEN 'العنوان الوطني' END
  ], NULL) FROM g;
$$;
REVOKE ALL ON FUNCTION aldeem_tax_private.missing(uuid) FROM PUBLIC, anon, authenticated, service_role;

-- T2
SELECT pg_temp.patch('aldeem_tax_private.guard_sale()'::regprocedure,
  $p$'أكمل % من إعدادات الحساب قبل إصدار الفواتير الضريبية'$p$,
  $p$'أكمل % من إعدادات الضرائب قبل إصدار الفواتير الضريبية'$p$);
SELECT pg_temp.patch('aldeem_tax_private.guard_sale()'::regprocedure,
  $p$'الفاتورة بلا ضريبة قيمة مضافة راجع إعدادات الحساب'$p$,
  $p$'الفاتورة بلا ضريبة قيمة مضافة راجع إعدادات الضرائب'$p$);

-- T3
DO $do$
DECLARE f regprocedure; anchor text := $a$IF coalesce(length(btrim(seller->>'name')),0) NOT BETWEEN 2 AND 160$a$;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'brand_finance_private.issue_manual_invoice_shipping_actor(uuid,boolean,uuid,uuid,integer,numeric,uuid,text)'::regprocedure,
    'brand_finance_private.issue_company_invoice_actor(uuid,boolean,uuid,uuid,integer,numeric,uuid,text)'::regprocedure] LOOP
    PERFORM pg_temp.patch(f, anchor,
      $r$IF EXISTS(SELECT 1 FROM public.cafes WHERE id=p_cafe_id AND slug='khayal-aldeem') AND cardinality(aldeem_tax_private.missing(p_cafe_id))>0 THEN
    RAISE EXCEPTION 'أكمل % من إعدادات الضرائب قبل إصدار الفواتير الضريبية',array_to_string(aldeem_tax_private.missing(p_cafe_id),' و') USING ERRCODE='22023';END IF;
  $r$ || anchor);
  END LOOP;
END $do$;

-- T4
CREATE OR REPLACE FUNCTION public.aldeem_tax_status(p_cafe uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE r text; s public.bf_settings; seller jsonb; g public.erp_system_settings; p jsonb;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.cafes WHERE id = p_cafe AND slug = 'khayal-aldeem') THEN RAISE EXCEPTION 'هذه المساحة خاصة بحساب الديم' USING ERRCODE = '42501'; END IF;
  r := brand_finance_private.role_for(p_cafe);
  IF auth.uid() IS NULL OR NOT (r IS NOT DISTINCT FROM 'owner' OR aldeem_people_private.settings_staff(p_cafe, ARRAY['config-taxes'], 'view')
    OR aldeem_people_private.settings_staff(p_cafe, ARRAY['account-settings'], 'view')) THEN
    RAISE EXCEPTION 'إعدادات الضرائب ليست ضمن صلاحياتك' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO s FROM public.bf_settings WHERE cafe_id = p_cafe;
  seller := brand_finance_private.company_seller(p_cafe, '{}'::jsonb);
  SELECT * INTO g FROM public.erp_system_settings WHERE cafe_id = p_cafe AND kind = 'general';
  p := coalesce(g.payload, '{}'::jsonb);
  RETURN jsonb_build_object(
    'vatRate', coalesce(s.vat_rate, 0), 'taxInclusive', coalesce(s.tax_inclusive, true), 'closedThrough', s.closed_through,
    'legalName', (SELECT name FROM public.cafes WHERE id = p_cafe), 'address', coalesce(seller->>'address', ''),
    'vatNumber', coalesce((SELECT btrim(tax_number) FROM public.cafe_settings WHERE cafe_id = p_cafe), ''),
    'identifierType', coalesce(p->>'identifierType', ''),
    'identifier', coalesce(nullif(p->>'identifier', ''), (SELECT commercial_register FROM public.cafe_settings WHERE cafe_id = p_cafe), ''),
    'building', coalesce(p->>'building', ''), 'street', coalesce(p->>'street', ''), 'secondary', coalesce(p->>'secondary', ''),
    'district', coalesce(p->>'district', ''), 'city', coalesce(p->>'city', ''), 'postal', coalesce(p->>'postal', ''),
    'shortAddress', coalesce(p->>'shortAddress', ''), 'revision', coalesce(g.revision, 0),
    'missing', to_jsonb(aldeem_tax_private.missing(p_cafe)), 'canEdit', r = 'owner',
    'canEditIdentity', r = 'owner' OR aldeem_people_private.settings_staff(p_cafe, ARRAY['config-taxes'], 'update'));
END $$;
REVOKE ALL ON FUNCTION public.aldeem_tax_status(uuid) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.aldeem_tax_status(uuid) TO authenticated;

-- T5
CREATE OR REPLACE FUNCTION public.aldeem_tax_identity_save(p_cafe uuid, p_data jsonb, p_request uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE rev integer; current_revision integer; prior erp_settings_private.requests; cfg jsonb; result jsonb; issue text;
  v_kind text := btrim(coalesce(p_data->>'identifierType', '')); v_ident text := btrim(coalesce(p_data->>'identifier', ''));
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.cafes WHERE id = p_cafe AND slug = 'khayal-aldeem') THEN RAISE EXCEPTION 'هذه المساحة خاصة بحساب الديم' USING ERRCODE = '42501'; END IF;
  IF auth.uid() IS NULL OR NOT (brand_finance_private.role_for(p_cafe) IS NOT DISTINCT FROM 'owner'
    OR aldeem_people_private.settings_staff(p_cafe, ARRAY['config-taxes'], 'update')) THEN
    RAISE EXCEPTION 'تعديل بيانات الضريبة ليس ضمن صلاحياتك' USING ERRCODE = '42501';
  END IF;
  IF p_request IS NULL OR jsonb_typeof(p_data) IS DISTINCT FROM 'object' OR jsonb_typeof(p_data->'revision') IS DISTINCT FROM 'number'
    OR EXISTS (SELECT 1 FROM jsonb_each(p_data) e WHERE e.key NOT IN ('revision', 'taxNumber', 'identifierType', 'identifier', 'building', 'street',
      'secondary', 'district', 'city', 'postal', 'shortAddress') OR (e.key <> 'revision' AND jsonb_typeof(e.value) <> 'string'))
  THEN RAISE EXCEPTION 'بيانات الضريبة غير صالحة' USING ERRCODE = '22023'; END IF;
  rev := (p_data->>'revision')::integer;
  issue := CASE
    WHEN btrim(coalesce(p_data->>'taxNumber', '')) !~ '^3[0-9]{13}3$' THEN 'الرقم الضريبي يتكون من 15 رقمًا ويبدأ وينتهي بالرقم 3'
    WHEN v_kind NOT IN ('CRN', 'MOM', 'MLS', 'SAG', '700', 'TIN', 'NAT', 'IQA', 'GCC') THEN 'اختر نوع معرّف المنشأة'
    WHEN v_kind IN ('CRN', '700', 'NAT', 'IQA') AND v_ident !~ '^[0-9]{10}$' THEN 'رقم المعرّف يتكون من 10 أرقام'
    WHEN length(v_ident) NOT BETWEEN 1 AND 50 OR v_ident ~ '[[:cntrl:]]' THEN 'أدخل رقم معرّف المنشأة'
    WHEN btrim(coalesce(p_data->>'building', '')) !~ '^[0-9]{4}$' THEN 'رقم المبنى 4 أرقام'
    WHEN length(btrim(coalesce(p_data->>'street', ''))) NOT BETWEEN 2 AND 200 THEN 'أدخل اسم الشارع'
    WHEN btrim(coalesce(p_data->>'secondary', '')) !~ '^([0-9]{4})?$' THEN 'الرقم الإضافي 4 أرقام'
    WHEN length(btrim(coalesce(p_data->>'district', ''))) NOT BETWEEN 2 AND 100 THEN 'أدخل الحي'
    WHEN length(btrim(coalesce(p_data->>'city', ''))) NOT BETWEEN 2 AND 100 THEN 'أدخل المدينة'
    WHEN btrim(coalesce(p_data->>'postal', '')) !~ '^[0-9]{5}$' THEN 'الرمز البريدي 5 أرقام'
    WHEN btrim(coalesce(p_data->>'shortAddress', '')) !~ '^([A-Za-z]{4}[0-9]{4})?$' THEN 'العنوان المختصر 4 أحرف لاتينية و4 أرقام'
    WHEN EXISTS (SELECT 1 FROM jsonb_each_text(p_data) e WHERE e.key <> 'revision' AND e.value ~ '[[:cntrl:]]') THEN 'بيانات الضريبة غير صالحة'
  END;
  IF issue IS NOT NULL THEN RAISE EXCEPTION '%', issue USING ERRCODE = '22023'; END IF;
  -- The same lock, request record and revision rule as the central settings write
  PERFORM pg_advisory_xact_lock(hashtextextended(p_cafe::text || ':system-settings', 0));
  SELECT * INTO prior FROM erp_settings_private.requests WHERE cafe_id = p_cafe AND request_id = p_request;
  IF FOUND THEN
    IF prior.actor <> auth.uid() OR prior.action <> 'tax_identity' OR prior.fingerprint <> md5(p_data::text) THEN RAISE EXCEPTION 'معرف العملية مستخدم لبيانات مختلفة'; END IF;
    RETURN prior.result;
  END IF;
  SELECT revision INTO current_revision FROM public.erp_system_settings WHERE cafe_id = p_cafe AND kind = 'general' FOR UPDATE;
  IF coalesce(current_revision, 0) IS DISTINCT FROM rev THEN RAISE EXCEPTION 'تغيرت الإعدادات أعد تحميلها' USING ERRCODE = '40001'; END IF;
  cfg := jsonb_build_object('taxNumber', btrim(p_data->>'taxNumber'), 'identifierType', v_kind, 'identifier', v_ident,
    'building', btrim(p_data->>'building'), 'street', btrim(p_data->>'street'), 'secondary', btrim(coalesce(p_data->>'secondary', '')),
    'district', btrim(p_data->>'district'), 'city', btrim(p_data->>'city'), 'postal', btrim(p_data->>'postal'),
    'shortAddress', upper(btrim(coalesce(p_data->>'shortAddress', ''))), 'country', 'SA');
  INSERT INTO public.erp_system_settings (cafe_id, kind, payload) VALUES (p_cafe, 'general', cfg)
  ON CONFLICT (cafe_id, kind) DO UPDATE SET payload = erp_system_settings.payload || excluded.payload, revision = erp_system_settings.revision + 1, updated_at = now();
  INSERT INTO public.cafe_settings (cafe_id) VALUES (p_cafe) ON CONFLICT (cafe_id) DO NOTHING;
  UPDATE public.cafe_settings SET tax_number = cfg->>'taxNumber', commercial_register = v_ident WHERE cafe_id = p_cafe;
  result := jsonb_build_object('revision', rev + 1, 'missing', to_jsonb(aldeem_tax_private.missing(p_cafe)));
  INSERT INTO public.erp_system_events (cafe_id, actor, action, target) VALUES (p_cafe, auth.uid(), 'tax_identity', 'general');
  INSERT INTO erp_settings_private.requests VALUES (p_cafe, p_request, auth.uid(), 'tax_identity', md5(p_data::text), result);
  RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.aldeem_tax_identity_save(uuid, jsonb, uuid) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.aldeem_tax_identity_save(uuid, jsonb, uuid) TO authenticated;

COMMIT;
