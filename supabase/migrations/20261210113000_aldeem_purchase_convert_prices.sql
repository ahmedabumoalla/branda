BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '30s';

-- A purchase request carries no price and no tax, and converting it into an order copied its lines as they were: the
-- order and the invoice after it opened at price 0 and VAT 0, and the price field stays locked for an item with a saved
-- buy price, so nobody could correct it before issuing (PUR-2 to PUR-7 on 2026-12-10 lost its input VAT this way).
-- A conversion from a request now prices each unpriced line at the item's saved buy price in the line's unit and gives
-- it the purchase tax that adding the item in the editor gives (purchase settings: none, one rate, or the item's own).
-- The page guard (aldeem_purchase_buttons) still checks the result: without «تعديل الأسعار» the line must be in the
-- item's buy unit at its saved buy price

-- The item's saved buy price expressed in one of its units; NULL when it has no buy price or the unit is unknown
CREATE OR REPLACE FUNCTION aldeem_purchase_private.buy_price_in(c uuid, p_item uuid, p_unit text)
 RETURNS numeric
 LANGUAGE sql
 STABLE
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  WITH it AS (
    SELECT coalesce((m.payload->>'buyPrice')::numeric, 0) AS buy, coalesce(nullif(m.payload->>'buyUnitName', ''), i.unit) AS buy_unit,
      jsonb_build_array(jsonb_build_object('name', i.unit, 'factor', 1)) || coalesce(cat.payload->'units', '[]'::jsonb) AS units
    FROM public.bf_items i
    LEFT JOIN public.erp_inventory_items m ON m.cafe_id = i.cafe_id AND m.item_id = i.id
    LEFT JOIN public.erp_inventory_catalogs cat ON cat.cafe_id = i.cafe_id AND cat.id = m.unit_template_id
    WHERE i.cafe_id = c AND i.id = p_item)
  SELECT CASE WHEN it.buy <= 0 THEN NULL WHEN p_unit = it.buy_unit THEN it.buy
    ELSE round(it.buy / nullif((SELECT (u->>'factor')::numeric FROM jsonb_array_elements(it.units) u WHERE u->>'name' = it.buy_unit LIMIT 1), 0)
      * (SELECT (u->>'factor')::numeric FROM jsonb_array_elements(it.units) u WHERE u->>'name' = p_unit LIMIT 1), 4) END
  FROM it;
$function$;

CREATE OR REPLACE FUNCTION aldeem_purchase_private.convert_prices()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  src_kind text; cfg jsonb; l jsonb; out jsonb := '[]'::jsonb; v_price numeric; v_tax numeric;
BEGIN
  IF NEW.source_id IS NULL OR NEW.kind = 'request' OR NOT EXISTS (SELECT FROM public.cafes WHERE id = NEW.cafe_id AND slug = 'khayal-aldeem') THEN RETURN NEW; END IF;
  SELECT d.kind INTO src_kind FROM public.erp_purchase_documents d WHERE d.cafe_id = NEW.cafe_id AND d.id = NEW.source_id;
  IF src_kind IS DISTINCT FROM 'request' THEN RETURN NEW; END IF;
  cfg := erp_purchase_private.settings(NEW.cafe_id);
  FOR l IN SELECT x FROM jsonb_array_elements(coalesce(NEW.payload->'lines', '[]'::jsonb)) WITH ORDINALITY AS t(x, n) ORDER BY n LOOP
    IF nullif(l->>'itemId', '') IS NOT NULL THEN
      IF coalesce((l->>'price')::numeric, 0) = 0 THEN
        v_price := aldeem_purchase_private.buy_price_in(NEW.cafe_id, (l->>'itemId')::uuid, l->>'unit');
        IF v_price IS NOT NULL THEN l := l || jsonb_build_object('price', v_price); END IF;
      END IF;
      IF coalesce((l->>'taxRate')::numeric, 0) = 0 THEN
        SELECT CASE cfg->>'taxMode' WHEN 'none' THEN 0 WHEN 'specific' THEN coalesce((cfg->>'taxRate')::numeric, 0)
          ELSE least(100, coalesce((m.payload->>'tax1')::numeric, 0) + coalesce((m.payload->>'tax2')::numeric, 0)) END
          INTO v_tax FROM public.erp_inventory_items m WHERE m.cafe_id = NEW.cafe_id AND m.item_id = (l->>'itemId')::uuid;
        IF coalesce(v_tax, 0) > 0 THEN l := l || jsonb_build_object('taxRate', v_tax); END IF;
      END IF;
    END IF;
    out := out || jsonb_build_array(l);
  END LOOP;
  NEW.payload := jsonb_set(NEW.payload, '{lines}', out);
  RETURN NEW;
END $function$;

-- Named to run before aldeem_purchase_buttons, so the page guard checks the priced lines
DROP TRIGGER IF EXISTS aldeem_purchase_a_convert_prices ON public.erp_purchase_documents;
CREATE TRIGGER aldeem_purchase_a_convert_prices BEFORE INSERT ON public.erp_purchase_documents
  FOR EACH ROW EXECUTE FUNCTION aldeem_purchase_private.convert_prices();

REVOKE ALL ON FUNCTION aldeem_purchase_private.buy_price_in(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION aldeem_purchase_private.convert_prices() FROM PUBLIC, anon, authenticated;

COMMIT;
