BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '30s';

-- «سداد للمورد» booked every payment as an advance on account 1315 even when the supplier had unpaid invoices
-- This read lists the supplier's open purchase invoices oldest first so the payment window can settle a chosen invoice (Dr 2000)
-- It is open only to someone who may both read suppliers and pay them, the same pair the payment itself requires
CREATE OR REPLACE FUNCTION public.aldeem_supplier_open_invoices(p_supplier uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE c uuid := aldeem_pricing_private.cafe();
BEGIN
  IF auth.uid() IS NULL OR NOT employee_access_private.allows(c, 'suppliers.read', false) OR NOT aldeem_pack_private.ticked(c, 'suppliers-directory', 'view')
     OR NOT employee_access_private.allows(c, 'suppliers.pay', false) OR NOT aldeem_pack_private.ticked(c, 'suppliers-directory', 'pay') THEN
    RAISE EXCEPTION 'لا تملك صلاحية سداد الموردين' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.bf_parties WHERE cafe_id = c AND id = p_supplier AND kind = 'supplier') THEN RAISE EXCEPTION 'المورد غير موجود'; END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', o.id, 'number', o.number, 'displayNumber', aldeem_sales_private.document_number(c, o.id),
      'at', o.created_at, 'total', o.total, 'outstanding', o.outstanding) ORDER BY o.created_at, o.number)
    FROM (SELECT d.id, d.number, d.created_at, d.total, (brand_finance_private.document_state(c, d.id)->>'outstanding')::numeric outstanding
      FROM public.bf_documents d WHERE d.cafe_id = c AND d.party_id = p_supplier AND d.kind = 'purchase') o
    WHERE o.outstanding > 0 AND o.id IN (SELECT x.id FROM public.bf_documents x WHERE x.cafe_id = c AND x.party_id = p_supplier AND x.kind = 'purchase'
      AND (brand_finance_private.document_state(c, x.id)->>'outstanding')::numeric > 0 ORDER BY x.created_at, x.number LIMIT 200)), '[]'::jsonb);
END $function$;

REVOKE ALL ON FUNCTION public.aldeem_supplier_open_invoices(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.aldeem_supplier_open_invoices(uuid) TO authenticated;

COMMIT;
