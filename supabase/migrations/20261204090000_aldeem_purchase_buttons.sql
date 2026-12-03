BEGIN;
-- Aldeem purchase buttons (user's word of 2026-12-04): an employee is given purchases page by page and button by button.
-- New buttons: «تعديل الأسعار» (a purchase price other than the item's saved buy price), «تحديد المستودع» (a receiving
-- warehouse outside the employee's own branch) and «إضافة صنف جديد» (inventory.create from the purchase screen).
-- A guard on public.erp_purchase_documents checks the first two for Aldeem only, whatever path writes the document.

CREATE SCHEMA IF NOT EXISTS aldeem_purchase_private;
REVOKE ALL ON SCHEMA aldeem_purchase_private FROM PUBLIC, anon, authenticated;

-- The purchase page a document belongs to
CREATE OR REPLACE FUNCTION aldeem_purchase_private.section(p_kind text) RETURNS text LANGUAGE sql IMMUTABLE SET search_path TO ''
AS $$ SELECT CASE p_kind WHEN 'invoice' THEN 'purchase-invoices' WHEN 'request' THEN 'purchase-requests' ELSE 'purchase-orders' END $$;

-- Warehouses that belong to the signed-in employee's branch
CREATE OR REPLACE FUNCTION aldeem_purchase_private.branch_warehouses(c uuid) RETURNS uuid[] LANGUAGE sql STABLE SET search_path TO ''
AS $$
  SELECT coalesce(array_agg(s.warehouse_id), '{}') FROM public.erp_hr_employees e
  JOIN aldeem_pack_private.sites s ON s.cafe_id = c AND s.branch_id = e.branch_id
  WHERE e.cafe_id = c AND e.user_id = auth.uid() AND e.active AND e.branch_id IS NOT NULL;
$$;

CREATE OR REPLACE FUNCTION aldeem_purchase_private.guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $$
DECLARE
  sec text := aldeem_purchase_private.section(NEW.kind);
  src jsonb; l jsonb; w uuid; it record; v_price numeric; v_unit text;
BEGIN
  -- System and service writes, other brands and the owner pass
  IF auth.uid() IS NULL OR NOT EXISTS (SELECT FROM public.cafes WHERE id = NEW.cafe_id AND slug = 'khayal-aldeem') THEN RETURN NEW; END IF;
  IF brand_finance_private.role_for(NEW.cafe_id) = 'owner' THEN RETURN NEW; END IF;
  SELECT d.payload INTO src FROM public.erp_purchase_documents d WHERE d.cafe_id = NEW.cafe_id AND d.id = NEW.source_id;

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
END $$;

DROP TRIGGER IF EXISTS aldeem_purchase_buttons ON public.erp_purchase_documents;
CREATE TRIGGER aldeem_purchase_buttons BEFORE INSERT OR UPDATE OF payload ON public.erp_purchase_documents
  FOR EACH ROW EXECUTE FUNCTION aldeem_purchase_private.guard();

-- What the purchase screen may offer the signed-in person on one purchase page; the guard above decides the same
CREATE OR REPLACE FUNCTION public.aldeem_purchase_scope(p_cafe uuid, p_section text) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO ''
AS $$
DECLARE owner boolean;
BEGIN
  IF auth.uid() IS NULL OR NOT EXISTS (SELECT FROM public.cafes WHERE id = p_cafe AND slug = 'khayal-aldeem')
     OR p_section NOT IN ('purchase-invoices', 'purchase-orders', 'purchase-requests')
     OR NOT employee_access_private.allows(p_cafe, 'purchases.read', false) THEN
    RAISE EXCEPTION 'لا تملك صلاحية المشتريات' USING ERRCODE = '42501';
  END IF;
  owner := brand_finance_private.role_for(p_cafe) = 'owner';
  RETURN jsonb_build_object(
    'price', p_section <> 'purchase-requests' AND (owner OR aldeem_pack_private.ticked(p_cafe, p_section, 'price')),
    'warehouse', owner OR aldeem_pack_private.ticked(p_cafe, p_section, 'warehouse'),
    'item', owner OR aldeem_pack_private.ticked(p_cafe, p_section, 'item'),
    'warehouses', to_jsonb(aldeem_purchase_private.branch_warehouses(p_cafe)));
END $$;
REVOKE ALL ON FUNCTION public.aldeem_purchase_scope(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.aldeem_purchase_scope(uuid, text) TO authenticated;
CREATE OR REPLACE FUNCTION aldeem_people_private.page_matrix() RETURNS TABLE(section text, action text, kind text, a text, b text) LANGUAGE sql IMMUTABLE SET search_path TO ''
AS $$ VALUES
('overview','view','key','reports.read',NULL),
('overview','view','erp','reports','read'),
('sales-invoices','view','key','sales.read',NULL),
('sales-invoices','create','key','sales.create',NULL),
('sales-invoices','update','key','sales.update',NULL),
('sales-invoices','pay','key','sales.pay',NULL),
('sales-invoices','delete','key','sales.delete',NULL),
('sales-quotes','view','key','sales.read',NULL),
('sales-quotes','create','key','sales.create',NULL),
('sales-quotes','update','key','sales.update',NULL),
('sales-returns','view','key','sales.read',NULL),
('sales-returns','return','key','sales.return',NULL),
('purchase-invoices','view','key','purchases.read',NULL),
('purchase-invoices','view','key','suppliers.read',NULL),
('purchase-invoices','view','erp','purchases','read'),
('purchase-invoices','create','key','purchases.create',NULL),
('purchase-invoices','create','erp','purchases','create'),
('purchase-invoices','update','key','purchases.update',NULL),
('purchase-invoices','update','erp','purchases','update'),
('purchase-invoices','delete','key','purchases.delete',NULL),
('purchase-invoices','delete','erp','purchases','delete'),
('purchase-invoices','approve','key','purchases.approve',NULL),
('purchase-invoices','approve','erp','purchases','approve'),
('purchase-invoices','warehouse','page',NULL,NULL),
('purchase-invoices','item','key','inventory.create',NULL),
('purchase-invoices','item','erp','inventory','create'),
('purchase-invoices','price','page',NULL,NULL),
('purchase-requests','view','key','purchases.read',NULL),
('purchase-requests','view','key','suppliers.read',NULL),
('purchase-requests','view','erp','purchases','read'),
('purchase-requests','create','key','purchases.create',NULL),
('purchase-requests','create','erp','purchases','create'),
('purchase-requests','update','key','purchases.update',NULL),
('purchase-requests','update','erp','purchases','update'),
('purchase-requests','delete','key','purchases.delete',NULL),
('purchase-requests','delete','erp','purchases','delete'),
('purchase-requests','approve','key','purchases.approve',NULL),
('purchase-requests','approve','erp','purchases','approve'),
('purchase-requests','warehouse','page',NULL,NULL),
('purchase-requests','item','key','inventory.create',NULL),
('purchase-requests','item','erp','inventory','create'),
('purchase-orders','view','key','purchases.read',NULL),
('purchase-orders','view','key','suppliers.read',NULL),
('purchase-orders','view','erp','purchases','read'),
('purchase-orders','create','key','purchases.create',NULL),
('purchase-orders','create','erp','purchases','create'),
('purchase-orders','update','key','purchases.update',NULL),
('purchase-orders','update','erp','purchases','update'),
('purchase-orders','delete','key','purchases.delete',NULL),
('purchase-orders','delete','erp','purchases','delete'),
('purchase-orders','approve','key','purchases.approve',NULL),
('purchase-orders','approve','erp','purchases','approve'),
('purchase-orders','warehouse','page',NULL,NULL),
('purchase-orders','item','key','inventory.create',NULL),
('purchase-orders','item','erp','inventory','create'),
('purchase-orders','price','page',NULL,NULL),
('suppliers-directory','view','key','suppliers.read',NULL),
('suppliers-directory','view','key','purchases.read',NULL),
('suppliers-directory','view','erp','purchases','read'),
('suppliers-directory','create','key','suppliers.create',NULL),
('suppliers-directory','update','key','suppliers.update',NULL),
('suppliers-directory','delete','key','suppliers.delete',NULL),
('suppliers-directory','pay','key','suppliers.pay',NULL),
('discounts-management','view','page',NULL,NULL),
('discounts-management','create','page',NULL,NULL),
('discounts-management','update','page',NULL,NULL),
('discounts-management','delete','page',NULL,NULL),
('discounts-management','approve','page',NULL,NULL),
('purchase-returns','view','key','purchases.read',NULL),
('purchase-returns','view','erp','purchases','read'),
('purchase-returns','return','key','purchases.return',NULL),
('pos-main-settings','view','key','pos.read',NULL),
('pos-main-settings','update','page',NULL,NULL),
('branch-pos-management','view','key','pos.read',NULL),
('branch-pos-management','view','key','shifts.read',NULL),
('branch-pos-management','create','key','pos.create',NULL),
('branch-pos-management','create','key','shifts.create',NULL),
('branch-pos-management','update','key','shifts.update',NULL),
('branch-pos-management','approve','key','shifts.approve',NULL),
('pos-active-shifts','view','key','pos.read',NULL),
('pos-active-shifts','view','key','shifts.read',NULL),
('pos-active-shifts','create','key','pos.create',NULL),
('pos-active-shifts','create','key','shifts.create',NULL),
('pos-active-shifts','update','key','shifts.update',NULL),
('pos-active-shifts','approve','key','shifts.approve',NULL),
('pos-price-management','view','key','pos.read',NULL),
('pos-price-management','update','page',NULL,NULL),
('inventory-products','view','key','inventory.read',NULL),
('inventory-products','view','erp','inventory','read'),
('inventory-products','create','key','inventory.create',NULL),
('inventory-products','create','erp','inventory','create'),
('inventory-products','update','key','inventory.update',NULL),
('inventory-products','update','erp','inventory','update'),
('inventory-products','delete','key','inventory.delete',NULL),
('inventory-products','delete','erp','inventory','delete'),
('inventory-products','import','key','inventory.create',NULL),
('inventory-products','import','erp','inventory','create'),
('inventory-warehouses','view','key','inventory.read',NULL),
('inventory-warehouses','view','erp','inventory','read'),
('inventory-transfers','view','key','inventory.read',NULL),
('inventory-transfers','view','erp','inventory','read'),
('inventory-transfers','create','key','inventory.create',NULL),
('inventory-transfers','update','key','inventory.update',NULL),
('inventory-transfers','approve','key','inventory.approve',NULL),
('inventory-disposal-orders','view','key','inventory.read',NULL),
('inventory-disposal-orders','view','erp','inventory','read'),
('inventory-disposal-orders','create','key','inventory.create',NULL),
('inventory-disposal-orders','create','erp','inventory','create'),
('inventory-disposal-orders','approve','key','inventory.approve',NULL),
('inventory-disposal-orders','approve','erp','inventory','approve'),
('producer-receiving','view','page',NULL,NULL),
('producer-receiving','create','page',NULL,NULL),
('producer-sales','view','key','sales.read',NULL),
('producer-sales','create','page',NULL,NULL),
('producer-returns','view','key','sales.read',NULL),
('producer-returns','return','page',NULL,NULL),
('producer-settlements','view','key','sales.read',NULL),
('producer-settlements','approve','page',NULL,NULL),
('producer-settlements','pay','page',NULL,NULL),
('producer-accounts','view','key','sales.read',NULL),
('producer-accounts','create','page',NULL,NULL),
('producer-accounts','update','page',NULL,NULL),
('franchise-partners','view','key','sales.read',NULL),
('franchise-partners','create','page',NULL,NULL),
('franchise-partners','update','page',NULL,NULL),
('franchise-products','view','key','sales.read',NULL),
('franchise-products','create','page',NULL,NULL),
('franchise-products','update','page',NULL,NULL),
('franchise-agreements','view','key','sales.read',NULL),
('franchise-agreements','create','page',NULL,NULL),
('franchise-agreements','update','page',NULL,NULL),
('franchise-settlements','view','key','sales.read',NULL),
('franchise-settlements','pay','page',NULL,NULL),
('workshop-product-order','view','key','inventory.read',NULL),
('workshop-product-order','view','erp','inventory','read'),
('workshop-product-order','create','key','inventory.create',NULL),
('workshop-branch-requests','view','key','inventory.read',NULL),
('workshop-branch-requests','view','erp','inventory','read'),
('workshop-branch-requests','approve','key','inventory.approve',NULL),
('workshop-branch-requests','update','key','inventory.update',NULL),
('workshop-deliveries','view','key','inventory.read',NULL),
('workshop-deliveries','view','erp','inventory','read'),
('workshop-deliveries','update','key','inventory.update',NULL),
('customer-management','view','key','loyalty.read',NULL),
('customer-management','view','erp','customers','read'),
('customer-management','create','erp','customers','create'),
('customer-management','update','erp','customers','update'),
('customer-balances','view','key','loyalty.read',NULL),
('customer-balances','view','erp','customers','read'),
('customer-points','view','key','loyalty.read',NULL),
('customer-points','create','key','loyalty.stamp',NULL),
('customer-points','create','key','loyalty.redeem',NULL),
('customer-points','update','page',NULL,NULL),
('manufacturing-monitor','view','key','inventory.read',NULL),
('manufacturing-monitor','view','erp','manufacturing','read'),
('manufacturing-monitor','create','erp','manufacturing','create'),
('manufacturing-monitor','update','erp','manufacturing','update'),
('manufacturing-operations','view','key','inventory.read',NULL),
('manufacturing-operations','view','erp','manufacturing','read'),
('manufacturing-operations','create','erp','manufacturing','create'),
('manufacturing-operations','update','erp','manufacturing','update'),
('manufacturing-quality','view','key','inventory.read',NULL),
('manufacturing-quality','view','erp','manufacturing','read'),
('manufacturing-quality','create','erp','manufacturing','create'),
('manufacturing-quality','update','erp','manufacturing','update'),
('manufacturing-quality','approve','page',NULL,NULL),
('manufacturing-quality-reports','view','key','inventory.read',NULL),
('manufacturing-quality-reports','view','erp','manufacturing','read'),
('manufacturing-batches','view','key','inventory.read',NULL),
('manufacturing-batches','view','erp','manufacturing','read'),
('finance-warehouse-report','view','key','inventory.read',NULL),
('finance-warehouse-report','view','key','reports.read',NULL),
('finance-warehouse-report','view','erp','inventory','read'),
('finance-warehouse-report','view','erp','reports','read'),
('finance-treasuries','view','key','finance.read',NULL),
('finance-treasuries','view','erp','finance','read'),
('finance-treasuries','create','key','finance.create',NULL),
('finance-treasuries','create','erp','finance','create'),
('finance-treasuries','approve','key','finance.approve',NULL),
('finance-treasuries','approve','erp','finance','approve'),
('finance-journal','view','key','accounting.read',NULL),
('finance-journal','view','erp','accounting','read'),
('finance-journal','create','key','accounting.create',NULL),
('finance-journal','create','erp','accounting','create'),
('finance-journal','update','key','accounting.update',NULL),
('finance-journal','update','erp','accounting','update'),
('finance-journal','delete','key','accounting.delete',NULL),
('finance-journal','delete','erp','accounting','delete'),
('finance-journal','approve','key','accounting.approve',NULL),
('finance-journal','approve','erp','accounting','approve'),
('finance-reports','view','key','accounting.read',NULL),
('finance-reports','view','key','reports.read',NULL),
('finance-reports','view','erp','accounting','read'),
('finance-reports','view','erp','reports','read'),
('finance-disbursements','view','key','finance.read',NULL),
('finance-disbursements','view','erp','finance','read'),
('finance-disbursements','create','key','finance.create',NULL),
('finance-disbursements','create','erp','finance','create'),
('finance-disbursements','update','key','finance.update',NULL),
('finance-disbursements','update','erp','finance','update'),
('finance-disbursements','delete','key','finance.delete',NULL),
('finance-disbursements','delete','erp','finance','delete'),
('finance-disbursements','approve','key','finance.approve',NULL),
('finance-disbursements','approve','erp','finance','approve'),
('finance-receipts','view','key','finance.read',NULL),
('finance-receipts','view','erp','finance','read'),
('finance-receipts','create','key','finance.create',NULL),
('finance-receipts','create','erp','finance','create'),
('finance-receipts','update','key','finance.update',NULL),
('finance-receipts','update','erp','finance','update'),
('finance-receipts','delete','key','finance.delete',NULL),
('finance-receipts','delete','erp','finance','delete'),
('finance-receipts','approve','key','finance.approve',NULL),
('finance-receipts','approve','erp','finance','approve'),
('finance-chart-of-accounts','view','key','accounting.read',NULL),
('finance-chart-of-accounts','view','erp','accounting','read'),
('finance-chart-of-accounts','create','key','accounting.create',NULL),
('finance-chart-of-accounts','create','erp','accounting','create'),
('finance-chart-of-accounts','update','key','accounting.update',NULL),
('finance-chart-of-accounts','update','erp','accounting','update'),
('finance-chart-of-accounts','delete','key','accounting.delete',NULL),
('finance-chart-of-accounts','delete','erp','accounting','delete'),
('finance-cost-centers','view','key','accounting.read',NULL),
('finance-cost-centers','view','erp','accounting','read'),
('finance-cost-centers','create','key','accounting.create',NULL),
('finance-cost-centers','create','erp','accounting','create'),
('finance-cost-centers','update','key','accounting.update',NULL),
('finance-cost-centers','update','erp','accounting','update'),
('finance-cost-centers','delete','key','accounting.delete',NULL),
('finance-cost-centers','delete','erp','accounting','delete'),
('employee-management','view','erp','hr','read'),
('employee-management','create','erp','hr','create'),
('employee-management','update','erp','hr','update'),
('employee-management','update','erp','hr','files'),
('employee-management','delete','erp','hr','delete'),
('employee-departments','view','erp','organization','read'),
('employee-departments','create','erp','organization','create'),
('employee-departments','update','erp','organization','update'),
('employee-departments','delete','erp','organization','delete'),
('employee-designations','view','erp','organization','read'),
('employee-designations','create','erp','organization','create'),
('employee-designations','update','erp','organization','update'),
('employee-designations','delete','erp','organization','delete'),
('employee-types','view','erp','organization','read'),
('employee-types','create','erp','organization','create'),
('employee-types','update','erp','organization','update'),
('employee-types','delete','erp','organization','delete'),
('employee-organization','view','erp','organization','read'),
('employee-schedules','view','erp','attendance','read'),
('employee-schedules','create','erp','attendance','create'),
('employee-schedules','update','erp','attendance','update'),
('employee-schedules','approve','erp','attendance','approve'),
('employee-payroll','view','erp','payroll','read'),
('employee-payroll','create','erp','payroll','create'),
('employee-payroll','update','erp','payroll','update'),
('employee-payroll','approve','erp','payroll','approve'),
('branch-management','view','erp','branches','read'),
('branch-management','create','erp','branches','create'),
('branch-management','update','erp','branches','update'),
('branch-management','delete','erp','branches','delete'),
('employee-roles','view','page',NULL,NULL),
('employee-roles','create','page',NULL,NULL),
('employee-roles','update','page',NULL,NULL),
('employee-roles','delete','page',NULL,NULL)
$$;
COMMIT;
