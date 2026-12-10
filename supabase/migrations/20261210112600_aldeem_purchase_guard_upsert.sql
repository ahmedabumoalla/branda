BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '30s';

-- Editing a saved purchase draft was refused to an employee who holds «تعديل» but not «إضافة» on the page: the purchase
-- save is an upsert, and the guard read its insert pass as a new document. An insert whose row already exists is now left
-- to the update pass, which checks «تعديل», the warehouse and the prices against the stored document

CREATE OR REPLACE FUNCTION aldeem_purchase_private.guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  sec text := aldeem_purchase_private.section(NEW.kind);
  src jsonb; l jsonb; w uuid; it record; v_price numeric; v_unit text; src_kind text; need text; need_sec text;
BEGIN
  -- System and service writes, other brands and the owner pass
  IF auth.uid() IS NULL OR NOT EXISTS (SELECT FROM public.cafes WHERE id = NEW.cafe_id AND slug = 'khayal-aldeem') THEN RETURN NEW; END IF;
  IF brand_finance_private.role_for(NEW.cafe_id) = 'owner' THEN RETURN NEW; END IF;
  -- Saving a draft is an INSERT … ON CONFLICT DO UPDATE: when the row already exists the update that follows fires this
  -- guard again with OLD and checks «تعديل», so the insert pass must not demand «إضافة» (migration 20261210112600)
  IF TG_OP = 'INSERT' AND EXISTS (SELECT FROM public.erp_purchase_documents d WHERE d.id = NEW.id) THEN RETURN NEW; END IF;
  SELECT d.payload, d.kind INTO src, src_kind FROM public.erp_purchase_documents d WHERE d.cafe_id = NEW.cafe_id AND d.id = NEW.source_id;

  -- Each purchase page's own buttons (migration 20261210112200): a new document needs «إضافة» on its page, a conversion
  -- needs «اعتماد» on the source's page, editing a draft and sending it for approval need «تعديل», and approving,
  -- rejecting, issuing, converting or cancelling need «اعتماد». The action keys alone are shared by the three pages
  IF TG_OP = 'INSERT' THEN
    need := CASE WHEN NEW.source_id IS NOT NULL THEN 'approve' ELSE 'create' END;
    need_sec := CASE WHEN NEW.source_id IS NOT NULL THEN aldeem_purchase_private.section(src_kind) ELSE sec END;
  ELSIF OLD.status IS DISTINCT FROM NEW.status THEN
    -- Deleting or cancelling a converted document reopens its source on its own
    IF OLD.status = 'converted' AND NEW.status = 'approved' THEN need := NULL;
    ELSE need := CASE WHEN NEW.status IN ('pending', 'draft') THEN 'update' ELSE 'approve' END; END IF;
  ELSIF OLD.status IN ('draft', 'rejected') AND (NEW.payload IS DISTINCT FROM OLD.payload OR NEW.supplier_id IS DISTINCT FROM OLD.supplier_id) THEN
    need := 'update';
  END IF;
  IF need IS NOT NULL AND NOT aldeem_pack_private.ticked(NEW.cafe_id, coalesce(need_sec, sec), need) THEN
    RAISE EXCEPTION 'لا تملك صلاحية «%» في صفحة %', CASE need WHEN 'create' THEN 'إضافة' WHEN 'update' THEN 'تعديل' ELSE 'اعتماد' END,
      CASE coalesce(need_sec, sec) WHEN 'purchase-invoices' THEN 'فواتير المشتريات' WHEN 'purchase-requests' THEN 'طلبات الشراء' ELSE 'أوامر الشراء' END USING ERRCODE = '42501';
  END IF;

  -- Receiving warehouse: the employee's branch unless «تحديد المستودع» is ticked; a conversion keeps its source's warehouse
  w := nullif(NEW.payload->>'warehouseId', '')::uuid;
  IF w IS NOT NULL AND (TG_OP = 'INSERT' OR w IS DISTINCT FROM nullif(OLD.payload->>'warehouseId', '')::uuid)
     AND w IS DISTINCT FROM nullif(src->>'warehouseId', '')::uuid
     AND NOT aldeem_pack_private.ticked(NEW.cafe_id, sec, 'warehouse')
     AND NOT w = ANY (aldeem_purchase_private.branch_warehouses(NEW.cafe_id)) THEN
    RAISE EXCEPTION 'اختيار مستودع خارج فرعك ليس ضمن صلاحياتك اطلب صلاحية «تحديد المستودع»' USING ERRCODE = '42501';
  END IF;

  -- Prices: the item's saved buy price in its buy unit unless «تعديل الأسعار» is ticked; requests carry no price
  IF NEW.kind <> 'request' AND (TG_OP = 'INSERT' OR NEW.payload->'lines' IS DISTINCT FROM OLD.payload->'lines')
     AND NOT aldeem_pack_private.ticked(NEW.cafe_id, sec, 'price') THEN
    FOR l IN SELECT x FROM jsonb_array_elements(coalesce(NEW.payload->'lines', '[]')) x LOOP
      -- An unchanged line of this document or of the converted source passes
      CONTINUE WHEN TG_OP = 'UPDATE' AND EXISTS (SELECT FROM jsonb_array_elements(coalesce(OLD.payload->'lines', '[]')) o
        WHERE o->>'itemId' = l->>'itemId' AND o->>'unit' = l->>'unit' AND (o->>'price')::numeric = (l->>'price')::numeric);
      CONTINUE WHEN EXISTS (SELECT FROM jsonb_array_elements(coalesce(src->'lines', '[]')) o
        WHERE o->>'itemId' = l->>'itemId' AND o->>'unit' = l->>'unit' AND (o->>'price')::numeric = (l->>'price')::numeric);
      SELECT coalesce((m.payload->>'buyPrice')::numeric, 0) AS buy, coalesce(nullif(m.payload->>'buyUnitName', ''), i.unit) AS unit INTO it
        FROM public.bf_items i LEFT JOIN public.erp_inventory_items m ON m.cafe_id = i.cafe_id AND m.item_id = i.id
        WHERE i.cafe_id = NEW.cafe_id AND i.id = nullif(l->>'itemId', '')::uuid;
      v_price := (l->>'price')::numeric; v_unit := l->>'unit';
      IF it.buy IS NULL OR it.buy <= 0 THEN
        RAISE EXCEPTION 'الصنف بلا سعر شراء محفوظ وتحديد السعر يحتاج صلاحية «تعديل الأسعار»' USING ERRCODE = '42501';
      END IF;
      IF v_unit IS DISTINCT FROM it.unit OR abs(v_price - it.buy) > 0.0001 THEN
        RAISE EXCEPTION 'سعر الشراء يكون سعر الصنف المحفوظ بوحدة الشراء وتعديله يحتاج صلاحية «تعديل الأسعار»' USING ERRCODE = '42501';
      END IF;
    END LOOP;
  END IF;
  RETURN NEW;
END $function$;

COMMIT;
