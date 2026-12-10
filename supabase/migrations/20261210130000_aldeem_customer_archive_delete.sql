-- Aldeem customers can be archived, restored and deleted from «إدارة العملاء»
-- archive and restore need «تعديل» on the page (there is no separate archive tick), delete needs the new «حذف» tick
-- an archived customer is hidden from the cashier, the invoice and quote pickers and the customer lookups, and keeps his history
-- delete removes only a customer with no documents, payments, points, drafts, quotes or other history; anything else is refused
-- with a message that suggests archiving
BEGIN;
SET LOCAL lock_timeout='2s';
SET LOCAL statement_timeout='30s';

CREATE OR REPLACE FUNCTION aldeem_people_private.page_matrix()
 RETURNS TABLE(section text, action text, kind text, a text, b text)
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$ VALUES
('manufacturing-food-safety','view','page',NULL,NULL),
('manufacturing-food-safety','create','page',NULL,NULL),
('manufacturing-food-safety','approve','page',NULL,NULL),
('design-product-images','view','page',NULL,NULL),
('design-product-images','update','page',NULL,NULL),
('design-print-templates','view','page',NULL,NULL),
('design-print-templates','create','page',NULL,NULL),
('design-print-templates','update','page',NULL,NULL),
('design-print-templates','delete','page',NULL,NULL),
('design-print-labels','view','page',NULL,NULL),
('overview','view','key','reports.read',NULL),
('overview','view','erp','reports','read'),
('config-sales-invoices','view','page',NULL,NULL),
('config-sales-invoices','update','page',NULL,NULL),
('config-price-lists','view','key','inventory.read',NULL),
('config-price-lists','view','erp','inventory','read'),
('config-price-lists','update','page',NULL,NULL),
('config-inventory','view','key','inventory.read',NULL),
('config-inventory','view','erp','inventory','read'),
('config-inventory','update','key','inventory.settings',NULL),
('config-barcodes','view','key','inventory.read',NULL),
('config-barcodes','view','erp','inventory','read'),
('config-barcodes','update','key','inventory.settings',NULL),
('config-units','view','key','inventory.read',NULL),
('config-units','view','erp','inventory','read'),
('config-units','create','key','inventory.settings',NULL),
('config-units','update','key','inventory.settings',NULL),
('config-units','delete','key','inventory.settings',NULL),
('config-categories','view','key','inventory.read',NULL),
('config-categories','view','erp','inventory','read'),
('config-categories','create','key','inventory.settings',NULL),
('config-categories','update','key','inventory.settings',NULL),
('config-categories','delete','key','inventory.settings',NULL),
('config-brands','view','key','inventory.read',NULL),
('config-brands','view','erp','inventory','read'),
('config-brands','create','key','inventory.settings',NULL),
('config-brands','update','key','inventory.settings',NULL),
('config-brands','delete','key','inventory.settings',NULL),
('config-employee-warehouses','view','key','inventory.read',NULL),
('config-employee-warehouses','view','erp','inventory','read'),
('config-employee-warehouses','update','key','inventory.settings',NULL),
('config-accounting','view','key','accounting.read',NULL),
('config-accounting','view','erp','accounting','read'),
('config-accounting','update','page',NULL,NULL),
('config-accounting','approve','page',NULL,NULL),
('config-finance','view','key','finance.read',NULL),
('config-finance','view','erp','finance','read'),
('config-finance','create','key','finance.settings',NULL),
('config-finance','update','key','finance.settings',NULL),
('config-finance','delete','key','finance.settings',NULL),
('config-payments','view','page',NULL,NULL),
('config-payments','update','page',NULL,NULL),
('config-taxes','view','page',NULL,NULL),
('config-taxes','update','page',NULL,NULL),
('config-numbering','view','page',NULL,NULL),
('config-numbering','update','page',NULL,NULL),
('config-employees','view','page',NULL,NULL),
('config-employees','create','page',NULL,NULL),
('config-employees','update','page',NULL,NULL),
('config-employees','delete','page',NULL,NULL),
('config-attendance','view','page',NULL,NULL),
('config-attendance','update','page',NULL,NULL),
('config-payroll','view','page',NULL,NULL),
('config-payroll','update','page',NULL,NULL),
('config-branches','view','page',NULL,NULL),
('config-branches','update','page',NULL,NULL),
('config-employee-tasks','view','page',NULL,NULL),
('config-employee-tasks','create','page',NULL,NULL),
('config-employee-tasks','update','page',NULL,NULL),
('config-employee-tasks','delete','page',NULL,NULL),
('config-commissions','view','page',NULL,NULL),
('config-commissions','create','page',NULL,NULL),
('config-commissions','update','page',NULL,NULL),
('config-commissions','delete','page',NULL,NULL),
('config-commissions','approve','page',NULL,NULL),
('config-payroll-templates','view','page',NULL,NULL),
('config-payroll-templates','create','page',NULL,NULL),
('config-payroll-templates','update','page',NULL,NULL),
('config-payroll-templates','delete','page',NULL,NULL),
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
('purchase-invoices','create','key','purchases.credit',NULL),
('purchase-invoices','create','erp','purchases','create'),
('purchase-invoices','update','key','purchases.update',NULL),
('purchase-invoices','update','erp','purchases','update'),
('purchase-invoices','delete','key','purchases.delete',NULL),
('purchase-invoices','delete','erp','purchases','delete'),
('purchase-invoices','approve','key','purchases.approve',NULL),
('purchase-invoices','approve','key','purchases.credit',NULL),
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
('producer-receiving','approve','page',NULL,NULL),
('producer-sales','view','key','sales.read',NULL),
('producer-returns','view','key','sales.read',NULL),
('producer-returns','return','page',NULL,NULL),
('producer-settlements','view','key','sales.read',NULL),
('producer-settlements','approve','page',NULL,NULL),
('producer-settlements','pay','page',NULL,NULL),
('producer-accounts','view','key','sales.read',NULL),
('producer-accounts','create','page',NULL,NULL),
('producer-accounts','update','page',NULL,NULL),
('producer-accounts','delete','page',NULL,NULL),
('franchise-partners','view','key','sales.read',NULL),
('franchise-partners','create','page',NULL,NULL),
('franchise-partners','update','page',NULL,NULL),
('franchise-products','view','key','sales.read',NULL),
('franchise-products','create','page',NULL,NULL),
('franchise-products','update','page',NULL,NULL),
('franchise-agreements','view','key','sales.read',NULL),
('franchise-agreements','create','page',NULL,NULL),
('franchise-agreements','update','page',NULL,NULL),
('franchise-partners','delete','page',NULL,NULL),
('franchise-products','delete','page',NULL,NULL),
('franchise-agreements','delete','page',NULL,NULL),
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
('workshop-courier','view','key','inventory.read',NULL),
('workshop-courier','view','erp','inventory','read'),
('workshop-courier','update','page',NULL,NULL),
('customer-management','view','key','loyalty.read',NULL),
('customer-management','view','erp','customers','read'),
('customer-management','create','erp','customers','create'),
('customer-management','update','erp','customers','update'),
('customer-management','delete','erp','customers','delete'),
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
('manufacturing-operations','approve','erp','manufacturing','approve'),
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
('finance-treasuries','update','key','finance.update',NULL),
('finance-treasuries','update','erp','finance','update'),
('finance-treasuries','delete','key','finance.delete',NULL),
('finance-treasuries','delete','erp','finance','delete'),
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
('employee-departments','update','erp','organization','approve'),
('employee-departments','delete','erp','organization','delete'),
('employee-designations','view','erp','organization','read'),
('employee-designations','create','erp','organization','create'),
('employee-designations','update','erp','organization','update'),
('employee-designations','update','erp','organization','approve'),
('employee-designations','delete','erp','organization','delete'),
('employee-types','view','erp','organization','read'),
('employee-types','create','erp','organization','create'),
('employee-types','update','erp','organization','update'),
('employee-types','update','erp','organization','approve'),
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
$function$;
REVOKE ALL ON FUNCTION aldeem_people_private.page_matrix() FROM PUBLIC, anon, authenticated, service_role;

-- Roles that hold every button of the customer pages also hold the new delete tick, as their definition says
UPDATE aldeem_people_private.job_roles SET page_actions = jsonb_set(page_actions, '{customer-management}', (page_actions->'customer-management') || '["delete"]'::jsonb)
WHERE cafe_id = 'd027657c-c109-4b4f-9c89-53f8f652c28c' AND seed_key IN ('general-manager', 'branch-manager', 'customer-care')
  AND jsonb_typeof(page_actions->'customer-management') = 'array' AND page_actions->'customer-management' ? 'update' AND NOT page_actions->'customer-management' ? 'delete';

CREATE SCHEMA IF NOT EXISTS aldeem_customer_private;
REVOKE ALL ON SCHEMA aldeem_customer_private FROM PUBLIC, anon, authenticated;

-- The reason a customer cannot be deleted, or NULL when he holds no record anywhere
CREATE OR REPLACE FUNCTION aldeem_customer_private.blocker(c uuid, p uuid) RETURNS text
LANGUAGE sql STABLE SET search_path TO '' AS $$
  WITH party AS (SELECT phone FROM public.bf_parties WHERE cafe_id = c AND id = p)
  SELECT CASE
    WHEN EXISTS (SELECT 1 FROM public.bf_documents d WHERE d.cafe_id = c AND d.party_id = p)
      OR EXISTS (SELECT 1 FROM public.bf_credit_notes x WHERE x.cafe_id = c AND x.party_id = p)
      THEN 'للعميل فواتير أو مستندات مسجلة فلا يحذف ويمكن أرشفته'
    WHEN EXISTS (SELECT 1 FROM public.bf_journal j WHERE j.cafe_id = c AND j.party_id = p)
      OR EXISTS (SELECT 1 FROM public.bf_customer_credit_events x WHERE x.cafe_id = c AND x.party_id = p)
      OR EXISTS (SELECT 1 FROM public.erp_finance_vouchers x WHERE x.cafe_id = c AND x.party_id = p)
      OR EXISTS (SELECT 1 FROM public.erp_cheques x WHERE x.cafe_id = c AND x.party_id = p)
      OR EXISTS (SELECT 1 FROM public.erp_credit_charges x WHERE x.cafe_id = c AND x.customer_id = p)
      OR EXISTS (SELECT 1 FROM public.erp_credit_usages x WHERE x.cafe_id = c AND x.customer_id = p)
      OR EXISTS (SELECT 1 FROM public.bf_cash_handovers x WHERE x.cafe_id = c AND x.party_id = p)
      OR EXISTS (SELECT 1 FROM public.bf_cash_handover_parties x WHERE x.cafe_id = c AND x.party_id = p)
      OR EXISTS (SELECT 1 FROM public.bf_shift_cash_employee_accounts x WHERE x.cafe_id = c AND x.party_id = p)
      THEN 'للعميل قيود أو مديونية أو دفعات مسجلة فلا يحذف ويمكن أرشفته'
    WHEN EXISTS (SELECT 1 FROM party, public.erp_points_ledger l WHERE l.cafe_id = c AND party.phone IS NOT NULL AND l.phone = brand_phone_private.normalize(c, party.phone))
      THEN 'للعميل نقاط ولاء مسجلة فلا يحذف ويمكن أرشفته'
    WHEN EXISTS (SELECT 1 FROM public.bf_invoice_drafts d WHERE d.cafe_id = c AND d.payload#>>'{invoice,partyId}' = p::text)
      OR EXISTS (SELECT 1 FROM public.bf_quotes q WHERE q.cafe_id = c AND q.payload#>>'{document,invoice,partyId}' = p::text)
      THEN 'للعميل مسودات فواتير أو عروض أسعار فلا يحذف ويمكن أرشفته'
    WHEN EXISTS (SELECT 1 FROM public.erp_inventory_documents x WHERE x.cafe_id = c AND x.party_id = p)
      OR EXISTS (SELECT 1 FROM public.erp_lab_orders x WHERE x.cafe_id = c AND x.customer_id = p)
      OR EXISTS (SELECT 1 FROM public.erp_bookings x WHERE x.cafe_id = c AND x.customer_id = p)
      OR EXISTS (SELECT 1 FROM public.erp_work_orders x WHERE x.cafe_id = c AND x.customer_id = p)
      OR EXISTS (SELECT 1 FROM public.erp_contracting_documents x WHERE x.cafe_id = c AND x.customer_id = p)
      OR EXISTS (SELECT 1 FROM public.erp_customer_portal_events x WHERE x.cafe_id = c AND x.customer_id = p)
      OR EXISTS (SELECT 1 FROM public.aldeem_pos_message_attempts x WHERE x.cafe_id = c AND x.customer_id = p)
      OR EXISTS (SELECT 1 FROM aldeem_franchise_private.records x WHERE x.cafe_id = c AND x.party_id = p)
      THEN 'للعميل سجل تعاملات في النظام فلا يحذف ويمكن أرشفته'
  END;
$$;
REVOKE ALL ON FUNCTION aldeem_customer_private.blocker(uuid, uuid) FROM PUBLIC, anon, authenticated;

-- Archive, restore or delete one customer
CREATE OR REPLACE FUNCTION public.aldeem_customer_manage(p_action text, p_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE c uuid := aldeem_people_private.cafe(); v public.bf_parties; why text;
BEGIN
  IF auth.uid() IS NULL OR p_id IS NULL OR p_action IS NULL OR p_action NOT IN ('archive', 'restore', 'delete') THEN RAISE EXCEPTION 'طلب غير صالح' USING ERRCODE = '22023'; END IF;
  IF NOT aldeem_pack_private.ticked(c, 'customer-management', CASE WHEN p_action = 'delete' THEN 'delete' ELSE 'update' END) THEN
    RAISE EXCEPTION '%', CASE p_action WHEN 'delete' THEN 'لا تملك صلاحية حذف العملاء' WHEN 'archive' THEN 'لا تملك صلاحية أرشفة العملاء' ELSE 'لا تملك صلاحية استعادة العملاء' END USING ERRCODE = '42501';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(c::text, 60412));
  SELECT * INTO v FROM public.bf_parties WHERE cafe_id = c AND id = p_id AND kind = 'customer' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'العميل غير موجود أو حُذف' USING ERRCODE = '22023'; END IF;
  IF p_action = 'delete' THEN
    why := aldeem_customer_private.blocker(c, p_id);
    IF why IS NOT NULL THEN RAISE EXCEPTION '%', why USING ERRCODE = '22023'; END IF;
    BEGIN
      DELETE FROM aldeem_pos_private.customer_group_links WHERE cafe_id = c AND party_id = p_id;
      DELETE FROM public.erp_customer_form_entries WHERE cafe_id = c AND record_id = p_id;
      DELETE FROM public.bf_parties WHERE cafe_id = c AND id = p_id;
    EXCEPTION WHEN foreign_key_violation THEN
      RAISE EXCEPTION 'للعميل سجلات مرتبطة في النظام فلا يحذف ويمكن أرشفته' USING ERRCODE = '22023';
    END;
  ELSIF p_action = 'archive' THEN
    IF NOT v.active AND coalesce(v.details->>'archived', '') = 'true' THEN RAISE EXCEPTION 'العميل مؤرشف بالفعل' USING ERRCODE = '22023'; END IF;
    UPDATE public.bf_parties SET active = false, details = coalesce(details, '{}'::jsonb) || jsonb_build_object('archived', 'true', 'archivedAt', now()::text, 'archivedBy', auth.uid()::text)
    WHERE cafe_id = c AND id = p_id;
  ELSE
    IF v.active THEN RAISE EXCEPTION 'العميل غير مؤرشف' USING ERRCODE = '22023'; END IF;
    UPDATE public.bf_parties SET active = true, details = coalesce(details, '{}'::jsonb) - 'archived' - 'archivedAt' - 'archivedBy' WHERE cafe_id = c AND id = p_id;
  END IF;
  INSERT INTO public.audit_logs (actor_id, cafe_id, action, entity_table, entity_id, old_data, new_data)
    VALUES (auth.uid(), c, 'aldeem_customer_' || p_action, 'bf_parties', p_id, jsonb_build_object('name', v.name, 'phone', v.phone, 'active', v.active), jsonb_build_object('action', p_action));
  RETURN jsonb_build_object('id', p_id, 'action', p_action);
END $$;
REVOKE ALL ON FUNCTION public.aldeem_customer_manage(text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.aldeem_customer_manage(text, uuid) TO authenticated;

-- The customers page register: active or archived customers, a page at a time, with the counts of both and whether each shown
-- customer can be deleted; «عرض» on «إدارة العملاء» opens it
CREATE OR REPLACE FUNCTION public.aldeem_customer_directory(p_query text, p_archived boolean, p_offset integer DEFAULT 0, p_limit integer DEFAULT 20) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO '' AS $$
DECLARE c uuid := aldeem_people_private.cafe(); term text; arch boolean := coalesce(p_archived, false);
BEGIN
  IF auth.uid() IS NULL OR NOT aldeem_pack_private.ticked(c, 'customer-management', 'view') THEN RAISE EXCEPTION 'لا تملك صلاحية عرض العملاء' USING ERRCODE = '42501'; END IF;
  IF length(coalesce(p_query, '')) > 100 OR p_offset IS NULL OR p_offset NOT BETWEEN 0 AND 1000000 OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 500 THEN RAISE EXCEPTION 'راجع بيانات البحث' USING ERRCODE = '22023'; END IF;
  term := '%' || replace(replace(replace(btrim(coalesce(p_query, '')), E'\\', E'\\\\'), '%', E'\\%'), '_', E'\\_') || '%';
  RETURN jsonb_build_object(
    'rows', coalesce((SELECT jsonb_agg(row ORDER BY row->>'name', row->>'id') FROM (
      SELECT jsonb_build_object('id', p.id, 'name', p.name, 'kind', p.kind, 'phone', p.phone, 'email', p.email, 'tax_number', p.tax_number, 'active', p.active, 'balance', 0,
        'details', coalesce(p.details, '{}'::jsonb) || CASE WHEN profile.id IS NOT NULL THEN jsonb_build_object('customerCode', profile.code, 'customerBarcode', coalesce(profile.payload->>'barcode', '')) ELSE '{}'::jsonb END,
        'archived', NOT p.active, 'archivedAt', p.details->>'archivedAt',
        'deletable', CASE WHEN p_limit <= 50 THEN aldeem_customer_private.blocker(c, p.id) IS NULL END) row
      FROM public.bf_parties p LEFT JOIN public.erp_customer_profiles profile ON profile.cafe_id = p.cafe_id AND profile.id = p.id
      WHERE p.cafe_id = c AND p.kind = 'customer' AND p.active = NOT arch
        AND (btrim(coalesce(p_query, '')) = '' OR p.name ILIKE term OR p.phone ILIKE term OR profile.code ILIKE term OR profile.payload->>'barcode' ILIKE term
          OR p.details->>'customerCode' ILIKE term OR p.details->>'customerBarcode' ILIKE term OR p.id::text = btrim(p_query))
      ORDER BY p.name, p.id OFFSET p_offset LIMIT p_limit) x), '[]'::jsonb),
    'total', (SELECT count(*) FROM public.bf_parties WHERE cafe_id = c AND kind = 'customer' AND active),
    'archivedTotal', (SELECT count(*) FROM public.bf_parties WHERE cafe_id = c AND kind = 'customer' AND NOT active));
END $$;
REVOKE ALL ON FUNCTION public.aldeem_customer_directory(text, boolean, integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.aldeem_customer_directory(text, boolean, integer, integer) TO authenticated;

CREATE OR REPLACE FUNCTION public.aldeem_customer_save(p_payload jsonb, p_request uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE c uuid := aldeem_people_private.cafe(); editing boolean := nullif(p_payload->>'id', '') IS NOT NULL; result jsonb; kept jsonb;
BEGIN
  IF auth.uid() IS NULL OR c IS NULL OR p_request IS NULL OR jsonb_typeof(p_payload) IS DISTINCT FROM 'object' OR octet_length(p_payload::text) > 20000 THEN RAISE EXCEPTION 'طلب غير صالح'; END IF;
  IF coalesce(nullif(p_payload->>'kind', ''), 'customer') <> 'customer' THEN RAISE EXCEPTION 'هذا الحفظ للعملاء فقط'; END IF;
  IF NOT aldeem_pack_private.ticked(c, 'customer-management', CASE WHEN editing THEN 'update' ELSE 'create' END)
    THEN RAISE EXCEPTION 'لا تملك صلاحية % العملاء', CASE WHEN editing THEN 'تعديل' ELSE 'إضافة' END USING ERRCODE = '42501'; END IF;
  PERFORM set_config('aldeem.customer_grant', c::text, true);
  -- An archived customer stays archived when his data is corrected: the form sends no archive state and the save replaces details
  IF editing THEN
    SELECT jsonb_build_object('archived', details->'archived', 'archivedAt', details->'archivedAt', 'archivedBy', details->'archivedBy') INTO kept
    FROM public.bf_parties WHERE cafe_id = c AND id = nullif(p_payload->>'id', '')::uuid AND kind = 'customer' AND coalesce(details->>'archived', '') = 'true';
  END IF;
  result := employee_access_private.original_brand_finance_execute(c, 'party', p_payload || jsonb_build_object('kind', 'customer'), p_request);
  IF kept IS NOT NULL AND NOT coalesce((result->>'duplicate')::boolean, false) THEN
    UPDATE public.bf_parties SET active = false, details = coalesce(details, '{}'::jsonb) || jsonb_strip_nulls(kept) WHERE cafe_id = c AND id = nullif(p_payload->>'id', '')::uuid AND kind = 'customer';
  END IF;
  PERFORM set_config('aldeem.customer_grant', '', true);
  RETURN result;
END $function$;

CREATE OR REPLACE FUNCTION public.aldeem_pos_add_customer(p_cafe uuid, p_point uuid, p_name text, p_phone text, p_request uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE c uuid := p_cafe; p aldeem_pos_private.points; v_name text := btrim(coalesce(p_name, '')); v_phone text := btrim(coalesce(p_phone, '')); found_id uuid;
  before_context text := current_setting('aldeem.pos_context', true);
BEGIN
  PERFORM aldeem_pos_private.role_for(c);
  p := aldeem_pos_private.point(c, p_point); PERFORM aldeem_pos_private.enter(c, p.id);
  IF NOT aldeem_pos_private.seller_has(aldeem_pos_private.my_seller(c), 'إضافة عملاء نقديين') THEN RAISE EXCEPTION 'إضافة العملاء من الكاشير غير مسموحة لك في تعريف البائع' USING ERRCODE = '42501'; END IF;
  IF p_request IS NULL OR length(v_name) NOT BETWEEN 2 AND 150 OR public.normalize_customer_phone(v_phone) IS NULL OR NOT brand_phone_private.valid_mobile(public.normalize_customer_phone(v_phone)) THEN
    RAISE EXCEPTION 'أدخل اسم العميل ورقم جوال صحيحًا' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(c::text, 60412));
  SELECT id INTO found_id FROM public.bf_parties WHERE cafe_id = c AND kind = 'customer' AND (id = p_request OR public.normalize_customer_phone(bf_parties.phone) = public.normalize_customer_phone(v_phone)) ORDER BY (id = p_request) DESC, active DESC LIMIT 1;
  -- A mobile that belongs to an archived customer is not attached to a new sale: the customer is restored from «إدارة العملاء» first
  IF found_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.bf_parties WHERE cafe_id = c AND id = found_id AND NOT active AND coalesce(details->>'archived', '') = 'true') THEN
    RAISE EXCEPTION 'هذا الجوال لعميل مؤرشف استعده من صفحة إدارة العملاء أولا' USING ERRCODE = '22023';
  END IF;
  IF found_id IS NULL THEN
    INSERT INTO public.bf_parties (id, cafe_id, kind, name, phone, details) VALUES (p_request, c, 'customer', v_name, public.normalize_customer_phone(v_phone), '{"customerType":"cash"}'::jsonb) RETURNING id INTO found_id;
  END IF;
  PERFORM set_config('aldeem.pos_context', coalesce(before_context, ''), true);
  RETURN (SELECT to_jsonb(x) || jsonb_build_object('points', public.erp_points_balance(c, x.phone)) FROM (SELECT a.id, a.name, a.phone, a.kind, a.email, a.tax_number, a.active, 0 balance FROM public.bf_parties a WHERE a.cafe_id = c AND a.id = found_id) x);
END $function$;

COMMIT;
