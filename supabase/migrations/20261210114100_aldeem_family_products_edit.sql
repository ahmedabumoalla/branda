BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '30s';

-- Aldeem productive families: a family's product is edited from the family file (name, barcode, flavor, purchase cost and
-- sale price, and its unit while nothing was received), and a barcode already used by another item is refused in Arabic
-- instead of the raw unique-index error
CREATE FUNCTION pg_temp.patch(p_fn regprocedure, p_anchor text, p_replacement text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE d text := pg_get_functiondef(p_fn); n int := (length(d) - length(replace(d, p_anchor, ''))) / length(p_anchor);
BEGIN
  IF n <> 1 THEN RAISE EXCEPTION 'anchor in % found % times: %', p_fn, n, left(p_anchor, 90); END IF;
  EXECUTE replace(d, p_anchor, p_replacement);
END $$;

SELECT pg_temp.patch('public.aldeem_family_write(uuid, uuid, text, jsonb)'::regprocedure,
  $p$p_action NOT IN ('family', 'delete_family', 'item', 'unlink',$p$,
  $p$p_action NOT IN ('family', 'delete_family', 'item', 'item_update', 'unlink',$p$);

SELECT pg_temp.patch('public.aldeem_family_write(uuid, uuid, text, jsonb)'::regprocedure,
  $p$        INSERT INTO public.bf_items (cafe_id, name, sku, unit, barcode, min_quantity)$p$,
  $p$        IF nullif(btrim(coalesce(p->>'barcode', '')), '') IS NOT NULL AND EXISTS (SELECT 1 FROM public.bf_items WHERE cafe_id = c AND barcode = btrim(p->>'barcode'))
          THEN RAISE EXCEPTION 'الباركود مستخدم لصنف آخر'; END IF;
        INSERT INTO public.bf_items (cafe_id, name, sku, unit, barcode, min_quantity)$p$);

SELECT pg_temp.patch('public.aldeem_family_write(uuid, uuid, text, jsonb)'::regprocedure,
  $p$  ELSIF p_action IN ('item', 'unlink') THEN$p$,
  $p$  ELSIF p_action = 'item_update' THEN
    -- Editing a family's own product: its unit changes only while nothing was received, so past quantities keep their unit
    IF NOT aldeem_family_private.ticked(c, 'producer-accounts', 'update') THEN RAISE EXCEPTION 'لا تملك صلاحية هذا الإجراء' USING ERRCODE = '42501'; END IF;
    SELECT * INTO f FROM public.erp_families WHERE cafe_id = c AND id = (p->>'family')::uuid;
    IF NOT FOUND THEN RAISE EXCEPTION 'الأسرة غير موجودة'; END IF;
    item := nullif(p->>'item', '')::uuid;
    IF NOT EXISTS (SELECT 1 FROM public.erp_family_items y WHERE y.cafe_id = c AND y.family_id = f.id AND y.item_id = item) THEN RAISE EXCEPTION 'الصنف ليس من منتجات هذه الأسرة'; END IF;
    IF length(btrim(coalesce(p->>'name', ''))) NOT BETWEEN 2 AND 150 OR length(coalesce(p->>'barcode', '')) > 64 OR length(coalesce(p->>'unit', '')) > 30 OR length(coalesce(p->>'flavor', '')) > 100
      OR coalesce(nullif(p->>'cost', '')::numeric, 0) NOT BETWEEN 0 AND 1000000 OR coalesce(nullif(p->>'price', '')::numeric, 0) NOT BETWEEN 0 AND 1000000 THEN RAISE EXCEPTION 'راجع بيانات المنتج'; END IF;
    IF nullif(btrim(coalesce(p->>'barcode', '')), '') IS NOT NULL AND EXISTS (SELECT 1 FROM public.bf_items WHERE cafe_id = c AND barcode = btrim(p->>'barcode') AND id <> item)
      THEN RAISE EXCEPTION 'الباركود مستخدم لصنف آخر'; END IF;
    IF nullif(btrim(coalesce(p->>'unit', '')), '') IS NOT NULL AND btrim(p->>'unit') IS DISTINCT FROM (SELECT unit FROM public.bf_items WHERE cafe_id = c AND id = item)
      AND EXISTS (SELECT 1 FROM public.bf_stock WHERE cafe_id = c AND item_id = item AND quantity <> 0 UNION ALL SELECT 1 FROM aldeem_family_private.receipt_lines WHERE cafe_id = c AND item_id = item)
      THEN RAISE EXCEPTION 'لا تتغير وحدة المنتج بعد استلامه'; END IF;
    UPDATE public.bf_items SET name = btrim(p->>'name'), barcode = nullif(btrim(coalesce(p->>'barcode', '')), ''), unit = coalesce(nullif(btrim(coalesce(p->>'unit', '')), ''), unit)
      WHERE cafe_id = c AND id = item;
    UPDATE public.erp_inventory_items SET payload = payload || jsonb_build_object('flavor', coalesce(p->>'flavor', ''), 'buyPrice', coalesce(nullif(p->>'cost', '')::numeric, 0),
        'salePrice', coalesce(nullif(p->>'price', '')::numeric, 0)), revision = revision + 1
      WHERE cafe_id = c AND item_id = item;
    INSERT INTO public.erp_family_events (cafe_id, family_id, action, payload, actor) VALUES (c, f.id, 'item_updated', jsonb_build_object('itemId', item), auth.uid());
    result := item;

  ELSIF p_action IN ('item', 'unlink') THEN$p$);
COMMIT;
