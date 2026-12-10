-- «إدارة العملاء» saved a customer without its details: aldeem_customer_save (20261203280000) passes the payload to the
-- party save, which keeps name, phone, email and tax number only, so the credit policy, addresses and contacts were lost
-- on every add or edit and the invoice page kept saying credit is not allowed. The details are now checked with the
-- same field list as aldeem_save_customer and written after the party save. Attachments and archive marks are kept.
-- Same body as the live function otherwise (it includes the archive handling of 20261210130000).
BEGIN;
SET LOCAL lock_timeout='2s'; SET LOCAL statement_timeout='30s';
CREATE OR REPLACE FUNCTION public.aldeem_customer_save(p_payload jsonb, p_request uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE c uuid := aldeem_people_private.cafe(); editing boolean := nullif(p_payload->>'id', '') IS NOT NULL; result jsonb; kept jsonb; detail jsonb := coalesce(p_payload->'details', '{}'::jsonb); field record;
BEGIN
  IF auth.uid() IS NULL OR c IS NULL OR p_request IS NULL OR jsonb_typeof(p_payload) IS DISTINCT FROM 'object' OR octet_length(p_payload::text) > 20000 THEN RAISE EXCEPTION 'طلب غير صالح'; END IF;
  IF coalesce(nullif(p_payload->>'kind', ''), 'customer') <> 'customer' THEN RAISE EXCEPTION 'هذا الحفظ للعملاء فقط'; END IF;
  IF NOT aldeem_pack_private.ticked(c, 'customer-management', CASE WHEN editing THEN 'update' ELSE 'create' END)
    THEN RAISE EXCEPTION 'لا تملك صلاحية % العملاء', CASE WHEN editing THEN 'تعديل' ELSE 'إضافة' END USING ERRCODE = '42501'; END IF;
  -- The form's customer details (addresses, credit policy, contacts) are checked here and written after the party save, as aldeem_save_customer did
  IF jsonb_typeof(detail) <> 'object' OR octet_length(detail::text) > 16000 THEN RAISE EXCEPTION 'راجع بيانات العميل'; END IF;
  -- Archive marks and attachments come back from the form as kept data: the database keeps its own copies of them
  detail := detail - 'archived' - 'archivedAt' - 'archivedBy' - 'attachments';
  FOR field IN SELECT key,value FROM jsonb_each(detail) LOOP
  IF field.key NOT IN('legalName','taxRegistration','country','region','city','district','street','buildingNumber','additionalNumber','postalCode','unitNumber','shortAddress','addressNotes','governmentIdType','governmentId','commercialRegistration','unifiedNumber','contactName','notes','customerType','firstName','lastName','telephone','governmentEntity','shippingEnabled','shippingName','shippingBuildingNumber','shippingStreet','shippingAdditionalNumber','shippingDistrict','shippingCity','shippingPostalCode','shippingShortAddress','shippingCountry','shippingUnitNumber','shippingAddress','shippingLandmark','address','landmark','invoiceMethod','currency','classification','language','contacts','creditEnabled','creditLimit','creditDays','customerCode','customerBarcode')
   OR jsonb_typeof(field.value)<>'string' OR length(field.value#>>'{}')>(CASE WHEN field.key='contacts' THEN 8000 WHEN field.key IN('notes','addressNotes','address','shippingAddress') THEN 2000 ELSE 250 END)
  THEN RAISE EXCEPTION 'راجع حقول بيانات العميل';END IF;
  END LOOP;
  PERFORM set_config('aldeem.customer_grant', c::text, true);
  -- An archived customer stays archived when his data is corrected: the form sends no archive state and the save replaces details
  IF editing THEN
    SELECT jsonb_build_object('archived', details->'archived', 'archivedAt', details->'archivedAt', 'archivedBy', details->'archivedBy') INTO kept
    FROM public.bf_parties WHERE cafe_id = c AND id = nullif(p_payload->>'id', '')::uuid AND kind = 'customer' AND coalesce(details->>'archived', '') = 'true';
  END IF;
  result := employee_access_private.original_brand_finance_execute(c, 'party', p_payload || jsonb_build_object('kind', 'customer'), p_request);
  -- Write the details the party save leaves out, keeping the attachments and archive marks that the form does not send
  IF NOT coalesce((result->>'duplicate')::boolean, false) THEN
    UPDATE public.bf_parties SET details = detail || (SELECT coalesce(jsonb_object_agg(e.key, e.value), '{}'::jsonb) FROM jsonb_each(coalesce(details, '{}'::jsonb)) e WHERE e.key IN ('attachments', 'archived', 'archivedAt', 'archivedBy'))
    WHERE cafe_id = c AND id = (result->>'id')::uuid AND kind = 'customer';
    IF NOT FOUND THEN RAISE EXCEPTION 'تعذر حفظ العميل'; END IF;
  END IF;
  IF kept IS NOT NULL AND NOT coalesce((result->>'duplicate')::boolean, false) THEN
    UPDATE public.bf_parties SET active = false, details = coalesce(details, '{}'::jsonb) || jsonb_strip_nulls(kept) WHERE cafe_id = c AND id = nullif(p_payload->>'id', '')::uuid AND kind = 'customer';
  END IF;
  PERFORM set_config('aldeem.customer_grant', '', true);
  RETURN result;
END $function$;
REVOKE ALL ON FUNCTION public.aldeem_customer_save(jsonb, uuid) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.aldeem_customer_save(jsonb, uuid) TO authenticated;
COMMIT;
