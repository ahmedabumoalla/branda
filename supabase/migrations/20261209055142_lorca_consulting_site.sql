BEGIN;
SET LOCAL lock_timeout = '5s';

DO $lorca$
DECLARE
  tenant constant uuid := '7a12eec6-97e0-42fa-9d84-ecad1fdd38c6';
  section_id constant uuid := '489b9f40-6ee7-592d-91de-2d1560f84ab8';
  logo constant text := '7a12eec6-97e0-42fa-9d84-ecad1fdd38c6/logo/b678c23f-b7a5-5cd0-ab55-8b552287858b.webp';
  company public.cafes%ROWTYPE;
  settings public.cafe_settings%ROWTYPE;
  identity public.cafe_custom_identity%ROWTYPE;
BEGIN
  SELECT * INTO STRICT company FROM public.cafes
    WHERE id = tenant AND slug = 'brand-4e6abe01b815' AND name = 'لوركا'
      AND deleted_at IS NULL AND status = 'active' FOR UPDATE;
  IF company.business_category = 'cafes_coffee' AND company.business_category_custom_name IS NULL THEN
    UPDATE public.cafes SET business_category = 'other', business_category_custom_name = 'شركات الأعمال الاستشارية' WHERE id = tenant;
  ELSIF company.business_category <> 'other' OR company.business_category_custom_name IS DISTINCT FROM 'شركات الأعمال الاستشارية' THEN
    RAISE EXCEPTION 'Lorca classification changed';
  END IF;
  SELECT * INTO STRICT settings FROM public.cafe_settings WHERE cafe_id = tenant FOR UPDATE;
  SELECT * INTO identity FROM public.cafe_custom_identity WHERE cafe_id = tenant FOR UPDATE;
  IF settings.logo_url IS NOT NULL OR identity.logo_url IS NOT NULL
      OR coalesce(settings.logo_storage_path, logo) <> logo OR coalesce(identity.logo_storage_path, logo) <> logo THEN
    RAISE EXCEPTION 'Lorca logo changed';
  END IF;
  IF settings.logo_storage_path IS DISTINCT FROM logo OR identity.logo_storage_path IS DISTINCT FROM logo THEN
    PERFORM public.agent_apply_brand_logo(tenant, logo, '{"primary":"#27201A","secondary":"#AF8C54","text":"#F8F4EB"}'::jsonb);
  END IF;
  -- The opening catalogue only runs on the verified empty, unbranched account.
  -- Owner edits, including disabling or deleting a service, remain authoritative on a replay.
  IF EXISTS (SELECT 1 FROM public.menu_categories WHERE cafe_id = tenant AND id = section_id) THEN RETURN; END IF;
  IF EXISTS (SELECT 1 FROM public.branches WHERE cafe_id = tenant)
    OR EXISTS (SELECT 1 FROM public.menu_categories WHERE cafe_id = tenant)
    OR EXISTS (SELECT 1 FROM public.menu_products WHERE cafe_id = tenant) THEN
    RAISE EXCEPTION 'Lorca account catalogue changed';
  END IF;
  INSERT INTO public.menu_categories(id, cafe_id, name, sort_order, visible)
    VALUES (section_id, tenant, 'خدمات لوركا', 0, true);
  -- The shared catalogue requires a numeric price. The consulting site never publishes a selling price.
  INSERT INTO public.menu_products(id, cafe_id, category_id, name, catalog_kind, price, available, sort_order, available_for_pickup) VALUES
    ('02e364bf-f44c-5b65-8be1-6b2dde69a6df', tenant, section_id, 'المايكروسمنت', 'service', 0, true, 0, false),
    ('2c136149-dc97-5556-9b40-cbfc9d31618f', tenant, section_id, 'التشطيبات الديكورية', 'service', 0, true, 1, false),
    ('f4570742-d47d-5d10-8a11-6f9e5ea2f8bf', tenant, section_id, 'اختيار الألوان والخامات', 'service', 0, true, 2, false);
END $lorca$;

COMMIT;
