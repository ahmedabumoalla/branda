BEGIN;
SET LOCAL lock_timeout='5s';
-- Share the directory's active-account, entitlement and tenant checks. Card ownership,
-- request identity and per-card provider targeting remain in the existing function.
DO $migration$
DECLARE
  definition text := pg_get_functiondef('public.enqueue_private_wallet_notice(uuid,uuid,uuid,uuid,text,text)'::regprocedure);
  old_guard text := $original$  IF auth.uid() IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.cafes b JOIN public.profiles u ON u.id=b.owner_user_id AND u.status='active'
    WHERE b.id=p_cafe AND b.owner_user_id=auth.uid() AND b.deleted_at IS NULL AND b.status IN ('active','published')
  ) OR platform_access_private.service_enabled(p_cafe,'loyalty') IS NOT TRUE THEN
$original$;
  new_guard text := $replacement$  IF brand_finance_private.loyalty_directory_authorized(p_cafe) IS NOT TRUE OR NOT (
    public.is_platform_admin() IS TRUE OR public.is_cafe_owner(p_cafe) IS TRUE OR EXISTS (
      SELECT 1 FROM public.cafe_members m WHERE m.cafe_id=p_cafe AND m.user_id=auth.uid() AND m.role='manager'
    )
  ) THEN
$replacement$;
BEGIN
  definition := replace(definition,chr(13),'');
  old_guard := replace(old_guard,chr(13),'');
  new_guard := replace(new_guard,chr(13),'');
  IF array_length(string_to_array(definition,old_guard),1) IS DISTINCT FROM 2 THEN
    RAISE EXCEPTION 'Unexpected private notice authorization definition';
  END IF;
  EXECUTE replace(definition,old_guard,new_guard);
END $migration$;
COMMIT;
