BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '30s';

-- A stale supplier revision is refused with a plain data error: the API layer retries serialization failures (40001),
-- which kept a stale archive or delete request spinning until the gateway timed out
CREATE OR REPLACE FUNCTION public.aldeem_supplier_manage(p_action text, p_id uuid, p_revision integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE c uuid := aldeem_pricing_private.cafe(); v public.bf_parties; rev integer; why text;
BEGIN
  IF auth.uid() IS NULL OR c IS NULL OR p_id IS NULL OR p_action IS NULL OR p_action NOT IN ('archive', 'restore', 'delete') THEN RAISE EXCEPTION 'طلب غير صالح'; END IF;
  IF NOT employee_access_private.allows(c, CASE WHEN p_action = 'delete' THEN 'suppliers.delete' ELSE 'suppliers.update' END, false) THEN
    RAISE EXCEPTION '%', CASE WHEN p_action = 'delete' THEN 'لا تملك صلاحية حذف الموردين' ELSE 'لا تملك صلاحية أرشفة الموردين' END USING ERRCODE = '42501';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(c::text, 60412));
  SELECT * INTO v FROM public.bf_parties WHERE cafe_id = c AND id = p_id AND kind = 'supplier' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'المورد غير موجود'; END IF;
  SELECT revision INTO rev FROM public.erp_purchase_suppliers WHERE cafe_id = c AND id = p_id FOR UPDATE;
  IF coalesce(rev, 0) IS DISTINCT FROM p_revision THEN RAISE EXCEPTION 'تغير ملف المورد أعد فتحه' USING ERRCODE = '22023'; END IF;
  IF p_action = 'delete' THEN
    why := aldeem_purchase_private.supplier_blocker(c, p_id);
    IF why IS NOT NULL THEN RAISE EXCEPTION '%', why; END IF;
    DELETE FROM aldeem_purchase_private.supplier_items WHERE cafe_id = c AND supplier_id = p_id;
    UPDATE aldeem_pack_private.products SET supplier_id = NULL WHERE cafe_id = c AND supplier_id = p_id;
    DELETE FROM aldeem_purchase_private.supplier_portal_logins WHERE cafe_id = c AND supplier_id = p_id;
    DELETE FROM public.erp_purchase_suppliers WHERE cafe_id = c AND id = p_id;
    DELETE FROM public.bf_parties WHERE cafe_id = c AND id = p_id;
  ELSE
    IF EXISTS (SELECT 1 FROM public.erp_families f WHERE f.cafe_id = c AND f.supplier_id = p_id) THEN RAISE EXCEPTION 'هذا المورد ملف أسرة منتجة ويدار من صفحة حسابات الأسر'; END IF;
    UPDATE public.bf_parties SET active = p_action = 'restore',
      details = CASE WHEN p_action = 'archive' THEN details || jsonb_build_object('archived', true, 'archivedAt', now(), 'archivedBy', auth.uid()) ELSE details - 'archived' - 'archivedAt' - 'archivedBy' END
    WHERE cafe_id = c AND id = p_id;
    UPDATE public.erp_purchase_suppliers SET payload = payload || jsonb_build_object('active', p_action = 'restore'), revision = revision + 1 WHERE cafe_id = c AND id = p_id;
    -- An archived supplier loses its portal sign-in; restoring does not reopen it on its own
    IF p_action = 'archive' THEN
      UPDATE aldeem_purchase_private.supplier_portal_logins SET active = false, updated_at = now(), updated_by = auth.uid() WHERE cafe_id = c AND supplier_id = p_id AND active;
    END IF;
  END IF;
  INSERT INTO public.audit_logs (actor_id, cafe_id, action, entity_table, entity_id, new_data)
    VALUES (auth.uid(), c, 'aldeem_supplier_' || p_action, 'bf_parties', p_id, jsonb_build_object('name', v.name, 'taxNumber', v.tax_number));
  RETURN jsonb_build_object('id', p_id, 'action', p_action);
END $$;
COMMIT;
