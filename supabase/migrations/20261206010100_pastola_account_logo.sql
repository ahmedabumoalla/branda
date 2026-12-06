BEGIN;
SET LOCAL lock_timeout = '5s';

-- Upload the reviewed WebP first with scripts/prepare-pastola-logo.cjs --upload.
DO $logo$
DECLARE
  target constant uuid := '805e0c9c-00b8-4572-b299-a0d0df9a87c1';
  asset constant text := '805e0c9c-00b8-4572-b299-a0d0df9a87c1/logo/pastola-9e03c06924e6a17b.webp';
  settings public.cafe_settings%ROWTYPE;
  appearance public.cafe_custom_identity%ROWTYPE;
  original_palette jsonb;
BEGIN
  PERFORM 1 FROM public.cafes
  WHERE id = target AND slug = 'brand-6621f752c38c' AND status::text = 'active' AND deleted_at IS NULL
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Pastola account unavailable'; END IF;

  SELECT * INTO STRICT settings FROM public.cafe_settings WHERE cafe_id = target FOR UPDATE;
  SELECT * INTO appearance FROM public.cafe_custom_identity WHERE cafe_id = target FOR UPDATE;
  original_palette := coalesce(appearance.palette, '{}'::jsonb);
  IF settings.logo_url IS NOT NULL OR appearance.logo_url IS NOT NULL OR
     coalesce(settings.logo_storage_path, asset) <> asset OR coalesce(appearance.logo_storage_path, asset) <> asset THEN
    RAISE EXCEPTION 'Pastola logo changed since preparation';
  END IF;
  IF settings.logo_storage_path = asset AND appearance.logo_storage_path = asset THEN RETURN; END IF;

  -- The normal account logo operation checks storage ownership/existence and updates both logo fields.
  -- Preserve the cafe's own palette, including a deliberately empty palette that inherits platform defaults.
  PERFORM public.agent_apply_brand_logo(target, asset, '{"primary":"#31261C","secondary":"#D1CC9C","text":"#31261C"}'::jsonb);
  UPDATE public.cafe_custom_identity SET palette = original_palette
  WHERE cafe_id = target AND palette IS DISTINCT FROM original_palette;
END
$logo$;

COMMIT;
