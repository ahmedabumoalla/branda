-- Khayal Aldeem customers: an employee adds or edits a customer with the «إدارة العملاء» create or update tick, through
-- the original finance party save. Without this the generic path asked for sales.create (the right to issue invoices) and a
-- manager or accountant job, which a customer-care employee must not need. Only customer records; suppliers keep their path.
-- The role check is lifted only inside this function's own checked call (transaction setting aldeem.customer_grant).
BEGIN;
DO $job$
DECLARE d text := pg_get_functiondef('employee_access_private.legacy_brand_finance_private_assert_job_access(uuid,text,text)'::regprocedure);
  a text := $x$ r:=brand_finance_private.role_for(p_cafe);$x$;
BEGIN
  IF (length(d) - length(replace(d, a, ''))) / length(a) <> 1 THEN RAISE EXCEPTION 'assert_job_access changed, review the anchor'; END IF;
  EXECUTE replace(d, a, $x$ r:=brand_finance_private.role_for(p_cafe);
 IF p_endpoint='brand_finance_execute' AND p_operation='party' AND coalesce(current_setting('aldeem.customer_grant',true),'')=p_cafe::text THEN RETURN; END IF;$x$);
END $job$;

DO $cashier$
DECLARE d text := pg_get_functiondef('brand_finance_private.execute_before_treasury(uuid,text,jsonb,uuid)'::regprocedure);
  a text := $x$IF (r='cashier' AND p_operation NOT IN('sale','refund','shift_open','shift_close','shift_handover','shift_accept') AND NOT employee_access_private.scoped_grant(p_cafe_id))$x$;
BEGIN
  IF (length(d) - length(replace(d, a, ''))) / length(a) <> 1 THEN RAISE EXCEPTION 'execute_before_treasury changed, review the anchor'; END IF;
  EXECUTE replace(d, a, $x$IF (r='cashier' AND p_operation NOT IN('sale','refund','shift_open','shift_close','shift_handover','shift_accept') AND NOT employee_access_private.scoped_grant(p_cafe_id) AND NOT (p_operation='party' AND coalesce(current_setting('aldeem.customer_grant',true),'')=p_cafe_id::text))$x$);
END $cashier$;

CREATE FUNCTION public.aldeem_customer_save(p_payload jsonb, p_request uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $$
DECLARE c uuid := aldeem_people_private.cafe(); editing boolean := nullif(p_payload->>'id', '') IS NOT NULL; result jsonb;
BEGIN
  IF auth.uid() IS NULL OR c IS NULL OR p_request IS NULL OR jsonb_typeof(p_payload) IS DISTINCT FROM 'object' OR octet_length(p_payload::text) > 20000 THEN RAISE EXCEPTION 'طلب غير صالح'; END IF;
  IF coalesce(nullif(p_payload->>'kind', ''), 'customer') <> 'customer' THEN RAISE EXCEPTION 'هذا الحفظ للعملاء فقط'; END IF;
  IF NOT aldeem_pack_private.ticked(c, 'customer-management', CASE WHEN editing THEN 'update' ELSE 'create' END)
    THEN RAISE EXCEPTION 'لا تملك صلاحية % العملاء', CASE WHEN editing THEN 'تعديل' ELSE 'إضافة' END USING ERRCODE = '42501'; END IF;
  PERFORM set_config('aldeem.customer_grant', c::text, true);
  result := employee_access_private.original_brand_finance_execute(c, 'party', p_payload || jsonb_build_object('kind', 'customer'), p_request);
  PERFORM set_config('aldeem.customer_grant', '', true);
  RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.aldeem_customer_save(jsonb, uuid) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.aldeem_customer_save(jsonb, uuid) TO authenticated;
COMMIT;
