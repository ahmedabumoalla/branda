-- Khayal Aldeem audit 2026-12-08: sales and stock. Every Aldeem warehouse is a packaging site, and the packaging movement guard
-- only accepted packaging postings, so no sales invoice, cashier sale, purchase, return or pending purchase receipt could move stock
-- in any Aldeem warehouse. The guard now also accepts movements of sale, refund and purchase documents of the same account, and the
-- stock adjustments that receive a purchase or return a sale. Selling from a packaging site follows the site: the owner, a platform
-- administrator in maintenance, an employee granted issue or owner rights on that site, or an active employee of the site's branch.
-- Item creation with the create tick no longer needs a warehouse finance role (same pattern as the unit save). Invoice and cashier
-- product search also finds supplier names, supplier codes, unit template names, packaging, shape, seller, flavor and weight. The item
-- card opens for a platform administrator only in maintenance. The sales settings switches for credit sales and discounts are
-- enforced when an Aldeem sales invoice is issued, not only on the form; the cashier is not affected.
BEGIN;

CREATE FUNCTION pg_temp.patch(p_fn regprocedure, p_anchor text, p_replacement text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE d text := pg_get_functiondef(p_fn); n int := (length(d) - length(replace(d, p_anchor, ''))) / length(p_anchor);
BEGIN
  IF n <> 1 THEN RAISE EXCEPTION 'anchor in % found % times: %', p_fn, n, left(p_anchor, 90); END IF;
  EXECUTE replace(d, p_anchor, p_replacement);
END $$;

-- 1. Packaging movement guard: sales, refunds, purchases and their receipt or return adjustments move stock
SELECT pg_temp.patch($p$aldeem_pack_private.guard_movement()$p$::regprocedure,
  $p$and posting_transaction=txid_current_if_assigned())$p$,
  $p$and posting_transaction=txid_current_if_assigned())
    and not exists(select from public.bf_documents d where d.cafe_id=new.cafe_id and d.id=new.document_id
      and (d.kind in ('sale','refund','purchase')
        or (d.kind='stock_adjust' and exists(select from public.bf_documents s where s.cafe_id=d.cafe_id and s.id=d.reference_id and s.kind in ('sale','refund','purchase')))))$p$);

-- 2. Selling from a packaging site follows the site; a platform administrator in maintenance sells like the owner
SELECT pg_temp.patch($p$erp_inventory_private.sale_warehouse_allowed(uuid,uuid,uuid)$p$::regprocedure,
  $p$DECLARE r text;rule jsonb;mode text;BEGIN$p$,
  $p$DECLARE r text;rule jsonb;mode text;site_branch uuid;BEGIN
 IF a IS NOT NULL AND a=auth.uid() AND public.is_platform_admin() AND brand_finance_private.invoice_settings_maintenance(c) THEN
  RETURN EXISTS(SELECT 1 FROM public.bf_warehouses WHERE cafe_id=c AND id=w AND active);
 END IF;
 IF EXISTS(SELECT 1 FROM aldeem_pack_private.sites WHERE cafe_id=c AND warehouse_id=w) THEN
  SELECT branch_id INTO site_branch FROM aldeem_pack_private.sites WHERE cafe_id=c AND warehouse_id=w;
  RETURN EXISTS(SELECT 1 FROM public.bf_warehouses WHERE cafe_id=c AND id=w AND active) AND (
   EXISTS(SELECT 1 FROM public.cafes WHERE id=c AND owner_user_id=a)
   OR EXISTS(SELECT 1 FROM aldeem_pack_private.access x JOIN public.erp_hr_employees e ON e.cafe_id=x.cafe_id AND e.id=x.employee_id
    WHERE x.cafe_id=c AND x.warehouse_id=w AND e.user_id=a AND e.active AND x.rights && ARRAY['issue','owner']::text[])
   OR (site_branch IS NOT NULL AND EXISTS(SELECT 1 FROM public.erp_hr_employees e WHERE e.cafe_id=c AND e.user_id=a AND e.active AND e.branch_id=site_branch)));
 END IF;$p$);
-- The stock move itself asked a packaging site for the owner right; a sale, a refund or a sales return adjustment there follows the
-- same site rule as the invoice, other movements keep the packaging rights
SELECT pg_temp.patch($p$brand_finance_private.stock_move(uuid,uuid,uuid,uuid,numeric,numeric)$p$::regprocedure,
  $p$IF auth.uid() IS NOT NULL AND NOT erp_inventory_private.warehouse_allowed(p_cafe,p_warehouse,'write') THEN$p$,
  $p$IF auth.uid() IS NOT NULL AND NOT erp_inventory_private.warehouse_allowed(p_cafe,p_warehouse,'write')
  AND NOT (EXISTS(SELECT 1 FROM aldeem_pack_private.sites WHERE cafe_id=p_cafe AND warehouse_id=p_warehouse)
   AND EXISTS(SELECT 1 FROM public.bf_documents d WHERE d.cafe_id=p_cafe AND d.id=p_doc AND (d.kind IN('sale','refund')
    OR (d.kind='stock_adjust' AND EXISTS(SELECT 1 FROM public.bf_documents s WHERE s.cafe_id=d.cafe_id AND s.id=d.reference_id AND s.kind IN('sale','refund')))))
   AND erp_inventory_private.sale_warehouse_allowed(p_cafe,p_warehouse,auth.uid())) THEN$p$);

-- 3. Item creation and import with the employee's create tick, like the unit save
SELECT pg_temp.patch($p$brand_finance_private.execute_before_own_shift_purchase(uuid,text,jsonb,uuid)$p$::regprocedure,
  $p$IF brand_finance_private.role_for(p_cafe_id) NOT IN('owner','manager','warehouse') THEN RAISE EXCEPTION 'لا تملك صلاحية إدارة المخزون'$p$,
  $p$IF brand_finance_private.role_for(p_cafe_id) NOT IN('owner','manager','warehouse') AND NOT employee_access_private.scoped_grant(p_cafe_id) THEN RAISE EXCEPTION 'لا تملك صلاحية إدارة المخزون'$p$);

-- 4. Product search by supplier, supplier code, unit template names and the item's descriptive fields
SELECT pg_temp.patch($p$public.aldeem_invoice_catalog_lookup(uuid,text,uuid[])$p$::regprocedure,
  $p$OR m.payload->>'secondaryName' ILIKE term END$p$,
  $p$OR m.payload->>'secondaryName' ILIKE term OR m.payload->>'packaging' ILIKE term OR m.payload->>'shape' ILIKE term OR m.payload->>'seller' ILIKE term
   OR EXISTS(SELECT 1 FROM aldeem_purchase_private.supplier_items x JOIN public.bf_parties s ON s.cafe_id=x.cafe_id AND s.id=x.supplier_id WHERE x.cafe_id=i.cafe_id AND x.item_id=i.id AND (s.name ILIKE term OR x.supplier_sku ILIKE term))
   OR EXISTS(SELECT 1 FROM public.erp_inventory_catalogs t CROSS JOIN LATERAL jsonb_array_elements(t.payload->'units') u WHERE t.cafe_id=i.cafe_id AND t.id=m.unit_template_id AND u->>'name' ILIKE term) END$p$);
SELECT pg_temp.patch($p$aldeem_pos_private.stock_catalog(uuid,uuid,text)$p$::regprocedure,
  $p$OR b.barcode ILIKE '%'||q||'%')$p$,
  $p$OR b.barcode ILIKE '%'||q||'%'
   OR m.payload->>'flavor' ILIKE '%'||q||'%' OR m.payload->>'weight' ILIKE '%'||q||'%' OR m.payload->>'packaging' ILIKE '%'||q||'%' OR m.payload->>'shape' ILIKE '%'||q||'%' OR m.payload->>'seller' ILIKE '%'||q||'%'
   OR EXISTS(SELECT 1 FROM aldeem_purchase_private.supplier_items x JOIN public.bf_parties s ON s.cafe_id=x.cafe_id AND s.id=x.supplier_id WHERE x.cafe_id=b.cafe_id AND x.item_id=b.id AND (s.name ILIKE '%'||q||'%' OR x.supplier_sku ILIKE '%'||q||'%'))
   OR EXISTS(SELECT 1 FROM public.erp_inventory_catalogs t CROSS JOIN LATERAL jsonb_array_elements(t.payload->'units') u WHERE t.cafe_id=b.cafe_id AND t.id=m.unit_template_id AND u->>'name' ILIKE '%'||q||'%'))$p$);

-- 5. Item card: a platform administrator reads it only in maintenance
SELECT pg_temp.patch($p$public.aldeem_item_card_read(uuid,uuid,date,date,uuid,integer)$p$::regprocedure,
  $p$r = 'owner' OR public.is_platform_admin() OR$p$,
  $p$r = 'owner' OR (public.is_platform_admin() AND brand_finance_private.invoice_settings_maintenance(c)) OR$p$);

-- 6. Sales settings: credit sales and discounts switched off are refused when an Aldeem sales invoice is issued
SELECT pg_temp.patch(fn, $p$IF coalesce(inv->>'paymentKind','') NOT IN ('cash','bank','pos','credit') THEN RAISE EXCEPTION 'Invalid payment'; END IF;$p$,
  $p$IF coalesce(inv->>'paymentKind','') NOT IN ('cash','bank','pos','credit') THEN RAISE EXCEPTION 'Invalid payment'; END IF;
  IF p_source_id IS NULL AND EXISTS (SELECT 1 FROM public.cafes WHERE id=p_cafe_id AND slug='khayal-aldeem') THEN
    IF NOT coalesce((aldeem_sales_private.policy(p_cafe_id)->>'credit')::boolean,false)
      AND (inv->>'paymentKind'='credit' OR (coalesce(nullif(draft.payload#>>'{deposit,value}','')::numeric,0)>0
        AND NOT (draft.payload#>>'{deposit,kind}'='percent' AND nullif(draft.payload#>>'{deposit,value}','')::numeric>=100 AND coalesce((draft.payload#>>'{deposit,paid}')::boolean,false))))
    THEN RAISE EXCEPTION 'البيع الآجل مغلق في إعدادات فواتير المبيعات حصّل قيمة الفاتورة كاملة' USING ERRCODE='22023'; END IF;
    IF NOT coalesce((aldeem_sales_private.policy(p_cafe_id)->>'discounts')::boolean,true)
      AND (EXISTS (SELECT 1 FROM jsonb_array_elements(inv->'lines') x WHERE coalesce(nullif(btrim(x->>'discount'),'')::numeric,0)<>0)
        OR (coalesce((inv->>'discountEnabled')::boolean,true) AND coalesce(nullif(btrim(inv->>'discountValue'),'')::numeric,0)<>0))
    THEN RAISE EXCEPTION 'الخصم مغلق في إعدادات فواتير المبيعات احذف الخصم من البنود والإجمالي' USING ERRCODE='22023'; END IF;
  END IF;$p$)
FROM unnest(ARRAY[
  $p$brand_finance_private.issue_manual_invoice_shipping_actor(uuid,boolean,uuid,uuid,integer,numeric,uuid,text)$p$::regprocedure,
  $p$brand_finance_private.issue_company_invoice_actor(uuid,boolean,uuid,uuid,integer,numeric,uuid,text)$p$::regprocedure]) fn;

COMMIT;
