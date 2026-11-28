BEGIN;
CREATE FUNCTION public.admin_pending_signup_cafes(p_cafe_id uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF public.is_platform_admin() IS NOT TRUE THEN RAISE insufficient_privilege; END IF;
  RETURN (
    SELECT coalesce(jsonb_agg(c.id ORDER BY c.id),'[]'::jsonb)
    FROM owner_onboarding_private.approvals a
    JOIN public.cafes c ON c.owner_user_id=a.owner_id
    WHERE a.activated_at IS NULL AND c.deleted_at IS NULL
      AND (p_cafe_id IS NULL OR c.id=p_cafe_id)
      AND NOT EXISTS (SELECT FROM public.brand_account_cancellations x WHERE x.cafe_id=c.id)
  );
END $$;
REVOKE ALL ON FUNCTION public.admin_pending_signup_cafes(uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_pending_signup_cafes(uuid) TO authenticated;
COMMIT;
