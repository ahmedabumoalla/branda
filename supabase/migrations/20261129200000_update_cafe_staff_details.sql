-- The owner edits an employee's own details: name, mobile and employee number (user's word of
-- 2026-11-29). Same authorization as update_cafe_staff_permissions. The mobile is the employee's
-- sign-in identity for WhatsApp codes, so a new number ends that employee's open sessions.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

CREATE FUNCTION public.update_cafe_staff_details(p_cafe_id uuid, p_cashier_id uuid, p_full_name text, p_phone text, p_employee_number text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_staff public.cafe_cashiers%ROWTYPE;
  v_name text := btrim(coalesce(p_full_name, ''));
  v_phone text := nullif(btrim(coalesce(p_phone, '')), '');
  v_number text := nullif(btrim(coalesce(p_employee_number, '')), '');
  v_phone_changed boolean;
BEGIN
  SELECT * INTO v_staff FROM public.cafe_cashiers WHERE id = p_cashier_id AND cafe_id = p_cafe_id FOR UPDATE;
  IF v_staff.id IS NULL OR v_staff.owner_user_id IS NOT NULL
    OR NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = auth.uid() AND status = 'active')
    OR NOT COALESCE(public.has_cafe_permission(p_cafe_id, 'cashier') OR public.has_cafe_permission(p_cafe_id, 'loyalty') OR public.has_cafe_permission(p_cafe_id, 'pager') OR public.is_platform_admin(), false)
    OR NOT EXISTS (SELECT 1 FROM public.cafes WHERE id = p_cafe_id AND deleted_at IS NULL AND status IN ('active', 'published')) THEN
    RAISE EXCEPTION 'Forbidden' USING ERRCODE = '42501';
  END IF;
  IF char_length(v_name) NOT BETWEEN 2 AND 80 OR v_name ~ '[[:cntrl:]]'
    OR char_length(coalesce(v_number, '')) > 40 OR coalesce(v_number, '') ~ '[[:cntrl:]]'
    -- An employee who signs in with WhatsApp codes cannot be left without a number.
    OR (v_phone IS NULL AND v_staff.auth_method = 'whatsapp_otp')
    OR (v_phone IS NOT NULL AND v_phone IS DISTINCT FROM '+' || brand_phone_private.staff_normalize(p_cafe_id, v_phone)) THEN
    RAISE EXCEPTION 'Invalid staff details' USING ERRCODE = '22023';
  END IF;
  v_phone_changed := v_phone IS DISTINCT FROM v_staff.phone;
  IF v_phone_changed AND v_staff.auth_method = 'whatsapp_otp'
    AND EXISTS (SELECT 1 FROM public.cafe_cashiers WHERE auth_method = 'whatsapp_otp' AND phone = v_phone AND id <> p_cashier_id) THEN
    RAISE EXCEPTION 'STAFF_PHONE_TAKEN' USING ERRCODE = '23505';
  END IF;

  UPDATE public.cafe_cashiers SET full_name = v_name, phone = v_phone, employee_number = v_number, updated_at = now()
  WHERE id = p_cashier_id AND cafe_id = p_cafe_id;
  IF v_phone_changed THEN
    UPDATE public.cafe_cashier_sessions SET revoked_at = now() WHERE cashier_id = p_cashier_id AND cafe_id = p_cafe_id AND revoked_at IS NULL;
  END IF;
  -- Numbers stay out of the audit trail: it records that the mobile changed, not what it was.
  INSERT INTO public.audit_logs (actor_id, cafe_id, action, entity_table, entity_id, old_data, new_data)
  VALUES (auth.uid(), p_cafe_id, 'cafe_staff_details_updated', 'cafe_cashiers', p_cashier_id,
    jsonb_build_object('fullName', v_staff.full_name, 'employeeNumber', v_staff.employee_number),
    jsonb_build_object('fullName', v_name, 'employeeNumber', v_number, 'phoneChanged', v_phone_changed));
  RETURN jsonb_build_object('fullName', v_name, 'phone', v_phone, 'employeeNumber', coalesce(v_number, ''), 'phoneChanged', v_phone_changed);
END $$;
REVOKE ALL ON FUNCTION public.update_cafe_staff_details(uuid, uuid, text, text, text) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.update_cafe_staff_details(uuid, uuid, text, text, text) TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
