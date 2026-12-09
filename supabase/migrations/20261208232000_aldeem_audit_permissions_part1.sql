-- Khayal Aldeem permission audit, part 1 (2026-12-08). Each Aldeem function below now follows the owner's ticks, the owner and the
-- maintenance administrator, whatever the employee's finance role card is, and refuses an administrator outside maintenance where
-- the page belongs to the owner:
-- 1. aldeem_purchases_lookup: drops the finance-role purchase gate (the purchases.read key above it is the tick), reports the
--    create, update and approve buttons from the ticked keys, and finds items by supplier name, supplier SKU and unit names
-- 2. aldeem_pos_private.role_for: an active employee of the account opens the POS by his POS page ticks, not his finance role
-- 3. rpc_keys: closing one's own POS shift needs the shift create key, a supervisor close keeps the approve key
-- 4. aldeem_pos_execute: saving POS prices follows the «إدارة الأسعار» update tick alone
-- 5. aldeem_pos_private.seller_editor: the «إعدادات نقاط البيع الرئيسية» update tick also edits seller definitions
-- 6. erp_mfg_form_private: manufacturing forms accept the manufacturing page ticks
-- 7. aldeem_pricing_private.owner: the maintenance administrator counts as the owner for discounts
-- 8. aldeem_franchise_write: adding a partner, product or agreement needs that page's create tick, editing needs its update tick
-- 9. aldeem_seller_directory: lists the account's active employees by employee ID for POS seller definitions
-- 10. page_matrix, mirrored from lib/aldeem/page-permissions.ts: manufacturing-operations approve, organization update also grants
--     organization approve, finance-treasuries update and delete. Every Aldeem employee is re-synced at the end
BEGIN;

CREATE FUNCTION pg_temp.patch(p_fn regprocedure, p_anchor text, p_replacement text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE d text := pg_get_functiondef(p_fn); n int := (length(d) - length(replace(d, p_anchor, ''))) / length(p_anchor);
BEGIN
  IF n <> 1 THEN RAISE EXCEPTION 'anchor in % found % times: %', p_fn, n, left(p_anchor, 90); END IF;
  EXECUTE replace(d, p_anchor, p_replacement);
END $$;

-- 1. Purchases lookup
SELECT pg_temp.patch($p$public.aldeem_purchases_lookup(uuid,text,text,text,integer,uuid,uuid[])$p$::regprocedure,
  $p$  PERFORM erp_purchase_private.authorize(c);
$p$, $p$  -- Aldeem staff reach purchases by their ticked action keys (checked above), whatever their finance role card is
$p$);
SELECT pg_temp.patch($p$public.aldeem_purchases_lookup(uuid,text,text,text,integer,uuid,uuid[])$p$::regprocedure,
  $p$permissions := jsonb_build_object('canCreate',erp_purchase_private.allowed(c,'create'),
    'canUpdate',erp_purchase_private.allowed(c,'update'),'canApprove',erp_purchase_private.allowed(c,'approve'));$p$,
  $p$permissions := jsonb_build_object('canCreate',employee_access_private.allows(c,'purchases.create',false),
    'canUpdate',employee_access_private.allows(c,'purchases.update',false),'canApprove',employee_access_private.allows(c,'purchases.approve',false));$p$);
SELECT pg_temp.patch($p$public.aldeem_purchases_lookup(uuid,text,text,text,integer,uuid,uuid[])$p$::regprocedure,
  $p$OR position(q IN coalesce(x.barcode,''))>0) END)$p$,
  $p$OR position(q IN coalesce(x.barcode,''))>0
          OR position(lower(q) IN lower(coalesce(x.unit,'')))>0
          OR EXISTS(SELECT 1 FROM aldeem_purchase_private.supplier_items si
            JOIN public.bf_parties sp ON sp.cafe_id=si.cafe_id AND sp.id=si.supplier_id AND sp.kind='supplier'
            WHERE si.cafe_id=c AND si.item_id=x.id
              AND (position(lower(q) IN lower(coalesce(sp.name,'')))>0 OR position(lower(q) IN lower(coalesce(si.supplier_sku,'')))>0))
          OR EXISTS(SELECT 1 FROM public.erp_inventory_items um
            JOIN public.erp_inventory_catalogs ut ON ut.cafe_id=um.cafe_id AND ut.id=um.unit_template_id
            CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(ut.payload->'units')='array' THEN ut.payload->'units' ELSE '[]'::jsonb END) u
            WHERE um.cafe_id=c AND um.item_id=x.id AND position(lower(q) IN lower(coalesce(u->>'name','')))>0)) END)$p$);

-- 2. POS entry by ticks
SELECT pg_temp.patch($p$aldeem_pos_private.role_for(uuid)$p$::regprocedure,
  $p$IF auth.uid() IS NULL OR r IS NULL OR r NOT IN ('owner', 'manager', 'cashier') OR NOT EXISTS$p$,
  $p$IF auth.uid() IS NULL OR r IS NULL OR (r NOT IN ('owner', 'manager', 'cashier') AND NOT EXISTS (SELECT 1 FROM public.erp_hr_employees e WHERE e.cafe_id = c AND e.user_id = auth.uid() AND e.active)) OR NOT EXISTS$p$);

-- 3. Closing one's own shift
SELECT pg_temp.patch($p$employee_access_private.rpc_keys(uuid,text,jsonb)$p$::regprocedure,
  $p$WHEN 'shift_close' THEN ks:=ARRAY[CASE WHEN p->>'supervisorClose'='true' THEN 'shifts.approve' ELSE 'shifts.update' END];$p$,
  $p$WHEN 'shift_close' THEN ks:=ARRAY[CASE WHEN p->>'supervisorClose'='true' THEN 'shifts.approve' WHEN EXISTS(SELECT 1 FROM public.cafes WHERE id=c AND slug='khayal-aldeem') AND EXISTS(SELECT 1 FROM public.bf_shifts s WHERE s.cafe_id=c AND s.id=nullif(p->>'shiftId','')::uuid AND s.user_id=auth.uid()) THEN 'shifts.create' ELSE 'shifts.update' END];$p$);

-- 4. POS prices by the price management tick
SELECT pg_temp.patch($p$public.aldeem_pos_execute(uuid,text,jsonb,uuid)$p$::regprocedure,
  $p$IF p_action='prices' THEN IF r NOT IN('owner','manager') OR NOT aldeem_people_private.section_allowed(c, ARRAY['pos-price-management'], ARRAY['update']) THEN$p$,
  $p$IF p_action='prices' THEN IF NOT aldeem_people_private.section_allowed(c, ARRAY['pos-price-management'], ARRAY['update']) THEN$p$);

-- 5. Seller definitions by the main POS settings update tick
SELECT pg_temp.patch($p$aldeem_pos_private.seller_editor(uuid,uuid,boolean)$p$::regprocedure,
  $p$IF NOT aldeem_people_private.section_allowed(c, ARRAY['branch-pos-management'], CASE WHEN p_write THEN ARRAY['approve'] ELSE ARRAY['view','approve'] END)$p$,
  $p$IF NOT aldeem_people_private.section_allowed(c, ARRAY['branch-pos-management'], CASE WHEN p_write THEN ARRAY['approve'] ELSE ARRAY['view','approve'] END)
    AND NOT aldeem_people_private.section_allowed(c, ARRAY['pos-main-settings'], ARRAY['update'])$p$);

-- 6. Manufacturing forms by the manufacturing page ticks (the ERP manufacturing permission is still checked after)
SELECT pg_temp.patch($p$erp_mfg_form_private.authorize(uuid,text)$p$::regprocedure,
  $p$OR r IS NULL OR r NOT IN('owner','manager','accountant','auditor') OR(a<>'read' AND r='auditor') OR(a='settings' AND r<>'owner') THEN$p$,
  $p$OR r IS NULL OR ((r NOT IN('owner','manager','accountant','auditor') OR(a<>'read' AND r='auditor')) AND NOT aldeem_people_private.section_allowed(c, ARRAY['manufacturing-monitor','manufacturing-operations','manufacturing-quality','manufacturing-quality-reports','manufacturing-batches'], CASE WHEN a='read' THEN ARRAY['view'] ELSE ARRAY['create','update'] END)) OR(a='settings' AND r<>'owner') THEN$p$);
SELECT pg_temp.patch($p$erp_mfg_form_private.allowed(uuid,jsonb,text)$p$::regprocedure,
  $p$AND (a='read' OR brand_finance_private.role_for(c) IN('owner','manager','accountant'))$p$,
  $p$AND (a='read' OR brand_finance_private.role_for(c) IN('owner','manager','accountant') OR aldeem_people_private.section_allowed(c, ARRAY['manufacturing-monitor','manufacturing-operations','manufacturing-quality','manufacturing-quality-reports','manufacturing-batches'], ARRAY['create','update']))$p$);

-- 7. Discounts: the maintenance administrator acts as the owner
SELECT pg_temp.patch($p$aldeem_pricing_private.owner(uuid)$p$::regprocedure,
  $p$WHERE id = c AND owner_user_id = auth.uid())$p$,
  $p$WHERE id = c AND owner_user_id = auth.uid())
  OR (EXISTS (SELECT 1 FROM public.profiles WHERE id = auth.uid() AND role = 'platform_admin' AND status = 'active') AND brand_finance_private.invoice_settings_maintenance(c))$p$);

-- 8. Franchise records by the create or update tick of their own page
SELECT pg_temp.patch($p$public.aldeem_franchise_write(uuid,jsonb)$p$::regprocedure,
  $p$ IF r.id IS NULL AND (p->>'revision')::integer<>0 THEN RAISE EXCEPTION 'السجل غير موجود' USING ERRCODE='40001';END IF;$p$,
  $p$ IF r.id IS NULL AND (p->>'revision')::integer<>0 THEN RAISE EXCEPTION 'السجل غير موجود' USING ERRCODE='40001';END IF;
 IF NOT aldeem_people_private.section_allowed(c, ARRAY[CASE k WHEN 'partner' THEN 'franchise-partners' WHEN 'product' THEN 'franchise-products' ELSE 'franchise-agreements' END], ARRAY[CASE WHEN r.id IS NULL THEN 'create' ELSE 'update' END]) THEN RAISE EXCEPTION 'إضافة أو تعديل هذا السجل ليست ضمن صلاحياتك' USING ERRCODE='42501'; END IF;$p$);

-- 9. Seller directory: the account's active employees by employee ID
CREATE FUNCTION public.aldeem_seller_directory(p_page integer DEFAULT 1) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO ''
AS $f$
DECLARE c uuid := aldeem_people_private.cafe(); pg int := coalesce(p_page, 1);
BEGIN
  IF auth.uid() IS NULL OR NOT aldeem_people_private.section_allowed(c, ARRAY['pos-main-settings','branch-pos-management'], ARRAY['view','update','approve']) THEN
    RAISE EXCEPTION 'تعريف البائعين ليس ضمن صلاحياتك' USING ERRCODE = '42501';
  END IF;
  IF pg NOT BETWEEN 1 AND 100000 THEN RAISE EXCEPTION 'رقم الصفحة غير صالح'; END IF;
  RETURN jsonb_build_object(
    'total', (SELECT count(*) FROM public.erp_hr_employees WHERE cafe_id = c AND active),
    'employees', coalesce((SELECT jsonb_agg(jsonb_build_object('id', s.id, 'code', s.code,
        'name', btrim(concat_ws(' ', nullif(s.first_name, ''), nullif(s.payload->>'middleName', ''), nullif(s.last_name, ''))),
        'branch', coalesce(s.branch_name, ''), 'phone', coalesce(nullif(s.payload->>'mobile', ''), s.payload->>'phone', ''))
        ORDER BY s.first_name, s.last_name, s.id)
      FROM (SELECT e.id, e.code, e.first_name, e.last_name, e.payload, b.name AS branch_name
        FROM public.erp_hr_employees e LEFT JOIN public.branches b ON b.cafe_id = e.cafe_id AND b.id = e.branch_id
        WHERE e.cafe_id = c AND e.active ORDER BY e.first_name, e.last_name, e.id OFFSET (pg - 1) * 50 LIMIT 50) s), '[]'::jsonb));
END $f$;
REVOKE ALL ON FUNCTION public.aldeem_seller_directory(integer) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.aldeem_seller_directory(integer) TO authenticated;

-- 10. Page matrix rows, mirrored from lib/aldeem/page-permissions.ts
SELECT pg_temp.patch($p$aldeem_people_private.page_matrix()$p$::regprocedure,
  $p$('manufacturing-operations','update','erp','manufacturing','update'),$p$,
  $p$('manufacturing-operations','update','erp','manufacturing','update'),
('manufacturing-operations','approve','erp','manufacturing','approve'),$p$);
SELECT pg_temp.patch($p$aldeem_people_private.page_matrix()$p$::regprocedure,
  $p$('employee-departments','update','erp','organization','update'),$p$,
  $p$('employee-departments','update','erp','organization','update'),
('employee-departments','update','erp','organization','approve'),$p$);
SELECT pg_temp.patch($p$aldeem_people_private.page_matrix()$p$::regprocedure,
  $p$('employee-designations','update','erp','organization','update'),$p$,
  $p$('employee-designations','update','erp','organization','update'),
('employee-designations','update','erp','organization','approve'),$p$);
SELECT pg_temp.patch($p$aldeem_people_private.page_matrix()$p$::regprocedure,
  $p$('employee-types','update','erp','organization','update'),$p$,
  $p$('employee-types','update','erp','organization','update'),
('employee-types','update','erp','organization','approve'),$p$);
SELECT pg_temp.patch($p$aldeem_people_private.page_matrix()$p$::regprocedure,
  $p$('finance-treasuries','create','erp','finance','create'),$p$,
  $p$('finance-treasuries','create','erp','finance','create'),
('finance-treasuries','update','key','finance.update',NULL),
('finance-treasuries','update','erp','finance','update'),
('finance-treasuries','delete','key','finance.delete',NULL),
('finance-treasuries','delete','erp','finance','delete'),$p$);

DO $resync$
DECLARE e uuid;
BEGIN
  FOR e IN SELECT id FROM public.erp_hr_employees WHERE cafe_id = aldeem_people_private.cafe() LOOP
    PERFORM aldeem_people_private.sync_role(e); PERFORM aldeem_people_private.sync_staff(e);
  END LOOP;
END $resync$;

COMMIT;
