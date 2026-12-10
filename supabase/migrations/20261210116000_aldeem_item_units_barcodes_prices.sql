BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '30s';

-- Aldeem items: a barcode per unit and, where the unit template allows it (payload.unitPrices), a price per unit;
-- deleting an item that was never used and archiving or restoring one that was. Builds on 20261210110000_aldeem_item_units

-- A unit's own price: only on a template that allows unit prices, never for the item's sale unit (that is the item's sale price)
CREATE OR REPLACE FUNCTION aldeem_pack_private.unit_own_price(c uuid, i uuid, u text) RETURNS numeric
LANGUAGE sql STABLE SET search_path TO '' AS $$
  SELECT iu.price FROM aldeem_pack_private.item_units iu
  JOIN public.bf_items it ON (it.cafe_id, it.id) = (iu.cafe_id, iu.item_id)
  JOIN public.erp_inventory_items m ON (m.cafe_id, m.item_id) = (iu.cafe_id, iu.item_id)
  JOIN public.erp_inventory_catalogs t ON (t.cafe_id, t.id) = (m.cafe_id, m.unit_template_id) AND coalesce(t.payload->>'unitPrices', '') = 'true'
  WHERE iu.cafe_id = c AND iu.item_id = i AND iu.unit_name = u AND iu.price IS NOT NULL
    AND u IS DISTINCT FROM coalesce(nullif(m.payload->>'saleUnitName', ''), it.unit);
$$;

-- The sale price of one unit of the item: its own price when the template allows one, otherwise the sale price scaled by the factor
CREATE OR REPLACE FUNCTION aldeem_pack_private.unit_price(c uuid, i uuid, u text) RETURNS numeric
LANGUAGE sql STABLE SET search_path TO '' AS $$
  SELECT coalesce(aldeem_pack_private.unit_own_price(c, i, u),
    round(coalesce((m.payload->>'salePrice')::numeric, 0) * aldeem_pack_private.unit_factor(c, i, u)
      / nullif(aldeem_pack_private.unit_factor(c, i, coalesce(nullif(m.payload->>'saleUnitName', ''), it.unit)), 0), 2))
  FROM public.bf_items it LEFT JOIN public.erp_inventory_items m ON (m.cafe_id, m.item_id) = (it.cafe_id, it.id)
  WHERE it.cafe_id = c AND it.id = i;
$$;

-- One barcode per account across item barcodes and unit barcodes, refused with a clear message before the unique index answers
CREATE OR REPLACE FUNCTION aldeem_pack_private.item_barcode_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path TO '' AS $$
BEGIN
  IF NEW.barcode IS NOT NULL AND (TG_OP = 'INSERT' OR NEW.barcode IS DISTINCT FROM OLD.barcode) THEN
    IF EXISTS (SELECT FROM aldeem_pack_private.item_units WHERE cafe_id = NEW.cafe_id AND barcode = NEW.barcode) THEN
      RAISE EXCEPTION 'الباركود % مستخدم لوحدة من وحدات صنف في الحساب اختر باركودًا آخر', NEW.barcode USING ERRCODE = '23505';
    END IF;
    IF EXISTS (SELECT FROM public.bf_items WHERE cafe_id = NEW.cafe_id AND barcode = NEW.barcode AND id <> NEW.id) THEN
      RAISE EXCEPTION 'الباركود % مستخدم لصنف آخر في الحساب اختر باركودًا آخر', NEW.barcode USING ERRCODE = '23505';
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER aldeem_item_barcode_guard BEFORE INSERT OR UPDATE OF barcode ON public.bf_items
  FOR EACH ROW WHEN (NEW.barcode IS NOT NULL) EXECUTE FUNCTION aldeem_pack_private.item_barcode_guard();

-- The item's units with their barcode and price, for the item form and the item card
CREATE OR REPLACE FUNCTION public.aldeem_item_units_read(p_cafe uuid, p_item uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO '' AS $$
DECLARE c uuid := p_cafe; it public.bf_items; m public.erp_inventory_items; units jsonb; allow boolean; sale_unit text;
BEGIN
  IF auth.uid() IS NULL OR NOT EXISTS (SELECT FROM public.cafes WHERE id = c AND slug = 'khayal-aldeem' AND deleted_at IS NULL)
    THEN RAISE EXCEPTION 'هذه المساحة خاصة بحساب الديم' USING ERRCODE = '42501'; END IF;
  IF NOT (aldeem_pack_private.ticked(c, 'inventory-products', 'view') OR aldeem_pack_private.ticked(c, 'inventory-warehouses', 'view'))
    THEN RAISE EXCEPTION 'لا تملك صلاحية عرض المنتجات' USING ERRCODE = '42501'; END IF;
  SELECT * INTO it FROM public.bf_items WHERE cafe_id = c AND id = p_item;
  IF NOT FOUND THEN RAISE EXCEPTION 'الصنف غير موجود'; END IF;
  SELECT * INTO m FROM public.erp_inventory_items WHERE cafe_id = c AND item_id = p_item;
  SELECT t.payload->'units', coalesce(t.payload->>'unitPrices', '') = 'true' INTO units, allow
    FROM public.erp_inventory_catalogs t WHERE t.cafe_id = c AND t.id = m.unit_template_id;
  units := coalesce(units, jsonb_build_array(jsonb_build_object('name', it.unit, 'factor', 1)));
  sale_unit := coalesce(nullif(m.payload->>'saleUnitName', ''), it.unit);
  RETURN jsonb_build_object('itemId', it.id, 'baseUnit', it.unit, 'saleUnit', sale_unit, 'allowPrices', coalesce(allow, false),
    'units', (SELECT coalesce(jsonb_agg(jsonb_build_object('name', x->>'name', 'factor', (x->>'factor')::numeric, 'sale', x->>'name' = sale_unit,
        'barcode', iu.barcode, 'price', CASE WHEN coalesce(allow, false) AND x->>'name' <> sale_unit THEN iu.price END,
        'effectivePrice', aldeem_pack_private.unit_price(c, it.id, x->>'name')) ORDER BY (x->>'factor')::numeric), '[]'::jsonb)
      FROM jsonb_array_elements(units) x
      LEFT JOIN aldeem_pack_private.item_units iu ON iu.cafe_id = c AND iu.item_id = it.id AND iu.unit_name = x->>'name'));
END $$;

-- Saves the item's unit barcodes and prices as one set: units left out lose their barcode and price.
-- Update on «المنتجات» edits them; create alone sets them once, on an item that has none yet (the new item form)
CREATE OR REPLACE FUNCTION public.aldeem_item_units_save(p_cafe uuid, p_item uuid, p_units jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE c uuid := p_cafe; it public.bf_items; m public.erp_inventory_items; template jsonb; allow boolean; sale_unit text; x jsonb;
  v_name text; v_code text; v_price numeric; v_factor numeric; v_minimum numeric; v_sale_factor numeric; kept text[] := '{}'; v_rows jsonb := '[]';
BEGIN
  IF auth.uid() IS NULL OR NOT EXISTS (SELECT FROM public.cafes WHERE id = c AND slug = 'khayal-aldeem' AND deleted_at IS NULL)
    THEN RAISE EXCEPTION 'هذه المساحة خاصة بحساب الديم' USING ERRCODE = '42501'; END IF;
  IF NOT (aldeem_pack_private.ticked(c, 'inventory-products', 'update') OR aldeem_pack_private.ticked(c, 'inventory-products', 'create')
      AND NOT EXISTS (SELECT FROM aldeem_pack_private.item_units WHERE cafe_id = c AND item_id = p_item))
    THEN RAISE EXCEPTION 'لا تملك صلاحية تعديل وحدات الصنف' USING ERRCODE = '42501'; END IF;
  IF jsonb_typeof(p_units) IS DISTINCT FROM 'array' OR jsonb_array_length(p_units) > 30 THEN RAISE EXCEPTION 'راجع وحدات الصنف'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(c::text || ':item-units', 60430));
  SELECT * INTO it FROM public.bf_items WHERE cafe_id = c AND id = p_item FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'الصنف غير موجود'; END IF;
  SELECT * INTO m FROM public.erp_inventory_items WHERE cafe_id = c AND item_id = p_item;
  SELECT t.payload->'units', coalesce(t.payload->>'unitPrices', '') = 'true' INTO template, allow
    FROM public.erp_inventory_catalogs t WHERE t.cafe_id = c AND t.id = m.unit_template_id;
  template := coalesce(template, jsonb_build_array(jsonb_build_object('name', it.unit, 'factor', 1)));
  sale_unit := coalesce(nullif(m.payload->>'saleUnitName', ''), it.unit);
  v_sale_factor := coalesce((SELECT (u->>'factor')::numeric FROM jsonb_array_elements(template) u WHERE u->>'name' = sale_unit), 1);
  v_minimum := CASE WHEN coalesce(m.payload->>'minimumPrice', '') ~ '^[0-9]+(\.[0-9]+)?$' THEN (m.payload->>'minimumPrice')::numeric ELSE 0 END;
  FOR x IN SELECT * FROM jsonb_array_elements(p_units) LOOP
    v_name := btrim(coalesce(x->>'name', ''));
    v_code := nullif(btrim(coalesce(x->>'barcode', '')), '');
    v_price := CASE WHEN jsonb_typeof(x->'price') = 'number' THEN (x->>'price')::numeric WHEN coalesce(x->>'price', '') = '' THEN NULL ELSE -1 END;
    SELECT (u->>'factor')::numeric INTO v_factor FROM jsonb_array_elements(template) u WHERE u->>'name' = v_name;
    IF v_factor IS NULL THEN RAISE EXCEPTION 'الوحدة % ليست من وحدات قالب الصنف', v_name; END IF;
    IF v_name = ANY (kept) THEN RAISE EXCEPTION 'الوحدة % مكررة', v_name; END IF;
    IF v_code IS NOT NULL THEN
      IF v_code !~ '^[0-9A-Za-z-]{3,64}$' THEN RAISE EXCEPTION 'باركود الوحدة % من ٣ إلى ٦٤ حرفًا أو رقمًا', v_name; END IF;
      IF v_code = it.barcode THEN RAISE EXCEPTION 'باركود الوحدة % هو باركود الصنف نفسه اختر باركودًا آخر للوحدة', v_name; END IF;
      IF EXISTS (SELECT FROM public.bf_items WHERE cafe_id = c AND barcode = v_code AND id <> it.id)
        THEN RAISE EXCEPTION 'الباركود % مستخدم لصنف آخر في الحساب', v_code USING ERRCODE = '23505'; END IF;
      IF EXISTS (SELECT FROM aldeem_pack_private.item_units WHERE cafe_id = c AND barcode = v_code AND item_id <> it.id)
        THEN RAISE EXCEPTION 'الباركود % مستخدم لوحدة صنف آخر في الحساب', v_code USING ERRCODE = '23505'; END IF;
      IF (SELECT count(*) FROM jsonb_array_elements(p_units) y WHERE nullif(btrim(coalesce(y->>'barcode', '')), '') = v_code) > 1
        THEN RAISE EXCEPTION 'الباركود % مكرر لأكثر من وحدة', v_code USING ERRCODE = '23505'; END IF;
    END IF;
    IF v_price IS NOT NULL THEN
      IF NOT coalesce(allow, false) THEN RAISE EXCEPTION 'قالب وحدات الصنف لا يسمح بسعر لكل وحدة فعّله من قوالب الوحدات'; END IF;
      IF v_name = sale_unit THEN RAISE EXCEPTION 'سعر وحدة البيع % هو سعر التجزئة في بيانات الصنف', v_name; END IF;
      IF v_price < 0 OR v_price > 1000000 OR v_price <> round(v_price, 2) THEN RAISE EXCEPTION 'سعر الوحدة % من صفر إلى مليون بمنزلتين', v_name; END IF;
      IF v_price < round(v_minimum * v_factor / v_sale_factor, 2) THEN RAISE EXCEPTION 'سعر الوحدة % أقل من الحد الأدنى للصنف', v_name; END IF;
    END IF;
    kept := kept || v_name;
    IF v_code IS NOT NULL OR v_price IS NOT NULL THEN v_rows := v_rows || jsonb_build_object('name', v_name, 'barcode', v_code, 'price', v_price); END IF;
  END LOOP;
  -- Replaced as one set, so two units of the item can swap their barcodes in one save
  DELETE FROM aldeem_pack_private.item_units WHERE cafe_id = c AND item_id = it.id;
  INSERT INTO aldeem_pack_private.item_units (cafe_id, item_id, unit_name, barcode, price, updated_by)
    SELECT c, it.id, r->>'name', r->>'barcode', (r->>'price')::numeric, auth.uid() FROM jsonb_array_elements(v_rows) r;
  INSERT INTO public.erp_inventory_events (cafe_id, record_id, action, detail, actor)
    VALUES (c, it.id, 'item_units', jsonb_build_object('units', p_units), auth.uid());
  RETURN public.aldeem_item_units_read(c, it.id);
END $$;

-- Archive or restore an item: an archived item leaves the cashier, invoices and requests; its history and stock stay
CREATE OR REPLACE FUNCTION public.aldeem_item_archive(p_cafe uuid, p_item uuid, p_archive boolean) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE c uuid := p_cafe; m public.erp_inventory_items;
BEGIN
  IF auth.uid() IS NULL OR NOT EXISTS (SELECT FROM public.cafes WHERE id = c AND slug = 'khayal-aldeem' AND deleted_at IS NULL)
    THEN RAISE EXCEPTION 'هذه المساحة خاصة بحساب الديم' USING ERRCODE = '42501'; END IF;
  IF NOT aldeem_pack_private.ticked(c, 'inventory-products', 'update') THEN RAISE EXCEPTION 'لا تملك صلاحية أرشفة المنتجات' USING ERRCODE = '42501'; END IF;
  IF p_archive IS NULL THEN RAISE EXCEPTION 'طلب غير صالح'; END IF;
  SELECT * INTO m FROM public.erp_inventory_items WHERE cafe_id = c AND item_id = p_item FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'الصنف غير موجود'; END IF;
  UPDATE public.erp_inventory_items SET status = CASE WHEN p_archive THEN 'inactive' ELSE 'active' END, revision = revision + 1
    WHERE cafe_id = c AND item_id = p_item;
  UPDATE public.bf_items SET active = NOT p_archive WHERE cafe_id = c AND id = p_item;
  INSERT INTO public.erp_inventory_events (cafe_id, record_id, action, detail, actor)
    VALUES (c, p_item, CASE WHEN p_archive THEN 'item_archive' ELSE 'item_restore' END, '{}'::jsonb, auth.uid());
  RETURN jsonb_build_object('id', p_item, 'status', CASE WHEN p_archive THEN 'inactive' ELSE 'active' END);
END $$;

-- Delete an item only when nothing ever used it: no stock movement, document, request, transfer, family receipt or
-- manufacturing issue. Its own settings (warehouse links, point and branch prices, unit codes, supplier codes) go with it
CREATE OR REPLACE FUNCTION public.aldeem_item_delete(p_cafe uuid, p_item uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE c uuid := p_cafe; v_name text;
BEGIN
  IF auth.uid() IS NULL OR NOT EXISTS (SELECT FROM public.cafes WHERE id = c AND slug = 'khayal-aldeem' AND deleted_at IS NULL)
    THEN RAISE EXCEPTION 'هذه المساحة خاصة بحساب الديم' USING ERRCODE = '42501'; END IF;
  IF NOT aldeem_pack_private.ticked(c, 'inventory-products', 'delete') THEN RAISE EXCEPTION 'لا تملك صلاحية حذف المنتجات' USING ERRCODE = '42501'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(c::text, 60412));
  SELECT name INTO v_name FROM public.bf_items WHERE cafe_id = c AND id = p_item FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'الصنف غير موجود'; END IF;
  IF EXISTS (SELECT FROM public.bf_movements WHERE cafe_id = c AND item_id = p_item)
    OR EXISTS (SELECT FROM public.bf_document_lines WHERE cafe_id = c AND (item_id = p_item OR inventory_item_id = p_item))
    OR EXISTS (SELECT FROM public.erp_inventory_lines WHERE cafe_id = c AND item_id = p_item)
    OR EXISTS (SELECT FROM public.erp_sales_requisition_lines WHERE cafe_id = c AND item_id = p_item)
    OR EXISTS (SELECT FROM public.erp_mfg_material_issues WHERE cafe_id = c AND item_id = p_item)
    OR EXISTS (SELECT FROM public.erp_inventory_lots WHERE cafe_id = c AND item_id = p_item)
    OR EXISTS (SELECT FROM public.bf_line_components WHERE cafe_id = c AND item_id = p_item)
    OR EXISTS (SELECT FROM aldeem_pack_private.transfer_lines WHERE cafe_id = c AND item_id = p_item)
    OR EXISTS (SELECT FROM aldeem_workflow_private.workshop_lines WHERE cafe_id = c AND item_id = p_item)
    OR EXISTS (SELECT FROM aldeem_family_private.receipt_lines WHERE cafe_id = c AND item_id = p_item)
    OR EXISTS (SELECT FROM aldeem_family_private.return_lines WHERE cafe_id = c AND item_id = p_item)
    OR EXISTS (SELECT FROM public.bf_stock WHERE cafe_id = c AND item_id = p_item AND quantity <> 0)
    OR EXISTS (SELECT FROM public.erp_purchase_documents d, jsonb_array_elements(CASE WHEN jsonb_typeof(d.payload->'lines') = 'array' THEN d.payload->'lines' ELSE '[]'::jsonb END) l
      WHERE d.cafe_id = c AND l->>'itemId' = p_item::text)
    THEN RAISE EXCEPTION 'للصنف حركات أو مستندات محفوظة فلا يُحذف أرشفه ليتوقف عن البيع والطلب مع بقاء سجله' USING ERRCODE = '23503'; END IF;
  DELETE FROM aldeem_pack_private.item_units WHERE cafe_id = c AND item_id = p_item;
  DELETE FROM aldeem_pack_private.products WHERE cafe_id = c AND item_id = p_item;
  DELETE FROM aldeem_pos_private.item_prices WHERE cafe_id = c AND item_id = p_item;
  DELETE FROM aldeem_pos_private.branch_item_prices WHERE cafe_id = c AND item_id = p_item;
  DELETE FROM aldeem_purchase_private.supplier_items WHERE cafe_id = c AND item_id = p_item;
  DELETE FROM public.erp_family_items WHERE cafe_id = c AND item_id = p_item;
  DELETE FROM public.bf_item_product_links WHERE cafe_id = c AND item_id = p_item;
  DELETE FROM public.bf_stock WHERE cafe_id = c AND item_id = p_item;
  DELETE FROM public.erp_inventory_items WHERE cafe_id = c AND item_id = p_item;
  BEGIN
    DELETE FROM public.bf_items WHERE cafe_id = c AND id = p_item;
  EXCEPTION WHEN foreign_key_violation THEN
    RAISE EXCEPTION 'الصنف مرتبط بسجلات أخرى فلا يُحذف أرشفه بدل الحذف' USING ERRCODE = '23503';
  END;
  INSERT INTO public.erp_inventory_events (cafe_id, record_id, action, detail, actor)
    VALUES (c, p_item, 'item_delete', jsonb_build_object('name', v_name), auth.uid());
  RETURN jsonb_build_object('id', p_item, 'deleted', true);
END $$;

REVOKE ALL ON FUNCTION aldeem_pack_private.unit_own_price(uuid, uuid, text), aldeem_pack_private.item_barcode_guard() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.aldeem_item_units_read(uuid, uuid), public.aldeem_item_units_save(uuid, uuid, jsonb),
  public.aldeem_item_archive(uuid, uuid, boolean), public.aldeem_item_delete(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.aldeem_item_units_read(uuid, uuid), public.aldeem_item_units_save(uuid, uuid, jsonb),
  public.aldeem_item_archive(uuid, uuid, boolean), public.aldeem_item_delete(uuid, uuid) TO authenticated;
COMMIT;
