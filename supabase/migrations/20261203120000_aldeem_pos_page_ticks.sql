-- Khayal Aldeem cashier: an Aldeem employee runs a point of sale only while a POS page is ticked for them in «الصلاحيات».
-- Every Aldeem POS function (read, customers, customer account, execute) passes through aldeem_pos_private.role_for, so the
-- tick is enforced in one place. Staff without an Aldeem employee file keep their current behaviour; the owner is unaffected.
BEGIN;
CREATE OR REPLACE FUNCTION aldeem_pos_private.role_for(c uuid) RETURNS text LANGUAGE plpgsql STABLE SET search_path TO ''
AS $function$
DECLARE r text;
BEGIN
  r := brand_finance_private.role_for(c);
  IF auth.uid() IS NULL OR r IS NULL OR r NOT IN ('owner', 'manager', 'cashier') OR NOT EXISTS (SELECT 1 FROM public.cafes WHERE id = c AND slug = 'khayal-aldeem')
    THEN RAISE EXCEPTION 'نقطة البيع غير متاحة لهذا الحساب' USING ERRCODE = '42501'; END IF;
  IF r <> 'owner' AND EXISTS (SELECT 1 FROM public.erp_hr_employees e WHERE e.cafe_id = c AND e.user_id = auth.uid())
    AND NOT EXISTS (SELECT 1 FROM public.erp_hr_employees e CROSS JOIN LATERAL aldeem_people_private.employee_actions(e.id) t
      WHERE e.cafe_id = c AND e.user_id = auth.uid() AND e.active AND t.action = 'view'
        AND t.section IN ('branch-pos-management', 'pos-active-shifts', 'pos-price-management'))
    THEN RAISE EXCEPTION 'نقطة البيع ليست ضمن الصفحات المحددة لك' USING ERRCODE = '42501'; END IF;
  RETURN r;
END $function$;
REVOKE ALL ON FUNCTION aldeem_pos_private.role_for(uuid) FROM PUBLIC, anon, authenticated, service_role;
COMMIT;
