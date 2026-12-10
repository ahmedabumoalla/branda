-- Khayal Aldeem: the item card's units read also tells whether the item is archived, for its archive and restore button
BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '30s';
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
  RETURN jsonb_build_object('itemId', it.id, 'status', coalesce(m.status, CASE WHEN it.active THEN 'active' ELSE 'inactive' END), 'baseUnit', it.unit, 'saleUnit', sale_unit, 'allowPrices', coalesce(allow, false),
    'units', (SELECT coalesce(jsonb_agg(jsonb_build_object('name', x->>'name', 'factor', (x->>'factor')::numeric, 'sale', x->>'name' = sale_unit,
        'barcode', iu.barcode, 'price', CASE WHEN coalesce(allow, false) AND x->>'name' <> sale_unit THEN iu.price END,
        'effectivePrice', aldeem_pack_private.unit_price(c, it.id, x->>'name')) ORDER BY (x->>'factor')::numeric), '[]'::jsonb)
      FROM jsonb_array_elements(units) x
      LEFT JOIN aldeem_pack_private.item_units iu ON iu.cafe_id = c AND iu.item_id = it.id AND iu.unit_name = x->>'name'));
END $$;
REVOKE ALL ON FUNCTION public.aldeem_item_units_read(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.aldeem_item_units_read(uuid, uuid) TO authenticated;
COMMIT;
