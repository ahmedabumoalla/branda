BEGIN;
SET LOCAL lock_timeout = '5s';

-- The previous public design displays a numeric price for every entry. Keep
-- the three company services editable while the new public portfolio awaits release.
DO $stage$
DECLARE
  tenant constant uuid := '7a12eec6-97e0-42fa-9d84-ecad1fdd38c6';
  section_id constant uuid := '489b9f40-6ee7-592d-91de-2d1560f84ab8';
  section public.menu_categories%ROWTYPE;
  expected_names text[] := ARRAY['المايكروسمنت','التشطيبات الديكورية','اختيار الألوان والخامات'];
  expected_ids uuid[] := ARRAY['02e364bf-f44c-5b65-8be1-6b2dde69a6df','2c136149-dc97-5556-9b40-cbfc9d31618f','f4570742-d47d-5d10-8a11-6f9e5ea2f8bf']::uuid[];
  matches boolean;
BEGIN
  PERFORM 1 FROM public.cafes WHERE id = tenant AND slug = 'brand-4e6abe01b815'
    AND status = 'active' AND deleted_at IS NULL AND business_category = 'other'
    AND business_category_custom_name = 'شركات الأعمال الاستشارية' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Lorca account changed'; END IF;
  SELECT * INTO STRICT section FROM public.menu_categories
    WHERE id = section_id AND cafe_id = tenant AND name = 'خدمات لوركا' AND branch_id IS NULL AND deleted_at IS NULL FOR UPDATE;
  IF NOT section.visible THEN RETURN; END IF;
  PERFORM 1 FROM public.menu_products WHERE cafe_id = tenant AND category_id = section_id FOR UPDATE;
  SELECT array_agg(id ORDER BY sort_order) = expected_ids
     AND array_agg(name ORDER BY sort_order) = expected_names
     AND bool_and(branch_id IS NULL AND deleted_at IS NULL AND available AND catalog_kind = 'service' AND price = 0)
  INTO matches FROM public.menu_products WHERE cafe_id = tenant AND category_id = section_id;
  IF matches IS DISTINCT FROM true THEN RAISE EXCEPTION 'Lorca opening services changed'; END IF;
  UPDATE public.menu_categories SET visible = false WHERE id = section_id AND cafe_id = tenant AND visible;
END $stage$;

COMMIT;
