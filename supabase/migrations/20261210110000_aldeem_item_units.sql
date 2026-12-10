BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '30s';

-- Per-unit barcode and price for Aldeem items: one row per unit of the item's unit template that has its own barcode
-- or its own sale price. A unit without a row sells at the base price times its factor, as before
CREATE TABLE aldeem_pack_private.item_units (
  cafe_id uuid NOT NULL,
  item_id uuid NOT NULL,
  unit_name text NOT NULL CHECK (length(btrim(unit_name)) BETWEEN 1 AND 100),
  barcode text CHECK (barcode IS NULL OR barcode ~ '^[0-9A-Za-z-]{3,64}$'),
  price numeric(12, 2) CHECK (price IS NULL OR price BETWEEN 0 AND 1000000),
  revision integer NOT NULL DEFAULT 1,
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (cafe_id, item_id, unit_name),
  FOREIGN KEY (item_id) REFERENCES public.bf_items (id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX item_units_barcode ON aldeem_pack_private.item_units (cafe_id, barcode) WHERE barcode IS NOT NULL;

-- The factor of a unit of the item (base unit 1), or NULL when the unit is not on the item's template
CREATE FUNCTION aldeem_pack_private.unit_factor(c uuid, i uuid, u text) RETURNS numeric
LANGUAGE sql STABLE SET search_path TO '' AS $$
  SELECT CASE WHEN nullif(btrim(u), '') IS NULL OR u = it.unit THEN 1
    ELSE (SELECT (x->>'factor')::numeric FROM public.erp_inventory_catalogs t, jsonb_array_elements(t.payload->'units') x
      WHERE t.cafe_id = c AND t.id = m.unit_template_id AND x->>'name' = u LIMIT 1) END
  FROM public.bf_items it LEFT JOIN public.erp_inventory_items m ON (m.cafe_id, m.item_id) = (it.cafe_id, it.id)
  WHERE it.cafe_id = c AND it.id = i;
$$;

-- The sale price of one unit of the item: its own price when set, otherwise the item's sale price scaled by the factor
CREATE FUNCTION aldeem_pack_private.unit_price(c uuid, i uuid, u text) RETURNS numeric
LANGUAGE sql STABLE SET search_path TO '' AS $$
  SELECT coalesce(
    (SELECT price FROM aldeem_pack_private.item_units WHERE cafe_id = c AND item_id = i AND unit_name = u AND price IS NOT NULL),
    round(coalesce((m.payload->>'salePrice')::numeric, 0) * aldeem_pack_private.unit_factor(c, i, u)
      / nullif(aldeem_pack_private.unit_factor(c, i, coalesce(nullif(m.payload->>'saleUnitName', ''), it.unit)), 0), 2))
  FROM public.bf_items it LEFT JOIN public.erp_inventory_items m ON (m.cafe_id, m.item_id) = (it.cafe_id, it.id)
  WHERE it.cafe_id = c AND it.id = i;
$$;

REVOKE ALL ON aldeem_pack_private.item_units FROM PUBLIC;
REVOKE ALL ON FUNCTION aldeem_pack_private.unit_factor(uuid, uuid, text), aldeem_pack_private.unit_price(uuid, uuid, text) FROM PUBLIC;
COMMIT;
