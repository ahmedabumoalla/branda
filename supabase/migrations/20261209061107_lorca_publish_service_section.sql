BEGIN;
SET LOCAL lock_timeout = '5s';

-- Release this section only after the new LORCA public portfolio has been verified.
-- The revision belongs to the exact category hidden from the former price-based site.
DO $publish$
DECLARE
  tenant constant uuid := '7a12eec6-97e0-42fa-9d84-ecad1fdd38c6';
  section_id constant uuid := '489b9f40-6ee7-592d-91de-2d1560f84ab8';
  staged_at constant timestamptz := '2026-12-09 05:54:59.292747+00';
  section public.menu_categories%ROWTYPE;
BEGIN
  PERFORM 1 FROM public.cafes WHERE id = tenant AND slug = 'brand-4e6abe01b815'
    AND deleted_at IS NULL AND status = 'active' AND business_category = 'other'
    AND business_category_custom_name = 'شركات الأعمال الاستشارية' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Lorca account changed before publication'; END IF;
  SELECT * INTO STRICT section FROM public.menu_categories WHERE id = section_id AND cafe_id = tenant
    AND name = 'خدمات لوركا' AND branch_id IS NULL AND deleted_at IS NULL FOR UPDATE;
  IF section.visible THEN RETURN; END IF;
  UPDATE public.menu_categories SET visible = true
    WHERE id = section_id AND cafe_id = tenant AND visible = false AND updated_at = staged_at;
  IF NOT FOUND THEN RAISE EXCEPTION 'Lorca section changed after staging; preserve the owner revision'; END IF;
END $publish$;

COMMIT;
