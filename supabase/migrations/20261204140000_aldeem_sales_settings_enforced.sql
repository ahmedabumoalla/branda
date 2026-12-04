-- Khayal Aldeem sales invoice settings take effect in the database (2026-12-04, user's word).
-- «إعدادات فواتير المبيعات» were stored but issuing read the generic invoice settings, so numbering, selling below cost and the
-- item minimum price followed generic defaults, the invoice date was always the save time and stock could go negative.
-- Now: the Aldeem policy is copied into the invoice settings the issue reads (numbering start and manual numbers, below-cost
-- rule, item minimum price always enforced when the item has one), an Aldeem invoice may carry an earlier issue date when the
-- owner enabled date editing, an Aldeem sale cannot leave an item negative in its warehouse unless out-of-stock selling is on,
-- employees who issue invoices may read the policy, the invoice search returns inventory items only (no store or menu
-- products), and stock per warehouse is readable for the invoice lines. The stock display switch lives in its own small table
-- so the stored policy keeps its 22 keys for the live screens.
BEGIN;

CREATE SCHEMA IF NOT EXISTS aldeem_sales_private;
REVOKE ALL ON SCHEMA aldeem_sales_private FROM PUBLIC, anon, authenticated;

-- The saved policy, or the screen's defaults while none is saved
CREATE FUNCTION aldeem_sales_private.policy(c uuid) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO ''
AS $$
  SELECT coalesce((SELECT policy FROM brand_finance_private.aldeem_sales_policies WHERE cafe_id = c),
    '{"autoNumber":true,"firstNumber":1,"editNumber":false,"editDate":false,"lastPrice":false,"showCost":false,"minimumPrice":false,"discounts":true,"print":true,"whatsapp":false,"preview":true,"credit":false,"decimals":2,"belowCost":false,"outOfStock":false,"cash":true,"network":true,"visa":false,"transfer":true,"taxEnabled":true,"taxName":"ضريبة القيمة المضافة","taxRate":15}'::jsonb);
$$;

-- Copy the rules the issue enforces into the invoice settings it reads
CREATE FUNCTION aldeem_sales_private.sync_invoice_settings(c uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $$
DECLARE p jsonb := aldeem_sales_private.policy(c); s jsonb := brand_finance_private.invoice_settings(c);
BEGIN
  s := s || jsonb_build_object('allowBelowCost', (p->>'belowCost')::boolean, 'priceHints', CASE WHEN (p->>'lastPrice')::boolean THEN 'last' ELSE 'hidden' END);
  s := jsonb_set(s, '{advanced,numbering}', coalesce(s #> '{advanced,numbering}', '{}'::jsonb)
    || jsonb_build_object('next', (p->>'firstNumber')::bigint, 'manual', NOT (p->>'autoNumber')::boolean OR (p->>'editNumber')::boolean));
  -- The minimum price applies whenever the item has one; showing it on the form is a separate display choice
  s := jsonb_set(s, '{advanced,advancedPricing}', 'true'::jsonb);
  INSERT INTO public.bf_invoice_settings (cafe_id, settings, revision, updated_by, updated_at) VALUES (c, s, 1, coalesce(auth.uid(), (SELECT owner_user_id FROM public.cafes WHERE id = c)), now())
  ON CONFLICT (cafe_id) DO UPDATE SET settings = excluded.settings, revision = public.bf_invoice_settings.revision + 1, updated_by = excluded.updated_by, updated_at = now()
  WHERE public.bf_invoice_settings.settings IS DISTINCT FROM excluded.settings;
END $$;

CREATE FUNCTION aldeem_sales_private.policy_saved() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $$ BEGIN PERFORM aldeem_sales_private.sync_invoice_settings(NEW.cafe_id); RETURN NEW; END $$;
CREATE TRIGGER aldeem_sales_policy_sync AFTER INSERT OR UPDATE OF policy ON brand_finance_private.aldeem_sales_policies
  FOR EACH ROW EXECUTE FUNCTION aldeem_sales_private.policy_saved();

-- Employees who issue invoices read the policy; saving stays with the owner
DO $policy$
DECLARE d text := pg_get_functiondef('public.aldeem_sales_policy(uuid,text,jsonb,integer)'::regprocedure);
  a text := $x$brand_finance_private.role_for(p_cafe_id) IS DISTINCT FROM 'owner'$x$;
BEGIN
  IF (length(d) - length(replace(d, a, ''))) / length(a) <> 1 THEN RAISE EXCEPTION 'aldeem_sales_policy anchor changed'; END IF;
  EXECUTE replace(d, a, $x$(brand_finance_private.role_for(p_cafe_id) IS DISTINCT FROM 'owner' AND NOT (p_action = 'get' AND aldeem_people_private.section_allowed(p_cafe_id, ARRAY['sales-invoices','sales-quotes','sales-returns'], ARRAY['view','create','update'])))$x$);
END $policy$;

-- An earlier issue date when the owner enabled date editing (never a future date; the open period check still applies)
DO $issue$
DECLARE d text := pg_get_functiondef('brand_finance_private.issue_manual_invoice_shipping_actor(uuid,boolean,uuid,uuid,integer,numeric,uuid,text)'::regprocedure);
  a text := $x$inv:=draft.payload->'invoice'; seller:=brand_finance_private.company_seller(p_cafe_id,draft.payload->'issuer');$x$;
BEGIN
  IF (length(d) - length(replace(d, a, ''))) / length(a) <> 1 THEN RAISE EXCEPTION 'issue anchor changed'; END IF;
  EXECUTE replace(d, a, a || $x$
  IF nullif(inv->>'issueDate','') IS NOT NULL THEN
    IF NOT EXISTS (SELECT 1 FROM public.cafes WHERE id=p_cafe_id AND slug='khayal-aldeem') OR NOT coalesce((aldeem_sales_private.policy(p_cafe_id)->>'editDate')::boolean,false) THEN RAISE EXCEPTION 'تعديل تاريخ الفاتورة غير مفعل في إعدادات فواتير المبيعات'; END IF;
    IF (inv->>'issueDate') !~ '^\d{4}-\d{2}-\d{2}$' OR (inv->>'issueDate')::date > (clock_timestamp() AT TIME ZONE 'Asia/Riyadh')::date THEN RAISE EXCEPTION 'تاريخ الفاتورة لا يكون بعد اليوم'; END IF;
    IF (inv->>'issueDate')::date < (clock_timestamp() AT TIME ZONE 'Asia/Riyadh')::date THEN issue_at:=(((inv->>'issueDate')::date + time '12:00') AT TIME ZONE 'Asia/Riyadh'); END IF;
  END IF;$x$);
END $issue$;

-- Inventory items only in the Aldeem invoice search
DO $lookup$
DECLARE d text := pg_get_functiondef('public.aldeem_invoice_catalog_lookup(uuid,text,uuid[])'::regprocedure);
  a text := $x$RETURN jsonb_build_object('menu',menu,$x$;
BEGIN
  IF (length(d) - length(replace(d, a, ''))) / length(a) <> 1 THEN RAISE EXCEPTION 'lookup anchor changed'; END IF;
  EXECUTE replace(d, a, $x$RETURN jsonb_build_object('menu','[]'::jsonb,$x$);
END $lookup$;

-- No Aldeem sale leaves an item negative in its warehouse unless out-of-stock selling is on (POS and accounting alike)
CREATE FUNCTION aldeem_sales_private.stock_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $$
DECLARE short text;
BEGIN
  IF NEW.cafe_id IS DISTINCT FROM aldeem_people_private.cafe() OR NEW.kind <> 'sale' THEN RETURN NULL; END IF;
  IF coalesce((aldeem_sales_private.policy(NEW.cafe_id)->>'outOfStock')::boolean, false) THEN RETURN NULL; END IF;
  SELECT string_agg(DISTINCT i.name, '، ') INTO short
  FROM public.bf_document_lines l
  JOIN public.bf_stock s ON s.cafe_id = l.cafe_id AND s.item_id = l.inventory_item_id AND s.warehouse_id = NEW.warehouse_id
  JOIN public.bf_items i ON i.cafe_id = l.cafe_id AND i.id = l.inventory_item_id
  WHERE l.cafe_id = NEW.cafe_id AND l.document_id = NEW.id AND s.quantity < 0;
  IF short IS NOT NULL THEN
    RAISE EXCEPTION 'الرصيد لا يكفي لبيع % في المستودع المحدد والبيع عند نفاد المخزون مغلق في إعدادات فواتير المبيعات', short USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER aldeem_sale_stock_guard AFTER INSERT ON public.bf_documents DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW WHEN (NEW.kind = 'sale') EXECUTE FUNCTION aldeem_sales_private.stock_guard();

-- Stock of the invoice items in the chosen warehouse, in the item's base unit
CREATE FUNCTION public.aldeem_invoice_item_stock(p_items uuid[], p_warehouse uuid) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO ''
AS $$
DECLARE c uuid := aldeem_people_private.cafe();
BEGIN
  IF c IS NULL OR NOT aldeem_people_private.section_allowed(c, ARRAY['sales-invoices','sales-quotes'], ARRAY['view','create','update']) THEN
    RAISE EXCEPTION 'هذه الصفحة ليست ضمن صلاحياتك' USING ERRCODE = '42501';
  END IF;
  IF coalesce(cardinality(p_items), 0) > 100 THEN RAISE EXCEPTION 'طلب غير صالح'; END IF;
  IF p_warehouse IS NULL OR coalesce(cardinality(p_items), 0) = 0 OR NOT erp_inventory_private.warehouse_allowed(c, p_warehouse, 'read') THEN RETURN '[]'::jsonb; END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('itemId', i.id, 'quantity', coalesce(s.quantity, 0)))
    FROM public.bf_items i LEFT JOIN public.bf_stock s ON s.cafe_id = i.cafe_id AND s.item_id = i.id AND s.warehouse_id = p_warehouse
    WHERE i.cafe_id = c AND i.id = ANY (p_items)), '[]'::jsonb);
END $$;

-- The stock display switch, kept beside the policy
CREATE TABLE aldeem_sales_private.display (cafe_id uuid PRIMARY KEY, show_stock boolean NOT NULL DEFAULT false, revision int NOT NULL DEFAULT 1, updated_at timestamptz NOT NULL DEFAULT now());
ALTER TABLE aldeem_sales_private.display ENABLE ROW LEVEL SECURITY;
CREATE FUNCTION public.aldeem_sales_display(p_show_stock boolean DEFAULT NULL) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $$
DECLARE c uuid := aldeem_people_private.cafe(); owner boolean := EXISTS (SELECT 1 FROM public.cafes WHERE id = aldeem_people_private.cafe() AND owner_user_id = auth.uid());
BEGIN
  IF c IS NULL OR auth.uid() IS NULL OR NOT (owner OR aldeem_people_private.section_allowed(c, ARRAY['sales-invoices','sales-quotes','sales-returns'], ARRAY['view','create','update'])) THEN
    RAISE EXCEPTION 'هذه الصفحة ليست ضمن صلاحياتك' USING ERRCODE = '42501';
  END IF;
  IF p_show_stock IS NOT NULL THEN
    IF NOT owner THEN RAISE EXCEPTION 'إعدادات فواتير المبيعات يغيرها المالك' USING ERRCODE = '42501'; END IF;
    INSERT INTO aldeem_sales_private.display (cafe_id, show_stock) VALUES (c, p_show_stock)
    ON CONFLICT (cafe_id) DO UPDATE SET show_stock = excluded.show_stock, revision = aldeem_sales_private.display.revision + 1, updated_at = now();
  END IF;
  RETURN jsonb_build_object('showStock', coalesce((SELECT show_stock FROM aldeem_sales_private.display WHERE cafe_id = c), false));
END $$;

SELECT aldeem_sales_private.sync_invoice_settings(aldeem_people_private.cafe()) WHERE aldeem_people_private.cafe() IS NOT NULL;

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA aldeem_sales_private FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON ALL TABLES IN SCHEMA aldeem_sales_private FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.aldeem_invoice_item_stock(uuid[], uuid), public.aldeem_sales_display(boolean) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.aldeem_invoice_item_stock(uuid[], uuid), public.aldeem_sales_display(boolean) TO authenticated;
COMMIT;
