-- Khayal Aldeem settings pages as employee ticks (2026-12-09)
-- Every page of «إعدادات أقسام النظام» becomes its own tick in the employee permission window and in the job roles:
-- view opens the page and update saves it, and the units, categories, brands and employee document types also take create and delete.
-- The ticks enter the page matrix (and so the employee's derived finance keys and ERP role), and every settings write and
-- settings read checks them for an Aldeem employee. The owner and a platform administrator in maintenance keep everything,
-- an administrator outside maintenance is refused, and every other brand keeps its checks unchanged.
BEGIN;

CREATE FUNCTION pg_temp.patch(p_fn regprocedure, p_anchor text, p_replacement text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE d text := pg_get_functiondef(p_fn); n int := (length(d) - length(replace(d, p_anchor, ''))) / length(p_anchor);
BEGIN
  IF n <> 1 THEN RAISE EXCEPTION 'anchor in % found % times: %', p_fn, n, left(p_anchor, 90); END IF;
  EXECUTE replace(d, p_anchor, p_replacement);
END $$;

-- 1. The page matrix rows. Views that read a finance domain carry its read key and ERP read; saves carry exactly the key
--    the write function checks, or no key («page») where Aldeem's own check below decides.
SELECT pg_temp.patch('aldeem_people_private.page_matrix()'::regprocedure,
  $p$('overview','view','erp','reports','read'),$p$,
  $p$('overview','view','erp','reports','read'),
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
('config-branches','update','page',NULL,NULL),$p$);

-- 2. Helpers
-- An Aldeem employee (not the owner side) holding one of these settings ticks
CREATE FUNCTION aldeem_people_private.settings_staff(c uuid, p_pages text[], p_action text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO ''
AS $$ SELECT c IS NOT DISTINCT FROM aldeem_people_private.cafe() AND brand_finance_private.role_for(c) IS DISTINCT FROM 'owner'
  AND aldeem_people_private.section_allowed(c, p_pages, ARRAY[p_action]) $$;

-- For Aldeem outside the owner side the tick decides: refuses without it and answers true, so the caller skips the owner or
-- manager check it replaces. The owner side and other brands answer false and keep their own checks
CREATE FUNCTION aldeem_people_private.settings_tick(c uuid, p_page text, p_action text) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO ''
AS $$
BEGIN
  IF c IS DISTINCT FROM aldeem_people_private.cafe() OR brand_finance_private.role_for(c) IS NOT DISTINCT FROM 'owner' THEN RETURN false; END IF;
  PERFORM aldeem_people_private.section_gate(c, ARRAY[p_page], ARRAY[p_action]);
  RETURN true;
END $$;

-- An Aldeem settings read without the page's view tick
CREATE FUNCTION aldeem_people_private.settings_refused(c uuid, p_page text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO ''
AS $$ SELECT c IS NOT DISTINCT FROM aldeem_people_private.cafe() AND brand_finance_private.role_for(c) IS DISTINCT FROM 'owner'
  AND NOT aldeem_people_private.section_allowed(c, ARRAY[p_page], ARRAY['view']) $$;

-- A sales policy save from the payment methods page: only the payment switches (cash, network, visa, transfer and credit sale)
-- differ from the stored policy. The tax keys the page always sends in their fixed form (every Aldeem sale is a 15% tax
-- invoice) count as unchanged. No stored policy, or any other difference, answers false
CREATE FUNCTION aldeem_people_private.policy_payments_only(c uuid, p jsonb) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO ''
AS $$ SELECT coalesce((SELECT CASE WHEN jsonb_typeof(p) IS DISTINCT FROM 'object' OR jsonb_typeof(x.policy) IS DISTINCT FROM 'object' THEN false
    ELSE p - ARRAY['cash','network','visa','transfer','credit','taxEnabled','taxName','taxRate'] = x.policy - ARRAY['cash','network','visa','transfer','credit','taxEnabled','taxName','taxRate']
      AND ((p->'taxEnabled' = x.policy->'taxEnabled' AND p->'taxName' = x.policy->'taxName' AND p->'taxRate' = x.policy->'taxRate')
        OR (p->'taxEnabled' = 'true'::jsonb AND p->'taxName' = to_jsonb('ضريبة القيمة المضافة'::text) AND p->'taxRate' = '15'::jsonb)) END
  FROM brand_finance_private.aldeem_sales_policies x WHERE x.cafe_id = c), false) $$;

-- A categories, brands or unit templates command: whether the caller holds its settings tick (NULL for any other command).
-- A unit template is also edited from the inventory settings page, so its update tick saves templates too
CREATE FUNCTION aldeem_people_private.inventory_catalog_ticked(c uuid, p_command jsonb) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO ''
AS $$
DECLARE op text := p_command->>'action'; i uuid := nullif(p_command->>'id', '')::uuid; k text; act text;
BEGIN
  IF op = 'catalog' THEN act := CASE WHEN i IS NULL THEN 'create' ELSE 'update' END;
  ELSIF op = 'delete' AND p_command#>>'{payload,entity}' = 'catalog' THEN act := 'delete';
  ELSE RETURN NULL; END IF;
  IF i IS NULL THEN k := p_command#>>'{payload,kind}';
  ELSE SELECT x.kind INTO k FROM public.erp_inventory_catalogs x WHERE x.cafe_id = c AND x.id = i; END IF;
  IF k IS NULL OR k NOT IN ('category', 'brand', 'unit_template') THEN RETURN NULL; END IF;
  RETURN aldeem_people_private.section_allowed(c, ARRAY[CASE k WHEN 'category' THEN 'config-categories' WHEN 'brand' THEN 'config-brands' ELSE 'config-units' END], ARRAY[act])
    OR (k = 'unit_template' AND act <> 'delete' AND aldeem_people_private.section_allowed(c, ARRAY['config-inventory'], ARRAY['update']));
END $$;

-- Inventory settings writes by an Aldeem employee: the inventory settings form is checked field by field against what is
-- stored (barcode fields need the barcodes tick, the rest the inventory settings tick), the employee default warehouses need
-- their own tick, and editing or deleting a category, brand or unit template needs that page's tick
CREATE FUNCTION aldeem_people_private.inventory_settings_gate(c uuid, p_command jsonb, p_stored jsonb) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO ''
AS $$
DECLARE a text := p_command->>'action'; p jsonb := CASE WHEN jsonb_typeof(p_command->'payload') = 'object' THEN p_command->'payload' ELSE '{}'::jsonb END;
  s jsonb := CASE WHEN jsonb_typeof(p_stored) = 'object' THEN p_stored ELSE '{}'::jsonb END; bar boolean; other boolean;
BEGIN
  IF c IS DISTINCT FROM aldeem_people_private.cafe() OR brand_finance_private.role_for(c) IS NOT DISTINCT FROM 'owner' THEN RETURN; END IF;
  IF a = 'employee_warehouse' THEN
    PERFORM aldeem_people_private.section_gate(c, ARRAY['config-employee-warehouses'], ARRAY['update']);
  ELSIF a = 'settings' THEN
    SELECT coalesce(bool_or(k LIKE 'barcode%' OR k = 'embeddedBarcode'), false), coalesce(bool_or(NOT (k LIKE 'barcode%' OR k = 'embeddedBarcode')), false)
      INTO bar, other FROM (SELECT jsonb_object_keys(p) k UNION SELECT jsonb_object_keys(s)) x WHERE p->k IS DISTINCT FROM s->k AND k <> 'advancedPricing';
    -- The advanced pricing switch of the inventory settings page is the sales policy's minimum price: the page sends it only
    -- when it was changed, so it counts as a change only when it differs from the policy
    IF p ? 'advancedPricing' AND p->'advancedPricing' IS DISTINCT FROM coalesce((SELECT x.policy->'minimumPrice' FROM brand_finance_private.aldeem_sales_policies x WHERE x.cafe_id = c), 'false'::jsonb) THEN other := true; END IF;
    IF bar THEN PERFORM aldeem_people_private.section_gate(c, ARRAY['config-barcodes'], ARRAY['update']); END IF;
    IF other THEN PERFORM aldeem_people_private.section_gate(c, ARRAY['config-inventory'], ARRAY['update']); END IF;
    IF NOT bar AND NOT other THEN PERFORM aldeem_people_private.section_gate(c, ARRAY['config-inventory', 'config-barcodes'], ARRAY['update']); END IF;
  ELSIF (a = 'catalog' AND nullif(p_command->>'id', '') IS NOT NULL) OR (a = 'delete' AND p->>'entity' = 'catalog') THEN
    IF aldeem_people_private.inventory_catalog_ticked(c, p_command) IS FALSE THEN
      RAISE EXCEPTION 'هذه الصفحة أو هذا الزر ليس ضمن صلاحياتك' USING ERRCODE = '42501';
    END IF;
  END IF;
END $$;

-- Invoice settings saved by an Aldeem employee: each changed field needs the tick of the page it is on, and a field on no
-- employee page stays with the owner
CREATE FUNCTION aldeem_people_private.invoice_settings_gate(c uuid, p_current jsonb, p_next jsonb) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO ''
AS $$
DECLARE k text; pages text[] := '{}'; ca jsonb := coalesce(p_current->'advanced', '{}'::jsonb); na jsonb := coalesce(p_next->'advanced', '{}'::jsonb);
BEGIN
  IF c IS DISTINCT FROM aldeem_people_private.cafe() OR brand_finance_private.role_for(c) IS NOT DISTINCT FROM 'owner' THEN RETURN; END IF;
  FOR k IN SELECT jsonb_object_keys(p_next) UNION SELECT jsonb_object_keys(p_current) LOOP
    IF k <> 'advanced' AND p_next->k IS DISTINCT FROM p_current->k THEN pages := pages || 'owner'::text; END IF;
  END LOOP;
  FOR k IN SELECT jsonb_object_keys(na) UNION SELECT jsonb_object_keys(ca) LOOP
    -- The next number of a numbering is worked out on the server: a page opened before the last invoice still sends the old
    -- one, which changes nothing, so only a change of the numbering itself or of the number the next invoice takes counts
    IF (CASE WHEN k IN ('numbering', 'debitNumbering') AND jsonb_typeof(na->k) = 'object' AND jsonb_typeof(ca->k) = 'object'
        AND coalesce(jsonb_typeof(na->k->'next'), 'number') = 'number' AND coalesce(jsonb_typeof(ca->k->'next'), 'number') = 'number'
      THEN ((na->k) - 'next') IS DISTINCT FROM ((ca->k) - 'next')
        OR brand_finance_private.invoice_number_next(c, (CASE k WHEN 'numbering' THEN 'invoice' ELSE 'debit' END), na->k)
          IS DISTINCT FROM brand_finance_private.invoice_number_next(c, (CASE k WHEN 'numbering' THEN 'invoice' ELSE 'debit' END), ca->k)
      ELSE na->k IS DISTINCT FROM ca->k END) THEN
      pages := pages || CASE WHEN k IN ('priceListsEnabled', 'priceLists') THEN 'config-price-lists'
        WHEN k IN ('defaultPaymentKind', 'defaultAccountId', 'autoApplyCredit') THEN 'config-payments'
        WHEN k IN ('taxMode', 'specificTaxRate', 'taxRequired', 'exemptionReason', 'activityKind') THEN 'config-taxes'
        WHEN k IN ('numbering', 'debitNumbering') THEN 'config-numbering'
        WHEN k IN ('socialEnabled', 'socialPlatforms') THEN 'config-sales-invoices' ELSE 'owner' END;
    END IF;
  END LOOP;
  IF 'owner' = ANY (pages) THEN RAISE EXCEPTION 'Only the owner can change invoice settings' USING ERRCODE = '42501'; END IF;
  FOR k IN SELECT DISTINCT unnest(pages) LOOP PERFORM aldeem_people_private.section_gate(c, ARRAY[k], ARRAY['update']); END LOOP;
END $$;

-- What an Aldeem employee with the payments, taxes or numbering view reads of the system settings: no API keys, usage, events
-- or subscription details, the payment connections only with the payments view, and the invoices to collect only for one who
-- may also collect sales invoices
CREATE FUNCTION aldeem_people_private.system_settings_narrow(c uuid, r jsonb) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO ''
AS $$ SELECT r || jsonb_build_object('keys', '[]'::jsonb, 'usage', '[]'::jsonb, 'events', '[]'::jsonb,
  'integrations', CASE WHEN aldeem_people_private.section_allowed(c, ARRAY['config-payments'], ARRAY['view'])
    THEN coalesce((SELECT jsonb_agg(x) FROM jsonb_array_elements(coalesce(r->'integrations', '[]'::jsonb)) x WHERE x->>'channel' = 'payment'), '[]'::jsonb) ELSE '[]'::jsonb END,
  'paymentInvoices', CASE WHEN aldeem_people_private.section_allowed(c, ARRAY['config-payments'], ARRAY['update'])
    AND aldeem_people_private.section_allowed(c, ARRAY['sales-invoices'], ARRAY['pay']) THEN coalesce(r->'paymentInvoices', '[]'::jsonb) ELSE '[]'::jsonb END,
  'account', jsonb_build_object('id', r#>'{account,id}', 'email', '', 'createdAt', r#>'{account,createdAt}', 'plan', '', 'expiresAt', NULL, 'status', '', 'counts', '{}'::jsonb)) $$;

-- For the dashboard: whether the signed-in user holds an Aldeem page tick (the owner and an administrator in maintenance hold all)
CREATE FUNCTION public.aldeem_settings_allowed(p_page text, p_action text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO ''
AS $$ SELECT coalesce(aldeem_people_private.section_allowed(aldeem_people_private.cafe(), ARRAY[p_page], ARRAY[p_action]), false) $$;

REVOKE ALL ON FUNCTION aldeem_people_private.settings_staff(uuid, text[], text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION aldeem_people_private.settings_tick(uuid, text, text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION aldeem_people_private.settings_refused(uuid, text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION aldeem_people_private.policy_payments_only(uuid, jsonb) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION aldeem_people_private.inventory_catalog_ticked(uuid, jsonb) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION aldeem_people_private.inventory_settings_gate(uuid, jsonb, jsonb) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION aldeem_people_private.invoice_settings_gate(uuid, jsonb, jsonb) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION aldeem_people_private.system_settings_narrow(uuid, jsonb) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.aldeem_settings_allowed(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.aldeem_settings_allowed(text, text) TO authenticated;

-- 3. Inventory: a ticked categories, brands or unit templates command uses the settings key, and the write checks the ticks
SELECT pg_temp.patch('employee_access_private.rpc_keys(uuid,text,jsonb)'::regprocedure,
  $p$  RETURN ARRAY['inventory.'||a];$p$,
  $p$  IF c IS NOT DISTINCT FROM aldeem_people_private.cafe() AND brand_finance_private.role_for(c) IS DISTINCT FROM 'owner' AND aldeem_people_private.inventory_catalog_ticked(c,j->'p_command') THEN RETURN ARRAY['inventory.settings'];END IF;
  RETURN ARRAY['inventory.'||a];$p$);
SELECT pg_temp.patch('erp_branch_private.erp_inventory_write_before_scope(uuid,jsonb)'::regprocedure,
  $p$SELECT payload INTO cfg FROM public.erp_inventory_settings WHERE cafe_id=p_cafe;$p$,
  $p$SELECT payload INTO cfg FROM public.erp_inventory_settings WHERE cafe_id=p_cafe;PERFORM aldeem_people_private.inventory_settings_gate(p_cafe,p_command,cfg);$p$);

-- 4. Accounting settings: the accounting settings update tick replaces the owner check for the settings and the approval
--    policy, and its approve tick («اعتماد») alone replaces it for closing and reopening a financial period (part 2's gate
--    checks the same ticks). The command carries the accounting read key the tick's view grants so the reads inside it pass
SELECT pg_temp.patch('employee_access_private.rpc_keys(uuid,text,jsonb)'::regprocedure,
  $p$IF kind='accounting' AND op IN('settings','configuration','period_close','period_reopen') THEN RETURN '{}'::text[];END IF;$p$,
  $p$IF kind='accounting' AND op IN('settings','configuration','period_close','period_reopen') THEN RETURN CASE WHEN aldeem_people_private.settings_staff(c,ARRAY['config-accounting'],CASE WHEN op IN('period_close','period_reopen') THEN 'approve' ELSE 'update' END) THEN ARRAY['accounting.read'] ELSE '{}'::text[] END;END IF;
  IF kind='finance' AND op IN('settings','category','delete_category') AND aldeem_people_private.settings_tick(c,'config-finance',CASE WHEN op='settings' THEN 'update' WHEN op='delete_category' THEN 'delete' WHEN nullif(p->>'id','') IS NULL THEN 'create' ELSE 'update' END) THEN RETURN ARRAY['finance.settings'];END IF;$p$);
SELECT pg_temp.patch('employee_access_private.legacy_erp_accounting_private_authorize(uuid,text)'::regprocedure,
  $p$r:=brand_finance_private.role_for(c);IF coalesce(r,'')$p$,
  $p$r:=brand_finance_private.role_for(c);IF a='settings' AND (aldeem_people_private.settings_staff(c,ARRAY['config-accounting'],'update') OR aldeem_people_private.settings_staff(c,ARRAY['config-accounting'],'approve')) THEN RETURN coalesce(r,'settings');END IF;IF coalesce(r,'')$p$);
SELECT pg_temp.patch('erp_accounting_private.gl_execute(uuid,text,jsonb,uuid)'::regprocedure,
  $p$IF r<>'owner' THEN RAISE EXCEPTION 'إعداد الاعتماد للمالك فقط'$p$,
  $p$IF r IS DISTINCT FROM 'owner' AND NOT aldeem_people_private.settings_staff(p_cafe_id,ARRAY['config-accounting'],'update') THEN RAISE EXCEPTION 'إعداد الاعتماد للمالك فقط'$p$);
SELECT pg_temp.patch('erp_accounting_private.gl_execute(uuid,text,jsonb,uuid)'::regprocedure,
  $p$IF r<>'owner' THEN RAISE EXCEPTION 'إدارة الفترات للمالك فقط'$p$,
  $p$IF r IS DISTINCT FROM 'owner' AND NOT aldeem_people_private.settings_staff(p_cafe_id,ARRAY['config-accounting'],'approve') THEN RAISE EXCEPTION 'إدارة الفترات للمالك فقط'$p$);
-- Part 2's accounting gate: closing and reopening a period need the approve tick of the accounting settings page, not its update
SELECT pg_temp.patch('aldeem_people_private.accounting_gate(uuid,text,text)'::regprocedure,
  $p$ARRAY[CASE WHEN p_permission = 'settings' THEN 'update' ELSE p_permission END]);$p$,
  $p$ARRAY[CASE WHEN p_action IN ('period_close', 'period_reopen') THEN 'approve' WHEN p_permission = 'settings' THEN 'update' ELSE p_permission END]);$p$);

-- 5. System settings: the payments, taxes and numbering pages
SELECT pg_temp.patch('public.erp_system_settings_read(uuid)'::regprocedure,
  $p$DECLARE account jsonb;BEGIN
 PERFORM erp_settings_private.authorize(p_cafe);$p$,
  $p$DECLARE account jsonb;staff boolean:=aldeem_people_private.settings_staff(p_cafe,ARRAY['config-payments','config-taxes','config-numbering'],'view');result jsonb;BEGIN
 IF NOT staff THEN PERFORM erp_settings_private.authorize(p_cafe);END IF;$p$);
SELECT pg_temp.patch('public.erp_system_settings_read(uuid)'::regprocedure,
  $p$ RETURN jsonb_build_object('paymentInvoices'$p$,
  $p$ result:=jsonb_build_object('paymentInvoices'$p$);
SELECT pg_temp.patch('public.erp_system_settings_read(uuid)'::regprocedure,
  $p$LIMIT 100)x),'[]'));
END$p$,
  $p$LIMIT 100)x),'[]'));
 IF staff THEN result:=aldeem_people_private.system_settings_narrow(p_cafe,result);END IF;
 RETURN result;
END$p$);
SELECT pg_temp.patch('public.erp_system_settings_write(uuid,text,jsonb,uuid)'::regprocedure,
  $p$PERFORM erp_settings_private.authorize(p_cafe);
 IF p_request IS NULL$p$,
  $p$IF p_action IN('integration','integration_toggle','integration_delete') AND aldeem_people_private.settings_staff(p_cafe,ARRAY['config-payments'],'update') THEN
  IF (p_action='integration' AND p_data->>'channel' IS DISTINCT FROM 'payment') OR EXISTS(SELECT 1 FROM public.erp_system_integrations x WHERE x.cafe_id=p_cafe AND x.id::text=p_data->>'id' AND x.channel<>'payment') THEN RAISE EXCEPTION 'إعدادات النظام متاحة لمالك العلامة فقط' USING ERRCODE='42501';END IF;
 ELSE PERFORM erp_settings_private.authorize(p_cafe);END IF;
 IF p_request IS NULL$p$);
SELECT pg_temp.patch('public.erp_system_numbering(uuid,text,jsonb,uuid)'::regprocedure,
  $p$PERFORM erp_settings_private.authorize(p_cafe);
 IF p_action='get' THEN$p$,
  $p$IF NOT aldeem_people_private.settings_staff(p_cafe,ARRAY['config-numbering'],CASE WHEN p_action='get' THEN 'view' ELSE 'update' END) THEN PERFORM erp_settings_private.authorize(p_cafe);END IF;
 IF p_action='get' THEN$p$);
SELECT pg_temp.patch('public.erp_system_product_configuration_save(uuid,text,jsonb,uuid)'::regprocedure,
  $p$PERFORM erp_settings_private.authorize(p_cafe);IF p_request IS NULL$p$,
  $p$IF NOT aldeem_people_private.settings_staff(p_cafe,ARRAY['config-taxes'],'update') THEN PERFORM erp_settings_private.authorize(p_cafe);END IF;IF p_request IS NULL$p$);
SELECT pg_temp.patch('public.erp_system_payment_collect(uuid,uuid,uuid)'::regprocedure,
  $p$PERFORM erp_settings_private.authorize(p_cafe);
 SELECT * INTO proof$p$,
  $p$IF NOT (aldeem_people_private.settings_staff(p_cafe,ARRAY['config-payments'],'update') AND aldeem_people_private.section_allowed(p_cafe,ARRAY['sales-invoices'],ARRAY['pay'])) THEN PERFORM erp_settings_private.authorize(p_cafe);END IF;
 SELECT * INTO proof$p$);

-- 6. Invoice settings: read with any of their pages' view, save with that page's update and only the fields of the ticked pages
SELECT pg_temp.patch('public.brand_finance_invoice_settings(uuid,text,jsonb,integer)'::regprocedure,
  $p$AND NOT (p_action='get' AND aldeem_sales_private.ticked(p_cafe_id,ARRAY['view','create','update'])))$p$,
  $p$AND NOT (p_action='get' AND aldeem_sales_private.ticked(p_cafe_id,ARRAY['view','create','update']))
   AND NOT aldeem_people_private.settings_staff(p_cafe_id,ARRAY['config-sales-invoices','config-price-lists','config-payments','config-taxes','config-numbering'],CASE WHEN p_action='get' THEN 'view' ELSE 'update' END))$p$);
SELECT pg_temp.patch('public.brand_finance_invoice_settings(uuid,text,jsonb,integer)'::regprocedure,
  $p$IF role_name<>'owner' AND NOT brand_finance_private.invoice_settings_maintenance(p_cafe_id) THEN$p$,
  $p$IF role_name IS DISTINCT FROM 'owner' AND NOT brand_finance_private.invoice_settings_maintenance(p_cafe_id) AND NOT aldeem_people_private.settings_staff(p_cafe_id,ARRAY['config-sales-invoices','config-price-lists','config-payments','config-taxes','config-numbering'],'update') THEN$p$);
SELECT pg_temp.patch('public.brand_finance_invoice_settings(uuid,text,jsonb,integer)'::regprocedure,
  $p$PERFORM brand_finance_private.invoice_advanced_validate(p_cafe_id,p_settings->'advanced');$p$,
  $p$PERFORM aldeem_people_private.invoice_settings_gate(p_cafe_id,current_settings,p_settings);PERFORM brand_finance_private.invoice_advanced_validate(p_cafe_id,p_settings->'advanced');$p$);

-- 7. Aldeem sales invoice settings (the policy and the stock display switch)
SELECT pg_temp.patch('public.aldeem_sales_policy(uuid,text,jsonb,integer)'::regprocedure,
  $p$NOT (p_action = 'get' AND aldeem_people_private.section_allowed(p_cafe_id, ARRAY['sales-invoices','sales-quotes','sales-returns'], ARRAY['view','create','update'])))$p$,
  $p$NOT (p_action = 'get' AND aldeem_people_private.section_allowed(p_cafe_id, ARRAY['sales-invoices','sales-quotes','sales-returns','config-sales-invoices'], ARRAY['view','create','update']))
      AND NOT (p_action = 'get' AND aldeem_people_private.section_allowed(p_cafe_id, ARRAY['config-payments','config-numbering'], ARRAY['view']))
      AND NOT (p_action = 'save' AND aldeem_people_private.section_allowed(p_cafe_id, ARRAY['config-sales-invoices'], ARRAY['update']))
      AND NOT (p_action = 'save' AND aldeem_people_private.section_allowed(p_cafe_id, ARRAY['config-payments'], ARRAY['update']) AND aldeem_people_private.policy_payments_only(p_cafe_id, p_policy)))$p$);
SELECT pg_temp.patch('public.aldeem_sales_display(boolean)'::regprocedure,
  $p$ARRAY['sales-invoices','sales-quotes','sales-returns'], ARRAY['view','create','update'])) THEN$p$,
  $p$ARRAY['sales-invoices','sales-quotes','sales-returns','config-sales-invoices'], ARRAY['view','create','update'])) THEN$p$);
SELECT pg_temp.patch('public.aldeem_sales_display(boolean)'::regprocedure,
  $p$IF NOT owner THEN RAISE$p$,
  $p$IF NOT owner AND NOT aldeem_people_private.section_allowed(c, ARRAY['config-sales-invoices'], ARRAY['update']) THEN RAISE$p$);

-- The policy's WhatsApp switch is copied into the invoice settings by a trigger that also allowed the owner only. An employee
-- changes the switch with the sales invoice settings update tick. A policy change by an employee that leaves the switch as it
-- was (the payment methods page's payment switches, the inventory settings page's advanced pricing, each checked by its own
-- page tick before it reaches the policy) has nothing to copy, so it passes without copying
SELECT pg_temp.patch('brand_finance_private.sync_aldeem_policy_whatsapp()'::regprocedure,
  $p$brand_finance_private.role_for(NEW.cafe_id) IS DISTINCT FROM 'owner'$p$,
  $p$(brand_finance_private.role_for(NEW.cafe_id) IS DISTINCT FROM 'owner' AND NOT aldeem_people_private.section_allowed(NEW.cafe_id,ARRAY['config-sales-invoices'],ARRAY['update'])
   AND NOT (TG_OP='UPDATE' AND NEW.policy->'whatsapp' IS NOT DISTINCT FROM OLD.policy->'whatsapp'))$p$);
SELECT pg_temp.patch('brand_finance_private.sync_aldeem_policy_whatsapp()'::regprocedure,
  $p$ PERFORM pg_advisory_xact_lock(hashtextextended(NEW.cafe_id::text,60412));$p$,
  $p$ IF TG_OP='UPDATE' AND NEW.policy->'whatsapp' IS NOT DISTINCT FROM OLD.policy->'whatsapp' AND brand_finance_private.role_for(NEW.cafe_id) IS DISTINCT FROM 'owner' THEN RETURN NEW;END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(NEW.cafe_id::text,60412));$p$);

-- The price lists page prices the active inventory items: an employee with that page's view reads the inventory sales items
-- (the command already carries the inventory read key the view grants)
SELECT pg_temp.patch('employee_access_private.original_erp_inventory_sales_catalog(uuid)'::regprocedure,
  $p$NOT IN('owner','manager','accountant','auditor') THEN RAISE EXCEPTION 'Not authorized'$p$,
  $p$NOT IN('owner','manager','accountant','auditor') AND NOT aldeem_people_private.settings_staff(p_cafe,ARRAY['config-price-lists'],'view') THEN RAISE EXCEPTION 'Not authorized'$p$);

-- 7b. Finance settings: the expense and receipt categories are edited only on the finance settings page, so they follow that
--     page's add, edit and delete ticks (part 2 had them on the disbursements and receipts pages, which do not show them)
SELECT pg_temp.patch('aldeem_people_private.finance_gate(uuid,text,jsonb,text)'::regprocedure,
  $p$sec := CASE WHEN k = 'expense' THEN 'finance-disbursements' WHEN k = 'receipt' THEN 'finance-receipts' ELSE 'finance-treasuries' END;$p$,
  $p$sec := 'config-finance';$p$);

-- The payment methods page names each method's collection account: an employee with that page's view, without the finance
-- read that shows the accounts in full, gets the cash, bank and card accounts with their names and states and no balances
SELECT pg_temp.patch('public.brand_finance_snapshot(uuid)'::regprocedure,
  $p$own_shifts jsonb;$p$,
  $p$own_shifts jsonb;pay_view boolean;$p$);
SELECT pg_temp.patch('public.brand_finance_snapshot(uuid)'::regprocedure,
  $p$ IF NOT finance_read THEN result:=jsonb_set(result,'{accounts}',coalesce((SELECT jsonb_agg(a) FROM jsonb_array_elements(coalesce(result->'accounts','[]'))a WHERE pos_read AND own_accounts?(a->>'id')),'[]'::jsonb));END IF;$p$,
  $p$ pay_view:=NOT finance_read AND aldeem_people_private.settings_staff(p_cafe_id,ARRAY['config-payments'],'view');
 IF NOT finance_read THEN result:=jsonb_set(result,'{accounts}',coalesce((SELECT jsonb_agg(CASE WHEN pos_read AND own_accounts?(a->>'id') THEN a
   ELSE jsonb_build_object('id',a->'id','name',a->'name','code',a->'code','kind',a->'kind','active',a->'active','is_primary',a->'is_primary','is_cashier_drawer',a->'is_cashier_drawer','balance',0) END)
  FROM jsonb_array_elements(coalesce(result->'accounts','[]'))a WHERE (pos_read AND own_accounts?(a->>'id')) OR (pay_view AND a->>'kind' IN('cash','bank','pos'))),'[]'::jsonb));END IF;$p$);

-- 8. Employees settings: the onboarding settings and the document types need the employees settings ticks, and an employee
--    with that page alone reads only them
SELECT pg_temp.patch('public.erp_hr_write(uuid,text,jsonb,uuid)'::regprocedure,
  $p$PERFORM erp_access_private.assert_allowed(p_cafe_id,'hr',erp_access_private.action(p_action,p_data));$p$,
  $p$IF NOT (p_action IN('settings','save_document_type','delete_document_type') AND aldeem_people_private.settings_tick(p_cafe_id,'config-employees',CASE WHEN p_action='settings' THEN 'update' WHEN p_action='delete_document_type' THEN 'delete' WHEN rid IS NULL THEN 'create' ELSE 'update' END)) AND NOT (CASE WHEN p_action='start_flow' THEN aldeem_people_private.settings_tick(p_cafe_id,'employee-management','update') ELSE false END) THEN PERFORM erp_access_private.assert_allowed(p_cafe_id,'hr',erp_access_private.action(p_action,p_data));PERFORM erp_hr_private.authorize(p_cafe_id,true);END IF;$p$);
SELECT pg_temp.patch('public.erp_hr_write(uuid,text,jsonb,uuid)'::regprocedure,
  $p$PERFORM erp_hr_private.authorize(p_cafe_id,true);PERFORM pg_advisory_xact_lock(hashtextextended(p_cafe_id::text,60412));$p$,
  $p$PERFORM pg_advisory_xact_lock(hashtextextended(p_cafe_id::text,60412));$p$);
SELECT pg_temp.patch('erp_access_private.snapshot_erp_hr_read(uuid,jsonb)'::regprocedure,
  $p$answer jsonb;BEGIN PERFORM erp_access_private.assert_allowed(p_cafe_id,'hr','read');$p$,
  $p$answer jsonb;BEGIN
 IF aldeem_people_private.settings_staff(p_cafe_id,ARRAY['config-employees'],'view') AND NOT aldeem_people_private.section_allowed(p_cafe_id,ARRAY['employee-management'],ARRAY['view']) THEN
  RETURN jsonb_build_object('total',0,'employees','[]'::jsonb,'documents','[]'::jsonb,'staff','[]'::jsonb,'branches','[]'::jsonb,'organization','[]'::jsonb,'managers','[]'::jsonb,'flows','[]'::jsonb,'events','[]'::jsonb,
   'documentTypes',coalesce((SELECT jsonb_agg(jsonb_build_object('id',id,'revision',revision,'name',name,'required',required,'expires',expires,'active',active) ORDER BY name) FROM public.erp_hr_document_types WHERE cafe_id=p_cafe_id),'[]'),
   'settings',coalesce((SELECT jsonb_build_object('revision',revision,'onboardingEnabled',onboarding_enabled,'offboardingEnabled',offboarding_enabled,'onboardingTemplateId',onboarding_template_id,'offboardingTemplateId',offboarding_template_id) FROM public.erp_hr_settings WHERE cafe_id=p_cafe_id),'{"revision":0,"onboardingEnabled":false,"offboardingEnabled":false,"onboardingTemplateId":null,"offboardingTemplateId":null}'),
   'templates',coalesce((SELECT jsonb_agg(jsonb_build_object('id',id,'name',name) ORDER BY name) FROM public.erp_task_templates WHERE cafe_id=p_cafe_id AND active),'[]'),
   'canWrite',aldeem_people_private.section_allowed(p_cafe_id,ARRAY['config-employees'],ARRAY['create','update','delete']));
 END IF;
 PERFORM erp_access_private.assert_allowed(p_cafe_id,'hr','read');$p$);

-- 9. Attendance settings: the attendance settings ticks replace the owner check, for the page and for its save
SELECT pg_temp.patch('public.erp_attendance_read(uuid,text,jsonb)'::regprocedure,
  $p$role:=erp_attendance_private.authorize(p_cafe);PERFORM erp_attendance_private.access(p_cafe,'read');$p$,
  $p$IF p_module='settings' AND aldeem_people_private.settings_refused(p_cafe,'config-attendance') THEN RAISE EXCEPTION 'هذه الصفحة أو هذا الزر ليس ضمن صلاحياتك' USING ERRCODE='42501';END IF;
 IF p_module='settings' AND aldeem_people_private.settings_staff(p_cafe,ARRAY['config-attendance'],'view') THEN role:='self';
 ELSE role:=erp_attendance_private.authorize(p_cafe);PERFORM erp_attendance_private.access(p_cafe,'read');END IF;$p$);
SELECT pg_temp.patch('public.erp_attendance_read(uuid,text,jsonb)'::regprocedure,
  $p$IF role='self' AND p_module NOT IN('logs','days','leaves','sessions','balances','schedule','assignments') THEN$p$,
  $p$IF role='self' AND p_module NOT IN('logs','days','leaves','sessions','balances','schedule','assignments') AND NOT (p_module='settings' AND aldeem_people_private.settings_staff(p_cafe,ARRAY['config-attendance'],'view')) THEN$p$);
SELECT pg_temp.patch('public.erp_attendance_write(uuid,text,jsonb,uuid)'::regprocedure,
  $p$role:=erp_attendance_private.authorize(p_cafe,p_action NOT IN('save_leave','submit_leave','delete_leave','cancel_leave','approve_leave','reject_leave','prepare_session','check_in','check_out'));$p$,
  $p$role:=CASE WHEN p_action='settings' AND aldeem_people_private.settings_tick(p_cafe,'config-attendance','update') THEN 'settings' ELSE erp_attendance_private.authorize(p_cafe,p_action NOT IN('save_leave','submit_leave','delete_leave','cancel_leave','approve_leave','reject_leave','prepare_session','check_in','check_out')) END;$p$);
SELECT pg_temp.patch('public.erp_attendance_write(uuid,text,jsonb,uuid)'::regprocedure,
  $p$PERFORM erp_attendance_private.access(p_cafe,CASE WHEN p_action LIKE 'approve_%' OR p_action LIKE 'reject_%' OR p_action='reopen_sheet' THEN 'approve' WHEN p_action='settings' THEN 'settings' WHEN p_action LIKE 'delete_%' OR p_action LIKE 'void_%' THEN 'delete' WHEN rid IS NULL THEN 'create' ELSE 'update' END);$p$,
  $p$IF role IS DISTINCT FROM 'settings' THEN PERFORM erp_attendance_private.access(p_cafe,CASE WHEN p_action LIKE 'approve_%' OR p_action LIKE 'reject_%' OR p_action='reopen_sheet' THEN 'approve' WHEN p_action='settings' THEN 'settings' WHEN p_action LIKE 'delete_%' OR p_action LIKE 'void_%' THEN 'delete' WHEN rid IS NULL THEN 'create' ELSE 'update' END);END IF;$p$);
SELECT pg_temp.patch('public.erp_attendance_write(uuid,text,jsonb,uuid)'::regprocedure,
  $p$IF role<>'owner' THEN RAISE EXCEPTION$p$,
  $p$IF role NOT IN('owner','settings') THEN RAISE EXCEPTION$p$);
SELECT pg_temp.patch('erp_attendance_private.capabilities(uuid,text,boolean)'::regprocedure,
  $p$WHEN action='settings' THEN p_role='owner'$p$,
  $p$WHEN action='settings' THEN p_role='owner' OR aldeem_people_private.settings_staff(p_cafe,ARRAY['config-attendance'],'update')$p$);
SELECT pg_temp.patch('erp_attendance_private.capabilities(uuid,text,boolean)'::regprocedure,
  $p$IF allowed AND to_regprocedure('erp_access_private.allowed(uuid,text,text)') IS NOT NULL THEN$p$,
  $p$IF allowed AND to_regprocedure('erp_access_private.allowed(uuid,text,text)') IS NOT NULL AND NOT (action='settings' AND p_role IS DISTINCT FROM 'owner') THEN$p$);

-- 10. Payroll settings: the payroll settings ticks replace the owner or manager check, and an employee with that page alone
--     reads the settings, accounts and salary components without any employee's pay
SELECT pg_temp.patch('erp_branch_private.erp_payroll_read_before_scope(uuid)'::regprocedure,
  $p$role_name:=erp_payroll_private.authorize(p_cafe_id);PERFORM erp_payroll_private.access(p_cafe_id,'read');$p$,
  $p$IF aldeem_people_private.settings_staff(p_cafe_id,ARRAY['config-payroll'],'view') AND NOT aldeem_people_private.section_allowed(p_cafe_id,ARRAY['employee-payroll'],ARRAY['view']) THEN role_name:='settings';
 ELSE role_name:=erp_payroll_private.authorize(p_cafe_id);PERFORM erp_payroll_private.access(p_cafe_id,'read');END IF;$p$);
SELECT pg_temp.patch('erp_branch_private.erp_payroll_read_before_scope(uuid)'::regprocedure,
  $p$IF to_regprocedure('erp_access_private.mask_snapshot(uuid,text,jsonb)') IS NOT NULL THEN answer:=erp_access_private.mask_snapshot(p_cafe_id,'payroll',answer);END IF;RETURN answer;$p$,
  $p$IF role_name='settings' THEN answer:=answer||jsonb_build_object('employees','[]'::jsonb,'contracts','[]'::jsonb,'runs','[]'::jsonb,'payslips','[]'::jsonb,'loans','[]'::jsonb,'loanPayments','[]'::jsonb,'loanInstallments','[]'::jsonb,'leaveSettlements','[]'::jsonb,'events','[]'::jsonb,'canWrite',false,'canApprove',false);END IF;
 IF to_regprocedure('erp_access_private.mask_snapshot(uuid,text,jsonb)') IS NOT NULL THEN answer:=erp_access_private.mask_snapshot(p_cafe_id,'payroll',answer);END IF;
 IF p_cafe_id=aldeem_people_private.cafe() AND brand_finance_private.role_for(p_cafe_id) IS DISTINCT FROM 'owner' THEN answer:=answer||jsonb_build_object('canSettings',aldeem_people_private.section_allowed(p_cafe_id,ARRAY['config-payroll'],ARRAY['update']));END IF;RETURN answer;$p$);
SELECT pg_temp.patch('erp_branch_private.erp_payroll_write_before_scope(uuid,text,jsonb,uuid)'::regprocedure,
  $p$role_name:=erp_payroll_private.authorize(p_cafe_id,true,p_action IN('approve','cancel','pay','reverse_payment','repay','reverse_repayment','renew','settings'));$p$,
  $p$role_name:=CASE WHEN p_action='settings' AND aldeem_people_private.settings_tick(p_cafe_id,'config-payroll','update') THEN 'settings' ELSE erp_payroll_private.authorize(p_cafe_id,true,p_action IN('approve','cancel','pay','reverse_payment','repay','reverse_repayment','renew','settings')) END;$p$);
SELECT pg_temp.patch('erp_branch_private.erp_payroll_write_before_scope(uuid,text,jsonb,uuid)'::regprocedure,
  $p$PERFORM erp_payroll_private.access(p_cafe_id,CASE WHEN p_action='settings' THEN 'settings' WHEN p_action='delete' THEN 'delete' WHEN p_action IN('component','structure','contract','run','payslip','loan') THEN CASE WHEN coalesce((p_data->>'revision')::integer,0)=0 THEN 'create' ELSE 'update' END WHEN p_action IN('generate','related_form') THEN 'create' ELSE 'approve' END);$p$,
  $p$IF role_name IS DISTINCT FROM 'settings' THEN PERFORM erp_payroll_private.access(p_cafe_id,CASE WHEN p_action='settings' THEN 'settings' WHEN p_action='delete' THEN 'delete' WHEN p_action IN('component','structure','contract','run','payslip','loan') THEN CASE WHEN coalesce((p_data->>'revision')::integer,0)=0 THEN 'create' ELSE 'update' END WHEN p_action IN('generate','related_form') THEN 'create' ELSE 'approve' END);END IF;$p$);

-- 11. Branch settings and the branch assignments on the same page: the branches settings ticks replace the owner or manager
--     check, and an employee with that page alone reads the branches, the assignments and their records
SELECT pg_temp.patch('public.erp_branches_write(uuid,text,jsonb,uuid)'::regprocedure,
  $p$ELSE PERFORM erp_branch_private.authorize(c,CASE p_action WHEN 'settings'$p$,
  $p$ELSIF p_action IN('settings','resource') AND aldeem_people_private.settings_tick(c,'config-branches','update') THEN NULL;ELSE PERFORM erp_branch_private.authorize(c,CASE p_action WHEN 'settings'$p$);
SELECT pg_temp.patch('public.erp_branches_read(uuid)'::regprocedure,
  $p$DECLARE role text;manage boolean;result jsonb;BEGIN$p$,
  $p$DECLARE role text;manage boolean;result jsonb;sv boolean:=aldeem_people_private.settings_staff(p_cafe,ARRAY['config-branches'],'view');BEGIN$p$);
SELECT pg_temp.patch('public.erp_branches_read(uuid)'::regprocedure,
  $p$role:=erp_branch_private.authorize(p_cafe);manage:=role IN('owner','manager');$p$,
  $p$IF sv AND NOT erp_access_private.allowed(p_cafe,'branches','read') THEN role:='settings';ELSE role:=erp_branch_private.authorize(p_cafe);END IF;manage:=role IN('owner','manager');$p$);
SELECT pg_temp.patch('public.erp_branches_read(uuid)'::regprocedure,
  $p$(manage OR erp_branch_private.branch_allowed(p_cafe,b.id))$p$,
  $p$(manage OR sv OR erp_branch_private.branch_allowed(p_cafe,b.id))$p$);
SELECT pg_temp.patch('public.erp_branches_read(uuid)'::regprocedure,
  $p$'resources',CASE WHEN manage THEN$p$,
  $p$'resources',CASE WHEN manage OR sv THEN$p$);
SELECT pg_temp.patch('public.erp_branches_read(uuid)'::regprocedure,
  $p$IF manage THEN result:=result||$p$,
  $p$IF manage OR sv THEN result:=result||$p$);
SELECT pg_temp.patch('public.erp_branches_read(uuid)'::regprocedure,
  $p$RETURN erp_access_private.mask_snapshot(p_cafe,'branches',result);$p$,
  $p$result:=erp_access_private.mask_snapshot(p_cafe,'branches',result);
 IF p_cafe=aldeem_people_private.cafe() AND brand_finance_private.role_for(p_cafe) IS DISTINCT FROM 'owner' THEN result:=result||jsonb_build_object('canSettings',aldeem_people_private.section_allowed(p_cafe,ARRAY['config-branches'],ARRAY['update']));END IF;
 RETURN result;$p$);

-- 12. Rebuild every Aldeem employee's derived ERP role and finance keys from the new matrix
DO $$
DECLARE e uuid;
BEGIN
  FOR e IN SELECT id FROM public.erp_hr_employees WHERE cafe_id = aldeem_people_private.cafe() LOOP
    PERFORM aldeem_people_private.sync_role(e);
    PERFORM aldeem_people_private.sync_staff(e);
  END LOOP;
END $$;

-- 13. Finance writes an Aldeem employee reaches outside the bound commands (lead's request 2026-12-09, after the standalone
--     finance pages were sent to the dashboard): a finance role card such as manager no longer stands in for the page tick.
--     The owner, a platform administrator (in maintenance or not) and every other brand keep their checks unchanged
CREATE FUNCTION aldeem_people_private.staff_side(c uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO ''
AS $$ SELECT auth.uid() IS NOT NULL AND c IS NOT DISTINCT FROM aldeem_people_private.cafe()
  AND NOT EXISTS (SELECT 1 FROM public.cafes WHERE id = c AND owner_user_id = auth.uid())
  AND NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = auth.uid() AND role = 'platform_admin' AND status = 'active') $$;

-- The finance role a role check sees: unchanged off the employee side; for an Aldeem employee his own role when he holds one of
-- the page ticks, otherwise 'none', which no role list accepts. Without pages the ticks check beside it decides alone
CREATE FUNCTION aldeem_people_private.staff_role(c uuid, r text, p_pages text[], p_actions text[]) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO ''
AS $$ SELECT CASE WHEN r IS NULL OR NOT aldeem_people_private.staff_side(c) THEN r
  WHEN p_pages IS NOT NULL AND aldeem_people_private.section_allowed(c, p_pages, p_actions) THEN r ELSE 'none' END $$;

-- Endpoints checked through assert_job_access, where the legacy check lets a manager through on his role alone
CREATE FUNCTION aldeem_people_private.job_gate(c uuid, p_endpoint text, p_operation text) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO ''
AS $$
BEGIN
  IF NOT aldeem_people_private.staff_side(c) THEN RETURN; END IF;
  IF p_endpoint = 'brand_finance_receive_shift_cash' THEN
    PERFORM aldeem_people_private.section_gate(c, ARRAY['finance-treasuries'], ARRAY['create','update']);
  ELSIF p_endpoint = 'brand_finance_settle_cash_difference' THEN
    PERFORM aldeem_people_private.section_gate(c, ARRAY['finance-treasuries'], ARRAY['update']);
  ELSIF p_endpoint = 'brand_finance_supervise_shift' THEN
    PERFORM aldeem_people_private.section_gate(c, ARRAY['pos-active-shifts','branch-pos-management'], ARRAY['approve']);
  ELSIF p_endpoint = 'brand_finance_save_customer' THEN
    PERFORM aldeem_people_private.section_gate(c, ARRAY['customer-management'], ARRAY['create','update']);
  ELSIF p_endpoint = 'brand_finance_treasury_attachment' THEN
    PERFORM aldeem_people_private.section_gate(c, ARRAY['finance-treasuries','finance-disbursements','finance-receipts','finance-journal'],
      CASE WHEN p_operation IN ('list','get') THEN ARRAY['view'] ELSE ARRAY['create','update'] END);
  END IF;
END $$;
REVOKE ALL ON FUNCTION aldeem_people_private.staff_side(uuid), aldeem_people_private.staff_role(uuid, text, text[], text[]),
  aldeem_people_private.job_gate(uuid, text, text) FROM PUBLIC, anon, authenticated, service_role;

SELECT pg_temp.patch('brand_finance_private.assert_job_access(uuid,text,text)'::regprocedure,
  $p$BEGIN IF employee_access_private.scoped_grant(p_cafe) THEN RETURN; END IF;$p$,
  $p$BEGIN IF employee_access_private.scoped_grant(p_cafe) THEN RETURN; END IF;PERFORM aldeem_people_private.job_gate(p_cafe,p_endpoint,p_operation);$p$);
-- Role-only writes: the matching page tick joins the role
SELECT pg_temp.patch('public.brand_finance_manage_invoice_payment(uuid,jsonb)'::regprocedure,
  $p$IF auth.uid() IS NULL OR coalesce(brand_finance_private.role_for(p_cafe_id),'') NOT IN('owner','manager','accountant') THEN$p$,
  $p$IF auth.uid() IS NULL OR coalesce(aldeem_people_private.staff_role(p_cafe_id,brand_finance_private.role_for(p_cafe_id),ARRAY['sales-invoices'],ARRAY['pay']),'') NOT IN('owner','manager','accountant') THEN$p$);
SELECT pg_temp.patch('public.brand_finance_save_journal_descriptions(uuid,jsonb)'::regprocedure,
  $p$IF auth.uid() IS NULL OR coalesce(brand_finance_private.role_for(p_cafe_id),'') NOT IN('owner','manager','accountant') THEN$p$,
  $p$IF auth.uid() IS NULL OR coalesce(aldeem_people_private.staff_role(p_cafe_id,brand_finance_private.role_for(p_cafe_id),ARRAY['finance-journal'],ARRAY['update']),'') NOT IN('owner','manager','accountant') THEN$p$);
SELECT pg_temp.patch('public.brand_finance_save_recurring_invoice(uuid,uuid,integer,jsonb)'::regprocedure,
  $p$IF auth.uid() IS NULL OR coalesce(role_name,'') NOT IN('owner','manager','accountant') THEN$p$,
  $p$IF auth.uid() IS NULL OR coalesce(aldeem_people_private.staff_role(p_cafe_id,role_name,ARRAY['sales-invoices'],ARRAY['create']),'') NOT IN('owner','manager','accountant') THEN$p$);
SELECT pg_temp.patch('public.brand_finance_transition_recurring_invoice(uuid,uuid,integer,text,uuid)'::regprocedure,
  $p$IF auth.uid() IS NULL OR coalesce(role_name,'') NOT IN('owner','manager','accountant') THEN$p$,
  $p$IF auth.uid() IS NULL OR coalesce(aldeem_people_private.staff_role(p_cafe_id,role_name,ARRAY['sales-invoices'],ARRAY['update']),'') NOT IN('owner','manager','accountant') THEN$p$);
SELECT pg_temp.patch('public.brand_discount_settings(uuid,text,jsonb)'::regprocedure,
  $p$IF r NOT IN ('owner', 'manager') THEN$p$,
  $p$IF aldeem_people_private.staff_role(p_cafe,r,ARRAY['discounts-management'],CASE WHEN p_action='save' THEN ARRAY['update'] ELSE ARRAY['view'] END) NOT IN ('owner', 'manager') THEN$p$);
SELECT pg_temp.patch('public.brand_finance_claim_company_delivery(uuid,uuid)'::regprocedure,
  $p$invoice:=public.brand_finance_company_invoice(p_cafe_id,p_id);$p$,
  $p$IF aldeem_people_private.staff_side(p_cafe_id) THEN PERFORM aldeem_people_private.section_gate(p_cafe_id,ARRAY['sales-invoices'],ARRAY['create','update']);END IF;
  invoice:=public.brand_finance_company_invoice(p_cafe_id,p_id);$p$);
SELECT pg_temp.patch('public.erp_family_execute(uuid,text,jsonb)'::regprocedure,
  $p$r:=erp_family_private.role_for(c,true);$p$,
  $p$r:=erp_family_private.role_for(c,true);IF aldeem_people_private.staff_side(c) THEN PERFORM aldeem_people_private.section_gate(c,CASE WHEN p_action='consignment' THEN ARRAY['producer-receiving'] ELSE ARRAY['producer-accounts'] END,CASE WHEN p_action='consignment' THEN ARRAY['create'] ELSE ARRAY['create','update'] END);END IF;$p$);
-- Sales writes that accept a finance role or the sales ticks: for an Aldeem employee the ticks decide alone
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['public.brand_finance_claim_company_email(uuid,uuid)','public.brand_finance_copy_invoice_line_notes(uuid,uuid,uuid,integer)',
    'public.brand_finance_copy_invoice_shipping_charge(uuid,uuid,uuid,integer)','public.brand_finance_set_invoice_shipping_charge(uuid,uuid,integer,integer,integer,integer,jsonb)'] LOOP
    PERFORM pg_temp.patch(f::regprocedure,
      $p$coalesce(brand_finance_private.role_for(p_cafe_id),'') NOT IN('owner','manager','accountant') AND NOT aldeem_sales_private.ticked($p$,
      $p$coalesce(aldeem_people_private.staff_role(p_cafe_id,brand_finance_private.role_for(p_cafe_id),NULL,NULL),'') NOT IN('owner','manager','accountant') AND NOT aldeem_sales_private.ticked($p$);
  END LOOP;
  FOREACH f IN ARRAY ARRAY['public.brand_finance_set_invoice_line_notes(uuid,uuid,integer,integer,jsonb)','public.brand_finance_set_invoice_order_source(uuid,uuid,integer,uuid,integer)'] LOOP
    PERFORM pg_temp.patch(f::regprocedure,
      $p$(coalesce(role_name,'') NOT IN('owner','manager','accountant') AND NOT aldeem_sales_private.ticked($p$,
      $p$(coalesce(aldeem_people_private.staff_role(p_cafe_id,role_name,NULL,NULL),'') NOT IN('owner','manager','accountant') AND NOT aldeem_sales_private.ticked($p$);
  END LOOP;
  PERFORM pg_temp.patch('public.brand_finance_company_file(uuid,text,uuid,text,bigint)'::regprocedure,
    $p$coalesce(brand_finance_private.role_for(p_cafe_id),'') NOT IN ('owner','manager','accountant') AND NOT aldeem_sales_private.ticked($p$,
    $p$coalesce(aldeem_people_private.staff_role(p_cafe_id,brand_finance_private.role_for(p_cafe_id),NULL,NULL),'') NOT IN ('owner','manager','accountant') AND NOT aldeem_sales_private.ticked($p$);
  FOREACH f IN ARRAY ARRAY['public.brand_finance_save_quote(uuid,uuid,integer,jsonb)','public.brand_finance_convert_quote(uuid,uuid,integer)'] LOOP
    PERFORM pg_temp.patch(f::regprocedure,
      $p$coalesce(brand_finance_private.role_for(p_cafe_id),'') NOT IN ('owner','manager','accountant') AND NOT aldeem_people_private.section_allowed($p$,
      $p$coalesce(aldeem_people_private.staff_role(p_cafe_id,brand_finance_private.role_for(p_cafe_id),NULL,NULL),'') NOT IN ('owner','manager','accountant') AND NOT aldeem_people_private.section_allowed($p$);
  END LOOP;
END $$;

-- 14. Onboarding and offboarding flows (agent E's phase 2): an Aldeem employee starts one with «إدارة الموظفين» update, and a
--     flow task is moved by its assignee or by a holder of that tick. The nested task command learns it from a grant scoped to
--     this cafe and this transaction; the owner, administrators and other brands keep their checks
CREATE FUNCTION aldeem_people_private.flow_granted(c uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO ''
AS $$ SELECT c IS NOT DISTINCT FROM aldeem_people_private.cafe()
  AND current_setting('aldeem.flow_grant', true) IS NOT DISTINCT FROM c::text || ':' || txid_current()::text $$;
CREATE FUNCTION aldeem_people_private.flow_task_grant(c uuid, p_action text, p_data jsonb) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO ''
AS $$
BEGIN
  IF p_action IS DISTINCT FROM 'status' OR NOT aldeem_people_private.staff_side(c) OR coalesce(p_data->>'id', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN RETURN false; END IF;
  RETURN EXISTS (SELECT 1 FROM public.erp_tasks t JOIN public.erp_hr_employee_flows f ON f.cafe_id = t.cafe_id AND f.flow_id = t.flow_id
    WHERE t.cafe_id = c AND t.id = (p_data->>'id')::uuid
      AND (t.assignee_id = auth.uid() OR aldeem_people_private.section_allowed(c, ARRAY['employee-management'], ARRAY['update'])));
END $$;
REVOKE ALL ON FUNCTION aldeem_people_private.flow_granted(uuid), aldeem_people_private.flow_task_grant(uuid, text, jsonb) FROM PUBLIC, anon, authenticated, service_role;

SELECT pg_temp.patch('public.erp_tasks_execute(uuid,text,jsonb,uuid)'::regprocedure,
  $p$DECLARE result jsonb;BEGIN$p$,
  $p$DECLARE result jsonb;prior text:=current_setting('aldeem.flow_grant',true);BEGIN IF aldeem_people_private.flow_task_grant($1,$2,$3) THEN PERFORM set_config('aldeem.flow_grant',$1::text||':'||txid_current()::text,true);END IF;$p$);
SELECT pg_temp.patch('public.erp_tasks_execute(uuid,text,jsonb,uuid)'::regprocedure,
  $p$RETURN result; END$p$,
  $p$PERFORM set_config('aldeem.flow_grant',coalesce(prior,''),true);RETURN result; END$p$);
SELECT pg_temp.patch('erp_access_private.allowed(uuid,text,text)'::regprocedure,
  $p$BEGIN IF employee_access_private.scoped_gate(c,a)$p$,
  $p$BEGIN IF d='tasks' AND aldeem_people_private.flow_granted(c) THEN RETURN true; END IF;IF employee_access_private.scoped_gate(c,a)$p$);
SELECT pg_temp.patch('erp_task_private.access(uuid,boolean,boolean)'::regprocedure,
  $p$r:=brand_finance_private.role_for(p_cafe);$p$,
  $p$r:=brand_finance_private.role_for(p_cafe);IF NOT p_config AND aldeem_people_private.flow_granted(p_cafe) THEN RETURN 'manager'; END IF;$p$);
SELECT pg_temp.patch('public.erp_hr_write(uuid,text,jsonb,uuid)'::regprocedure,
  $p$flow:=(public.erp_tasks_execute(p_cafe_id,'save_flow',$p$,
  $p$IF aldeem_people_private.staff_side(p_cafe_id) THEN PERFORM set_config('aldeem.flow_grant',p_cafe_id::text||':'||txid_current()::text,true);END IF;flow:=(public.erp_tasks_execute(p_cafe_id,'save_flow',$p$);
SELECT pg_temp.patch('public.erp_hr_write(uuid,text,jsonb,uuid)'::regprocedure,
  $p$INSERT INTO public.erp_hr_employee_flows(cafe_id,employee_id,kind,flow_id) VALUES(p_cafe_id,rid,p_data->>'kind',flow);$p$,
  $p$PERFORM set_config('aldeem.flow_grant','',true);INSERT INTO public.erp_hr_employee_flows(cafe_id,employee_id,kind,flow_id) VALUES(p_cafe_id,rid,p_data->>'kind',flow);$p$);

-- 15. Reads an Aldeem employee reaches outside the bound commands (lead's request 2026-12-09): a finance role card no longer opens
--     data his view ticks do not give. Each read checks the view tick of the pages that show it; reads that already accepted a role
--     or the sales ticks let the ticks decide alone. The owner, platform administrators and other brands keep their checks
CREATE FUNCTION aldeem_people_private.read_gate(c uuid, p_pages text[]) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO ''
AS $$
BEGIN
  IF aldeem_people_private.staff_side(c) THEN PERFORM aldeem_people_private.section_gate(c, p_pages, ARRAY['view']); END IF;
END $$;
REVOKE ALL ON FUNCTION aldeem_people_private.read_gate(uuid, text[]) FROM PUBLIC, anon, authenticated, service_role;

SELECT pg_temp.patch('public.brand_finance_cash_differences(uuid,integer,integer)'::regprocedure,
  $p$role_name:=brand_finance_private.role_for($p$,
  $p$PERFORM aldeem_people_private.read_gate(p_cafe_id,ARRAY['pos-active-shifts','branch-pos-management','finance-treasuries']);role_name:=brand_finance_private.role_for($p$);
SELECT pg_temp.patch('public.brand_finance_cash_handovers(uuid,integer,integer)'::regprocedure,
  $p$role_name:=brand_finance_private.role_for($p$,
  $p$PERFORM aldeem_people_private.read_gate(p_cafe_id,ARRAY['pos-active-shifts','branch-pos-management','finance-treasuries']);role_name:=brand_finance_private.role_for($p$);
SELECT pg_temp.patch('public.brand_finance_shift_analytics(uuid,uuid)'::regprocedure,
  $p$IF brand_finance_private.role_for($p$,
  $p$PERFORM aldeem_people_private.read_gate(p_cafe_id,ARRAY['pos-active-shifts','branch-pos-management','finance-treasuries']);IF brand_finance_private.role_for($p$);
SELECT pg_temp.patch('public.brand_finance_shift_monitor(uuid,integer,text,date,date,uuid)'::regprocedure,
  $p$managed:=brand_finance_private.role_for($p$,
  $p$PERFORM aldeem_people_private.read_gate(p_cafe_id,ARRAY['pos-active-shifts','branch-pos-management','finance-treasuries']);managed:=brand_finance_private.role_for($p$);
SELECT pg_temp.patch('public.brand_finance_shift_sessions(uuid,text,uuid,jsonb)'::regprocedure,
  $p$role_name:=brand_finance_private.role_for($p$,
  $p$PERFORM aldeem_people_private.read_gate(p_cafe_id,ARRAY['pos-active-shifts','branch-pos-management','finance-treasuries']);role_name:=brand_finance_private.role_for($p$);
SELECT pg_temp.patch('public.brand_finance_terminal_fee_history(uuid,uuid,integer)'::regprocedure,
  $p$r:=brand_finance_private.role_for($p$,
  $p$PERFORM aldeem_people_private.read_gate(p_cafe_id,ARRAY['pos-active-shifts','branch-pos-management','finance-treasuries']);r:=brand_finance_private.role_for($p$);
SELECT pg_temp.patch('public.brand_finance_control_report(uuid)'::regprocedure,
  $p$IF brand_finance_private.role_for($p$,
  $p$PERFORM aldeem_people_private.read_gate(p_cafe_id,ARRAY['finance-reports','overview']);IF brand_finance_private.role_for($p$);
SELECT pg_temp.patch('public.brand_finance_item_sales(uuid,text,uuid)'::regprocedure,
  $p$IF brand_finance_private.role_for($p$,
  $p$PERFORM aldeem_people_private.read_gate(p_cafe_id,ARRAY['finance-reports','overview']);IF brand_finance_private.role_for($p$);
SELECT pg_temp.patch('public.brand_finance_period_sales(uuid,date,date,integer)'::regprocedure,
  $p$IF brand_finance_private.role_for($p$,
  $p$PERFORM aldeem_people_private.read_gate(p_cafe_id,ARRAY['finance-reports','overview']);IF brand_finance_private.role_for($p$);
SELECT pg_temp.patch('public.brand_finance_gl_document(uuid,uuid)'::regprocedure,
  $p$IF brand_finance_private.role_for($p$,
  $p$PERFORM aldeem_people_private.read_gate(p_cafe_id,ARRAY['finance-journal','finance-chart-of-accounts','finance-cost-centers','finance-reports','config-accounting']);IF brand_finance_private.role_for($p$);
SELECT pg_temp.patch('public.brand_finance_gl_events(uuid,uuid,bigint)'::regprocedure,
  $p$IF brand_finance_private.role_for($p$,
  $p$PERFORM aldeem_people_private.read_gate(p_cafe_id,ARRAY['finance-journal','finance-chart-of-accounts','finance-cost-centers','finance-reports','config-accounting']);IF brand_finance_private.role_for($p$);
SELECT pg_temp.patch('public.brand_finance_gl_report(uuid,date,date,uuid,integer)'::regprocedure,
  $p$IF brand_finance_private.role_for($p$,
  $p$PERFORM aldeem_people_private.read_gate(p_cafe_id,ARRAY['finance-journal','finance-chart-of-accounts','finance-cost-centers','finance-reports','config-accounting']);IF brand_finance_private.role_for($p$);
SELECT pg_temp.patch('public.brand_finance_gl_snapshot(uuid,integer)'::regprocedure,
  $p$r:=brand_finance_private.role_for($p$,
  $p$PERFORM aldeem_people_private.read_gate(p_cafe_id,ARRAY['finance-journal','finance-chart-of-accounts','finance-cost-centers','finance-reports','config-accounting']);r:=brand_finance_private.role_for($p$);
SELECT pg_temp.patch('public.brand_finance_journal_activity(uuid,uuid,jsonb)'::regprocedure,
  $p$IF auth.uid() IS NULL OR coalesce(brand_finance_private.role_for($p$,
  $p$PERFORM aldeem_people_private.read_gate(p_cafe_id,ARRAY['finance-journal','finance-chart-of-accounts','finance-cost-centers','finance-reports','config-accounting']);IF auth.uid() IS NULL OR coalesce(brand_finance_private.role_for($p$);
SELECT pg_temp.patch('public.brand_finance_journal_export(uuid,date,date,text,timestamp with time zone,timestamp with time zone,uuid)'::regprocedure,
  $p$IF brand_finance_private.role_for($p$,
  $p$PERFORM aldeem_people_private.read_gate(p_cafe_id,ARRAY['finance-journal','finance-chart-of-accounts','finance-cost-centers','finance-reports','config-accounting']);IF brand_finance_private.role_for($p$);
SELECT pg_temp.patch('public.brand_finance_period_closures(uuid)'::regprocedure,
  $p$role_name:=brand_finance_private.role_for($p$,
  $p$PERFORM aldeem_people_private.read_gate(p_cafe_id,ARRAY['finance-journal','finance-chart-of-accounts','finance-cost-centers','finance-reports','config-accounting']);role_name:=brand_finance_private.role_for($p$);
SELECT pg_temp.patch('public.brand_finance_invoice_amendment_context(uuid,uuid)'::regprocedure,
  $p$IF auth.uid() IS NULL OR coalesce(brand_finance_private.role_for($p$,
  $p$PERFORM aldeem_people_private.read_gate(p_cafe_id,ARRAY['sales-invoices']);IF auth.uid() IS NULL OR coalesce(brand_finance_private.role_for($p$);
SELECT pg_temp.patch('public.brand_finance_invoice_message_statuses(uuid,uuid[])'::regprocedure,
  $p$v_role:=brand_finance_private.role_for($p$,
  $p$PERFORM aldeem_people_private.read_gate(p_cafe_id,ARRAY['sales-invoices','sales-quotes','sales-returns']);v_role:=brand_finance_private.role_for($p$);
SELECT pg_temp.patch('public.brand_finance_recurring_invoices(uuid,uuid,jsonb,integer)'::regprocedure,
  $p$role_name:=brand_finance_private.role_for($p$,
  $p$PERFORM aldeem_people_private.read_gate(p_cafe_id,ARRAY['sales-invoices']);role_name:=brand_finance_private.role_for($p$);
SELECT pg_temp.patch('public.brand_finance_saudi_einvoice_context(uuid)'::regprocedure,
  $p$IF auth.uid() IS NULL OR coalesce(brand_finance_private.role_for($p$,
  $p$PERFORM aldeem_people_private.read_gate(p_cafe_id,ARRAY['config-taxes','sales-invoices','sales-returns']);IF auth.uid() IS NULL OR coalesce(brand_finance_private.role_for($p$);
SELECT pg_temp.patch('public.brand_finance_price_list_activity(uuid,uuid,integer,integer)'::regprocedure,
  $p$role_name := brand_finance_private.role_for($p$,
  $p$PERFORM aldeem_people_private.read_gate(p_cafe_id,ARRAY['config-price-lists','pos-price-management']);role_name := brand_finance_private.role_for($p$);
SELECT pg_temp.patch('public.erp_customer_default_price_list(uuid,uuid)'::regprocedure,
  $p$r:=brand_finance_private.role_for($p$,
  $p$PERFORM aldeem_people_private.read_gate(p_cafe,ARRAY['sales-invoices','sales-quotes','customer-management']);r:=brand_finance_private.role_for($p$);
SELECT pg_temp.patch('public.erp_family_read(uuid)'::regprocedure,
  $p$r:=erp_family_private.role_for($p$,
  $p$PERFORM aldeem_people_private.read_gate(p_cafe,ARRAY['producer-receiving','producer-sales','producer-returns','producer-settlements','producer-accounts']);r:=erp_family_private.role_for($p$);
SELECT pg_temp.patch('public.erp_overview_read(uuid,date,date)'::regprocedure,
  $p$r:=erp_enterprise_private.role_for($p$,
  $p$PERFORM aldeem_people_private.read_gate(c,ARRAY['overview']);r:=erp_enterprise_private.role_for($p$);
SELECT pg_temp.patch('public.erp_branch_monitor(uuid)'::regprocedure,
  $p$r:=erp_enterprise_private.role_for($p$,
  $p$PERFORM aldeem_people_private.read_gate(c,ARRAY['overview','branch-management']);r:=erp_enterprise_private.role_for($p$);
SELECT pg_temp.patch('public.erp_trace_cash(uuid,date,date,uuid,uuid)'::regprocedure,
  $p$r:=erp_enterprise_private.role_for($p$,
  $p$PERFORM aldeem_people_private.read_gate(c,ARRAY['finance-treasuries','finance-reports']);r:=erp_enterprise_private.role_for($p$);
SELECT pg_temp.patch('public.erp_trace_item(uuid,text)'::regprocedure,
  $p$r:=erp_enterprise_private.role_for($p$,
  $p$PERFORM aldeem_people_private.read_gate(c,ARRAY['inventory-products','inventory-warehouses','finance-warehouse-report']);r:=erp_enterprise_private.role_for($p$);
SELECT pg_temp.patch('public.brand_finance_company_invoice(uuid,uuid)'::regprocedure,
  $p$(coalesce(brand_finance_private.role_for(p_cafe_id),'') NOT IN ('owner','manager','accountant') AND NOT aldeem_sales_private.ticked(p_cafe_id,ARRAY['view','create','update']))$p$,
  $p$(coalesce(aldeem_people_private.staff_role(p_cafe_id,brand_finance_private.role_for(p_cafe_id),NULL,NULL),'') NOT IN ('owner','manager','accountant') AND NOT aldeem_sales_private.ticked(p_cafe_id,ARRAY['view','create','update']))$p$);
SELECT pg_temp.patch('public.brand_finance_customer_sale_prices(uuid,uuid,uuid[])'::regprocedure,
  $p$(coalesce(brand_finance_private.role_for(p_cafe_id),'') NOT IN ('owner','manager','accountant') AND NOT aldeem_sales_private.ticked(p_cafe_id,ARRAY['view','create','update']))$p$,
  $p$(coalesce(aldeem_people_private.staff_role(p_cafe_id,brand_finance_private.role_for(p_cafe_id),NULL,NULL),'') NOT IN ('owner','manager','accountant') AND NOT aldeem_sales_private.ticked(p_cafe_id,ARRAY['view','create','update']))$p$);
SELECT pg_temp.patch('public.brand_finance_invoice_order_source(uuid,uuid)'::regprocedure,
  $p$(coalesce(role_name,'') NOT IN('owner','manager','accountant','auditor') AND NOT aldeem_sales_private.ticked(p_cafe_id,ARRAY['view','create','update']))$p$,
  $p$(coalesce(aldeem_people_private.staff_role(p_cafe_id,role_name,NULL,NULL),'') NOT IN('owner','manager','accountant','auditor') AND NOT aldeem_sales_private.ticked(p_cafe_id,ARRAY['view','create','update']))$p$);
SELECT pg_temp.patch('public.brand_finance_invoice_order_source_context(uuid,uuid)'::regprocedure,
  $p$(coalesce(role_name,'') NOT IN('owner','manager','accountant','auditor') AND NOT aldeem_sales_private.ticked(p_cafe_id,ARRAY['view','create','update']))$p$,
  $p$(coalesce(aldeem_people_private.staff_role(p_cafe_id,role_name,NULL,NULL),'') NOT IN('owner','manager','accountant','auditor') AND NOT aldeem_sales_private.ticked(p_cafe_id,ARRAY['view','create','update']))$p$);
SELECT pg_temp.patch('public.brand_finance_issued_line_notes(uuid,uuid)'::regprocedure,
  $p$(coalesce(role_name,'') NOT IN('owner','manager','accountant','auditor') AND NOT aldeem_sales_private.ticked(p_cafe_id,ARRAY['view','create','update']))$p$,
  $p$(coalesce(aldeem_people_private.staff_role(p_cafe_id,role_name,NULL,NULL),'') NOT IN('owner','manager','accountant','auditor') AND NOT aldeem_sales_private.ticked(p_cafe_id,ARRAY['view','create','update']))$p$);
SELECT pg_temp.patch('public.brand_finance_invoice_line_notes(uuid,text,jsonb,integer)'::regprocedure,
  $p$(coalesce(role_name,'') NOT IN('owner','manager','accountant','auditor') AND NOT (p_action IN('get','options') AND$p$,
  $p$(coalesce(CASE WHEN p_action IN('get','options') THEN aldeem_people_private.staff_role(p_cafe_id,role_name,ARRAY['config-sales-invoices'],ARRAY['view','update']) ELSE role_name END,'') NOT IN('owner','manager','accountant','auditor') AND NOT (p_action IN('get','options') AND$p$);
SELECT pg_temp.patch('public.brand_finance_order_sources(uuid,text,jsonb,integer)'::regprocedure,
  $p$(coalesce(role_name,'') NOT IN('owner','manager','accountant','auditor') AND NOT (p_action='get' AND$p$,
  $p$(coalesce(CASE WHEN p_action='get' THEN aldeem_people_private.staff_role(p_cafe_id,role_name,ARRAY['config-sales-invoices'],ARRAY['view','update']) ELSE role_name END,'') NOT IN('owner','manager','accountant','auditor') AND NOT (p_action='get' AND$p$);

COMMIT;
