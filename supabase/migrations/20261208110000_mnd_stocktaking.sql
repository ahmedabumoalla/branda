-- MND stocktaking (user request 2026-12-08, MND account mind-hospital only)
--
-- The stocktaking page of MND gets two sections: menu items and stock items. Each has an opening count,
-- a printed count report and a count reconciliation. Every saved count is an immutable record here.
--
-- Why a separate store: the project rule keeps menu products out of the inventory catalogue (no espresso stock
-- item, no canonical-item backfill, no copying the menu into inventory). Menu quantities are therefore not kept in
-- bf_stock or bf_movements. A menu product's quantity is computed, never stored or decremented:
--   latest applied count (opening or applied reconciliation) of that product
--   minus the sold quantity of every sale line (bf_document_lines of kind 'sale') made after that count
--   plus the refunded quantity of refund lines whose original sale line is one of those sales
-- Each sale line is read once from the original ledger, so a retried or duplicated request can never deduct twice,
-- and nothing in the sale, refund or amendment path changes. A sale made offline before the count and synced after
-- it is not deducted (its local time is used). A refund of a sale made before the latest count is not added back,
-- because that count already saw the shelf as it was.
--
-- Stock items keep the original inventory: their quantity is bf_stock, opening counts and reconciliations are
-- ordinary stocktake documents posted through erp_inventory_write by the server action, and the record here only
-- points to that document and copies its lines for history and printing.
BEGIN;

CREATE SCHEMA IF NOT EXISTS mnd_stock_private;
REVOKE ALL ON SCHEMA mnd_stock_private FROM PUBLIC, anon, authenticated;

CREATE TABLE IF NOT EXISTS mnd_stock_private.counts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  cafe_id uuid NOT NULL REFERENCES public.cafes(id) ON DELETE CASCADE,
  number bigint NOT NULL CHECK (number > 0),
  scope text NOT NULL CHECK (scope IN ('menu', 'stock')),
  kind text NOT NULL CHECK (kind IN ('opening', 'snapshot', 'reconciliation')),
  applied boolean NOT NULL DEFAULT false,
  warehouse_id uuid,
  inventory_document_id uuid,
  note text NOT NULL DEFAULT '' CHECK (char_length(note) <= 500),
  request_id uuid NOT NULL,
  counted_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (cafe_id, id),
  UNIQUE (cafe_id, number),
  UNIQUE (cafe_id, request_id),
  CHECK (kind <> 'snapshot' OR NOT applied),
  CHECK (scope = 'stock' OR inventory_document_id IS NULL)
);
CREATE UNIQUE INDEX IF NOT EXISTS mnd_stock_counts_document ON mnd_stock_private.counts (cafe_id, inventory_document_id) WHERE inventory_document_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS mnd_stock_counts_recent ON mnd_stock_private.counts (cafe_id, counted_at DESC, number DESC);

CREATE TABLE IF NOT EXISTS mnd_stock_private.count_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  cafe_id uuid NOT NULL,
  count_id uuid NOT NULL,
  position integer NOT NULL CHECK (position > 0),
  product_id uuid,
  item_id uuid,
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 300),
  unit text NOT NULL DEFAULT '' CHECK (char_length(unit) <= 60),
  system_quantity numeric(18,3),
  counted_quantity numeric(18,3) CHECK (counted_quantity IS NULL OR counted_quantity BETWEEN 0 AND 1000000),
  difference numeric(18,3),
  FOREIGN KEY (cafe_id, count_id) REFERENCES mnd_stock_private.counts (cafe_id, id) ON DELETE CASCADE,
  UNIQUE (count_id, position),
  CHECK ((product_id IS NULL) <> (item_id IS NULL))
);
CREATE INDEX IF NOT EXISTS mnd_stock_count_lines_count ON mnd_stock_private.count_lines (cafe_id, count_id, position);
CREATE INDEX IF NOT EXISTS mnd_stock_count_lines_product ON mnd_stock_private.count_lines (cafe_id, product_id) WHERE product_id IS NOT NULL;

ALTER TABLE mnd_stock_private.counts ENABLE ROW LEVEL SECURITY;
ALTER TABLE mnd_stock_private.count_lines ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON mnd_stock_private.counts FROM PUBLIC, anon, authenticated;
REVOKE ALL ON mnd_stock_private.count_lines FROM PUBLIC, anon, authenticated;

-- Saved counts are history: no update, and no delete except the cascade when the brand itself is removed
CREATE OR REPLACE FUNCTION mnd_stock_private.keep_history()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF TG_OP = 'DELETE' AND pg_trigger_depth() > 1 THEN RETURN OLD; END IF;
  RAISE EXCEPTION 'سجلات الجرد المحفوظة لا تعدل ولا تحذف' USING ERRCODE = '42501';
END $$;
REVOKE ALL ON FUNCTION mnd_stock_private.keep_history() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS mnd_stock_counts_history ON mnd_stock_private.counts;
CREATE TRIGGER mnd_stock_counts_history BEFORE UPDATE OR DELETE ON mnd_stock_private.counts
  FOR EACH ROW EXECUTE FUNCTION mnd_stock_private.keep_history();
DROP TRIGGER IF EXISTS mnd_stock_count_lines_history ON mnd_stock_private.count_lines;
CREATE TRIGGER mnd_stock_count_lines_history BEFORE UPDATE OR DELETE ON mnd_stock_private.count_lines
  FOR EACH ROW EXECUTE FUNCTION mnd_stock_private.keep_history();

-- MND only, and only its owner or a platform administrator
CREATE OR REPLACE FUNCTION mnd_stock_private.authorize(p_cafe uuid)
RETURNS void LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'سجل الدخول أولا' USING ERRCODE = '42501'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.cafes c WHERE c.id = p_cafe AND c.slug = 'mind-hospital') THEN
    RAISE EXCEPTION 'جرد المنيو غير متاح لهذا الحساب' USING ERRCODE = '42501';
  END IF;
  IF (public.is_cafe_owner(p_cafe) OR public.is_platform_admin()) IS NOT TRUE THEN
    RAISE EXCEPTION 'لا تملك صلاحية جرد المخزون' USING ERRCODE = '42501';
  END IF;
END $$;
REVOKE ALL ON FUNCTION mnd_stock_private.authorize(uuid) FROM PUBLIC, anon, authenticated;

-- Current quantity of every menu product that has an applied count, derived from the original sales ledger
CREATE OR REPLACE FUNCTION mnd_stock_private.menu_levels(p_cafe uuid)
RETURNS TABLE (product_id uuid, baseline numeric, baseline_at timestamptz, sold numeric, returned numeric, current_quantity numeric)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  WITH base AS (
    SELECT DISTINCT ON (l.product_id) l.product_id, l.counted_quantity AS quantity, c.counted_at AS at
    FROM mnd_stock_private.count_lines l
    JOIN mnd_stock_private.counts c ON c.cafe_id = l.cafe_id AND c.id = l.count_id
    WHERE c.cafe_id = p_cafe AND c.scope = 'menu' AND c.applied AND l.product_id IS NOT NULL AND l.counted_quantity IS NOT NULL
    ORDER BY l.product_id, c.counted_at DESC, c.number DESC
  ), lower_bound AS (
    SELECT min(at) - interval '1 day' AS at FROM base
  ), sales AS (
    SELECT sl.id, sl.product_id, sl.quantity * sl.stock_unit_factor AS quantity
    FROM public.bf_documents d
    JOIN public.bf_document_lines sl ON sl.cafe_id = d.cafe_id AND sl.document_id = d.id
    JOIN base b ON b.product_id = sl.product_id
    WHERE d.cafe_id = p_cafe AND d.kind = 'sale'
      AND d.created_at >= (SELECT at FROM lower_bound)
      AND coalesce(d.local_created_at, d.created_at) > b.at
  ), sold AS (
    SELECT s.product_id, sum(s.quantity) AS quantity FROM sales s GROUP BY s.product_id
  ), returned AS (
    SELECT s.product_id, sum(r.quantity * r.stock_unit_factor) AS quantity
    FROM sales s
    JOIN public.bf_document_lines r ON r.cafe_id = p_cafe AND r.reference_line_id = s.id
    JOIN public.bf_documents rd ON rd.cafe_id = r.cafe_id AND rd.id = r.document_id AND rd.kind = 'refund'
    GROUP BY s.product_id
  )
  SELECT b.product_id, b.quantity, b.at, coalesce(so.quantity, 0), coalesce(re.quantity, 0),
         b.quantity - coalesce(so.quantity, 0) + coalesce(re.quantity, 0)
  FROM base b
  LEFT JOIN sold so ON so.product_id = b.product_id
  LEFT JOIN returned re ON re.product_id = b.product_id
$$;
REVOKE ALL ON FUNCTION mnd_stock_private.menu_levels(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION mnd_stock_private.default_warehouse(p_cafe uuid, p_warehouse uuid)
RETURNS uuid LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE result uuid;
BEGIN
  SELECT w.id INTO result FROM public.bf_warehouses w
  WHERE w.cafe_id = p_cafe AND w.active AND (p_warehouse IS NULL OR w.id = p_warehouse)
  ORDER BY w.is_default DESC, w.name LIMIT 1;
  IF result IS NULL THEN RAISE EXCEPTION 'لا يوجد مستودع نشط للجرد'; END IF;
  RETURN result;
END $$;
REVOKE ALL ON FUNCTION mnd_stock_private.default_warehouse(uuid, uuid) FROM PUBLIC, anon, authenticated;

-- Stock items of the original inventory catalogue with their bf_stock quantity in one warehouse.
-- cost is what an increase is valued at when a count is posted: the average cost, or the purchase price when the
-- item is bought in its base unit
CREATE OR REPLACE FUNCTION mnd_stock_private.stock_levels(p_cafe uuid, p_warehouse uuid)
RETURNS TABLE (item_id uuid, name text, sku text, unit text, quantity numeric, cost numeric)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT i.id, i.name, i.sku, i.unit, coalesce(s.quantity, 0),
         CASE WHEN coalesce(s.average_cost, 0) > 0 THEN s.average_cost
              WHEN m.unit_template_id IS NULL AND coalesce(nullif(m.payload->>'buyUnitName', ''), i.unit) = i.unit
                   AND coalesce(m.payload->>'buyPrice', '') ~ '^[0-9]+(\.[0-9]+)?$' THEN (m.payload->>'buyPrice')::numeric
              ELSE 0 END
  FROM public.bf_items i
  LEFT JOIN public.erp_inventory_items m ON m.cafe_id = i.cafe_id AND m.item_id = i.id
  LEFT JOIN public.bf_stock s ON s.cafe_id = i.cafe_id AND s.item_id = i.id AND s.warehouse_id = p_warehouse
  WHERE i.cafe_id = p_cafe AND i.active AND coalesce(m.kind, 'product') = 'product'
  ORDER BY i.name
$$;
REVOKE ALL ON FUNCTION mnd_stock_private.stock_levels(uuid, uuid) FROM PUBLIC, anon, authenticated;

-- Landing view: section sizes and the saved count history (header fields only)
CREATE OR REPLACE FUNCTION public.mnd_stocktaking_overview(p_cafe uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM mnd_stock_private.authorize(p_cafe);
  RETURN jsonb_build_object(
    'menuCount', (SELECT count(*) FROM public.menu_products m WHERE m.cafe_id = p_cafe AND m.deleted_at IS NULL),
    'menuCounted', (SELECT count(*) FROM mnd_stock_private.menu_levels(p_cafe) l
                    JOIN public.menu_products m ON m.id = l.product_id AND m.cafe_id = p_cafe AND m.deleted_at IS NULL),
    'stockCount', (SELECT count(*) FROM public.bf_items i LEFT JOIN public.erp_inventory_items m ON m.cafe_id = i.cafe_id AND m.item_id = i.id
                   WHERE i.cafe_id = p_cafe AND i.active AND coalesce(m.kind, 'product') = 'product'),
    'records', coalesce((
      SELECT jsonb_agg(r ORDER BY r.number DESC) FROM (
        SELECT c.id, c.number, c.scope, c.kind, c.applied, c.counted_at AS "countedAt", c.note,
               d.code AS "documentCode", d.status AS "documentStatus",
               (SELECT count(*) FROM mnd_stock_private.count_lines l WHERE l.cafe_id = c.cafe_id AND l.count_id = c.id) AS lines,
               (SELECT coalesce(sum(l.difference) FILTER (WHERE l.difference < 0), 0) FROM mnd_stock_private.count_lines l WHERE l.cafe_id = c.cafe_id AND l.count_id = c.id) AS shortage,
               (SELECT coalesce(sum(l.difference) FILTER (WHERE l.difference > 0), 0) FROM mnd_stock_private.count_lines l WHERE l.cafe_id = c.cafe_id AND l.count_id = c.id) AS excess
        FROM mnd_stock_private.counts c
        LEFT JOIN public.erp_inventory_documents d ON d.cafe_id = c.cafe_id AND d.id = c.inventory_document_id
        WHERE c.cafe_id = p_cafe
        ORDER BY c.number DESC LIMIT 60
      ) r), '[]'::jsonb)
  );
END $$;

-- One section's rows, read when the section is opened
CREATE OR REPLACE FUNCTION public.mnd_stocktaking_scope(p_cafe uuid, p_scope text, p_warehouse uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE wid uuid;
BEGIN
  PERFORM mnd_stock_private.authorize(p_cafe);
  IF p_scope = 'menu' THEN
    RETURN jsonb_build_object('scope', 'menu', 'rows', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', m.id, 'name', m.name, 'category', mc.name, 'available', m.available,
        'baseline', l.baseline, 'baselineAt', l.baseline_at, 'sold', l.sold, 'returned', l.returned, 'quantity', l.current_quantity
      ) ORDER BY mc.sort_order NULLS LAST, mc.name NULLS LAST, m.sort_order, m.name)
      FROM public.menu_products m
      LEFT JOIN public.menu_categories mc ON mc.id = m.category_id AND mc.cafe_id = m.cafe_id
      LEFT JOIN mnd_stock_private.menu_levels(p_cafe) l ON l.product_id = m.id
      WHERE m.cafe_id = p_cafe AND m.deleted_at IS NULL), '[]'::jsonb));
  ELSIF p_scope = 'stock' THEN
    wid := mnd_stock_private.default_warehouse(p_cafe, p_warehouse);
    RETURN jsonb_build_object('scope', 'stock', 'warehouseId', wid,
      'warehouses', coalesce((SELECT jsonb_agg(jsonb_build_object('id', w.id, 'name', w.name, 'isDefault', w.is_default) ORDER BY w.is_default DESC, w.name)
                              FROM public.bf_warehouses w WHERE w.cafe_id = p_cafe AND w.active), '[]'::jsonb),
      'rows', coalesce((SELECT jsonb_agg(jsonb_build_object('id', s.item_id, 'name', s.name, 'sku', s.sku, 'unit', s.unit, 'quantity', s.quantity, 'cost', s.cost) ORDER BY s.name)
                        FROM mnd_stock_private.stock_levels(p_cafe, wid) s), '[]'::jsonb));
  END IF;
  RAISE EXCEPTION 'قسم الجرد غير معروف';
END $$;

-- One saved count with its lines, for viewing and printing
CREATE OR REPLACE FUNCTION public.mnd_stocktaking_record(p_cafe uuid, p_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE result jsonb;
BEGIN
  PERFORM mnd_stock_private.authorize(p_cafe);
  SELECT jsonb_build_object(
    'id', c.id, 'number', c.number, 'scope', c.scope, 'kind', c.kind, 'applied', c.applied, 'countedAt', c.counted_at, 'note', c.note,
    'warehouseName', w.name, 'documentId', c.inventory_document_id, 'documentCode', d.code, 'documentStatus', d.status,
    'lines', coalesce((SELECT jsonb_agg(jsonb_build_object('name', l.name, 'unit', l.unit, 'system', l.system_quantity, 'counted', l.counted_quantity, 'difference', l.difference) ORDER BY l.position)
                       FROM mnd_stock_private.count_lines l WHERE l.cafe_id = c.cafe_id AND l.count_id = c.id), '[]'::jsonb))
  INTO result
  FROM mnd_stock_private.counts c
  LEFT JOIN public.bf_warehouses w ON w.cafe_id = c.cafe_id AND w.id = c.warehouse_id
  LEFT JOIN public.erp_inventory_documents d ON d.cafe_id = c.cafe_id AND d.id = c.inventory_document_id
  WHERE c.cafe_id = p_cafe AND c.id = p_id;
  IF result IS NULL THEN RAISE EXCEPTION 'سجل الجرد غير موجود'; END IF;
  RETURN result;
END $$;

-- State of a stocktake document created by the MND count flow, so the server action can continue it safely
CREATE OR REPLACE FUNCTION public.mnd_stocktaking_document_state(p_cafe uuid, p_document uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE result jsonb;
BEGIN
  PERFORM mnd_stock_private.authorize(p_cafe);
  SELECT jsonb_build_object('status', d.status, 'revision', d.revision, 'request', d.payload->>'mndCountRequest')
  INTO result FROM public.erp_inventory_documents d
  WHERE d.cafe_id = p_cafe AND d.id = p_document AND d.kind = 'stocktake';
  IF result IS NULL THEN RAISE EXCEPTION 'ورقة الجرد غير موجودة'; END IF;
  RETURN result;
END $$;

-- Saves one count. Idempotent by requestId: a repeated request returns the record it already made
CREATE OR REPLACE FUNCTION public.mnd_stocktaking_save(p_cafe uuid, p_command jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
#variable_conflict use_variable
DECLARE
  req uuid; v_scope text; v_kind text; v_note text; v_apply boolean; v_wh uuid; v_doc uuid;
  prior mnd_stock_private.counts%ROWTYPE; d public.erp_inventory_documents%ROWTYPE;
  v_id uuid := gen_random_uuid(); v_number bigint; v_line jsonb; v_product uuid; v_qty numeric;
  seen uuid[] := ARRAY[]::uuid[];
BEGIN
  PERFORM mnd_stock_private.authorize(p_cafe);
  IF p_command IS NULL OR jsonb_typeof(p_command) <> 'object' OR octet_length(p_command::text) > 500000 OR p_command::text ~* '"[-+]?(nan|infinity)"' THEN
    RAISE EXCEPTION 'طلب الجرد غير صالح';
  END IF;
  BEGIN
    req := (p_command->>'requestId')::uuid;
    v_wh := nullif(p_command->>'warehouseId', '')::uuid;
    v_doc := nullif(p_command->>'inventoryDocumentId', '')::uuid;
  EXCEPTION WHEN invalid_text_representation THEN RAISE EXCEPTION 'طلب الجرد غير صالح';
  END;
  v_scope := p_command->>'scope';
  v_kind := p_command->>'kind';
  v_note := left(btrim(coalesce(p_command->>'note', '')), 500);
  IF req IS NULL OR v_scope NOT IN ('menu', 'stock') OR v_kind NOT IN ('opening', 'snapshot', 'reconciliation') THEN
    RAISE EXCEPTION 'طلب الجرد غير صالح';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(p_cafe::text, 60433));
  SELECT * INTO prior FROM mnd_stock_private.counts c WHERE c.cafe_id = p_cafe AND c.request_id = req;
  IF FOUND THEN
    IF prior.scope <> v_scope OR prior.kind <> v_kind THEN RAISE EXCEPTION 'معرف الطلب مستخدم لعملية أخرى'; END IF;
    RETURN jsonb_build_object('id', prior.id, 'number', prior.number, 'duplicate', true);
  END IF;
  SELECT coalesce(max(c.number), 0) + 1 INTO v_number FROM mnd_stock_private.counts c WHERE c.cafe_id = p_cafe;

  IF v_scope = 'menu' THEN
    IF v_kind = 'snapshot' THEN
      INSERT INTO mnd_stock_private.counts (id, cafe_id, number, scope, kind, applied, note, request_id, created_by)
      VALUES (v_id, p_cafe, v_number, 'menu', 'snapshot', false, v_note, req, auth.uid());
      INSERT INTO mnd_stock_private.count_lines (cafe_id, count_id, position, product_id, name, system_quantity)
      SELECT p_cafe, v_id, row_number() OVER (ORDER BY mc.sort_order NULLS LAST, mc.name NULLS LAST, m.sort_order, m.name), m.id, left(m.name, 300), l.current_quantity
      FROM public.menu_products m
      LEFT JOIN public.menu_categories mc ON mc.id = m.category_id AND mc.cafe_id = m.cafe_id
      LEFT JOIN mnd_stock_private.menu_levels(p_cafe) l ON l.product_id = m.id
      WHERE m.cafe_id = p_cafe AND m.deleted_at IS NULL;
      IF NOT FOUND THEN RAISE EXCEPTION 'لا توجد أصناف في المنيو للجرد'; END IF;
    ELSE
      IF jsonb_typeof(p_command->'lines') IS DISTINCT FROM 'array' OR jsonb_array_length(p_command->'lines') NOT BETWEEN 1 AND 500 THEN
        RAISE EXCEPTION 'أدخل كمية صنف واحد على الأقل';
      END IF;
      v_apply := v_kind = 'opening' OR coalesce((p_command->>'apply')::boolean, true);
      INSERT INTO mnd_stock_private.counts (id, cafe_id, number, scope, kind, applied, note, request_id, created_by)
      VALUES (v_id, p_cafe, v_number, 'menu', v_kind, v_apply, v_note, req, auth.uid());
      -- Validate every line before writing, then write them in one statement against one reading of the levels
      FOR v_line IN SELECT value FROM jsonb_array_elements(p_command->'lines') LOOP
        BEGIN
          v_product := (v_line->>'productId')::uuid;
          v_qty := (v_line->>'quantity')::numeric;
        EXCEPTION WHEN invalid_text_representation THEN RAISE EXCEPTION 'بيانات صنف الجرد غير صالحة';
        END;
        IF v_product IS NULL OR v_qty IS NULL OR v_qty < 0 OR v_qty > 1000000 OR v_qty <> round(v_qty, 3) THEN
          RAISE EXCEPTION 'الكمية من صفر إلى مليون بثلاث منازل عشرية كحد أقصى';
        END IF;
        IF v_product = ANY (seen) THEN RAISE EXCEPTION 'الصنف مكرر في الجرد'; END IF;
        seen := seen || v_product;
        IF NOT EXISTS (SELECT 1 FROM public.menu_products m WHERE m.id = v_product AND m.cafe_id = p_cafe AND m.deleted_at IS NULL) THEN
          RAISE EXCEPTION 'صنف المنيو غير متاح';
        END IF;
      END LOOP;
      INSERT INTO mnd_stock_private.count_lines (cafe_id, count_id, position, product_id, name, system_quantity, counted_quantity, difference)
      SELECT p_cafe, v_id, x.ord, x.product_id, left(m.name, 300), lv.current_quantity, x.quantity, x.quantity - lv.current_quantity
      FROM (SELECT (e.value->>'productId')::uuid AS product_id, (e.value->>'quantity')::numeric AS quantity, e.ord::integer AS ord
            FROM jsonb_array_elements(p_command->'lines') WITH ORDINALITY AS e(value, ord)) x
      JOIN public.menu_products m ON m.id = x.product_id AND m.cafe_id = p_cafe AND m.deleted_at IS NULL
      LEFT JOIN mnd_stock_private.menu_levels(p_cafe) lv ON lv.product_id = x.product_id;
    END IF;
  ELSE
    IF v_kind = 'snapshot' THEN
      v_wh := mnd_stock_private.default_warehouse(p_cafe, v_wh);
      INSERT INTO mnd_stock_private.counts (id, cafe_id, number, scope, kind, applied, warehouse_id, note, request_id, created_by)
      VALUES (v_id, p_cafe, v_number, 'stock', 'snapshot', false, v_wh, v_note, req, auth.uid());
      INSERT INTO mnd_stock_private.count_lines (cafe_id, count_id, position, item_id, name, unit, system_quantity)
      SELECT p_cafe, v_id, row_number() OVER (ORDER BY s.name), s.item_id, left(s.name, 300), left(s.unit, 60), round(s.quantity, 3)
      FROM mnd_stock_private.stock_levels(p_cafe, v_wh) s;
      IF NOT FOUND THEN RAISE EXCEPTION 'لا توجد أصناف مخزنية للجرد'; END IF;
    ELSE
      -- The stocktake document was made and, when applied, posted by the original inventory flow
      SELECT * INTO d FROM public.erp_inventory_documents x
      WHERE x.cafe_id = p_cafe AND x.id = v_doc AND x.kind = 'stocktake' AND x.status IN ('counted', 'posted')
        AND x.payload->>'mndCountRequest' = req::text;
      IF d.id IS NULL THEN RAISE EXCEPTION 'ورقة الجرد غير مكتملة أعد المحاولة'; END IF;
      IF v_kind = 'opening' AND d.status <> 'posted' THEN RAISE EXCEPTION 'الجرد الافتتاحي يحتاج ترحيل ورقة الجرد'; END IF;
      INSERT INTO mnd_stock_private.counts (id, cafe_id, number, scope, kind, applied, warehouse_id, inventory_document_id, note, request_id, created_by)
      VALUES (v_id, p_cafe, v_number, 'stock', v_kind, d.status = 'posted', d.warehouse_id, d.id, v_note, req, auth.uid());
      INSERT INTO mnd_stock_private.count_lines (cafe_id, count_id, position, item_id, name, unit, system_quantity, counted_quantity, difference)
      SELECT p_cafe, v_id, row_number() OVER (ORDER BY l.position, i.name), l.item_id, left(i.name, 300), left(i.unit, 60),
             round(coalesce(l.expected_quantity, 0), 3), round(l.counted_quantity * l.factor, 3),
             round(l.counted_quantity * l.factor, 3) - round(coalesce(l.expected_quantity, 0), 3)
      FROM public.erp_inventory_lines l JOIN public.bf_items i ON i.cafe_id = l.cafe_id AND i.id = l.item_id
      WHERE l.cafe_id = p_cafe AND l.document_id = d.id AND l.counted_quantity IS NOT NULL;
      IF NOT FOUND THEN RAISE EXCEPTION 'ورقة الجرد بلا أصناف'; END IF;
    END IF;
  END IF;
  RETURN jsonb_build_object('id', v_id, 'number', v_number);
END $$;

REVOKE ALL ON FUNCTION public.mnd_stocktaking_overview(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.mnd_stocktaking_scope(uuid, text, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.mnd_stocktaking_record(uuid, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.mnd_stocktaking_document_state(uuid, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.mnd_stocktaking_save(uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mnd_stocktaking_overview(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.mnd_stocktaking_scope(uuid, text, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.mnd_stocktaking_record(uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.mnd_stocktaking_document_state(uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.mnd_stocktaking_save(uuid, jsonb) TO authenticated;

COMMIT;
