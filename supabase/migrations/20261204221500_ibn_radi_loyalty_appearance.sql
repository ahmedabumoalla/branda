BEGIN;

-- The private cafe-logos asset was uploaded and its bytes verified before linking it.
DO $appearance$
DECLARE
  target CONSTANT uuid := '7c5ec5d1-b7da-4a9a-acdc-e811281fdb51';
  logo CONSTANT text := '7c5ec5d1-b7da-4a9a-acdc-e811281fdb51/identity/ibn-radi-fb292694f1c3e737.webp';
  settings public.cafe_settings%ROWTYPE;
  program public.cafe_loyalty_programs%ROWTYPE;
BEGIN
  PERFORM 1 FROM public.cafes WHERE id = target AND slug = 'brand-9c857db8d0bd'
    AND status::text = 'active' AND deleted_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Ibn Radi account unavailable'; END IF;

  SELECT * INTO STRICT settings FROM public.cafe_settings WHERE cafe_id = target FOR UPDATE;
  SELECT * INTO STRICT program FROM public.cafe_loyalty_programs WHERE cafe_id = target FOR UPDATE;
  IF settings.logo_url IS NOT NULL OR (settings.logo_storage_path IS NOT NULL AND settings.logo_storage_path <> logo) THEN
    RAISE EXCEPTION 'Ibn Radi logo changed before publication';
  END IF;
  IF settings.logo_storage_path IS NULL THEN
    UPDATE public.cafe_settings SET logo_storage_path = logo WHERE cafe_id = target;
  END IF;

  IF (program.card_background, program.card_foreground, program.card_accent) = ('#173E45', '#FFF2D6', '#E4AE58')
    AND program.card_design->>'stampStyle' = 'brand' THEN RETURN; END IF;
  IF (upper(program.card_background), upper(program.card_foreground), upper(program.card_accent))
    IS DISTINCT FROM ('#4A281D', '#FCF8F3', '#D9A33F') OR program.card_design->>'stampStyle' IS NOT NULL THEN
    RAISE EXCEPTION 'Ibn Radi loyalty appearance changed before publication';
  END IF;
  UPDATE public.cafe_loyalty_programs
    SET card_background = '#173E45', card_foreground = '#FFF2D6', card_accent = '#E4AE58',
        card_design = coalesce(card_design, '{}'::jsonb) || '{"stampStyle":"brand"}'::jsonb
    WHERE cafe_id = target;
END
$appearance$;

COMMIT;
