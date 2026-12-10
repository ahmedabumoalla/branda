BEGIN;
SET LOCAL lock_timeout='2s';
SET LOCAL statement_timeout='30s';
-- Aldeem back-office audit, fork C (2026-12-10): screens of their own for the designer, the print officer and the safety
-- officer, each behind its own ticks that the database checks, and factory ticks that follow the page they were given on.
--   «سجلات سلامة الغذاء» (manufacturing-food-safety): view, create (record), approve (close a deviation after verification)
--   «صور المنتجات» (design-product-images): view, update (set or remove a product photo)
--   «قوالب الطباعة» (design-print-templates): view, create, update, delete print templates of the sales, purchase, finance,
--     stock and factory documents and of the product labels (payroll templates stay with «قوالب الرواتب»)
--   «ملصقات الباركود» (design-print-labels): view (search products and print their barcode labels)
-- Before this an employee whose sign-in carries the auditor portal role (the safety officer) could not record a food safety
-- record whatever his ticks, closing a deviation followed the portal role instead of a tick, and a quality tick alone let its
-- holder add manufacturing orders and start, receive or finish them.

CREATE FUNCTION pg_temp.patch(p_fn regprocedure, p_anchor text, p_replacement text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE d text := pg_get_functiondef(p_fn); n int := (length(d) - length(replace(d, p_anchor, ''))) / length(p_anchor);
BEGIN
  IF n <> 1 THEN RAISE EXCEPTION 'anchor in % found % times: %', p_fn, n, left(p_anchor, 90); END IF;
  EXECUTE replace(d, p_anchor, p_replacement);
END $$;

-- 1. The new pages and their buttons, inserted ahead of the overview rows so every other row stays as it is
SELECT pg_temp.patch('aldeem_people_private.page_matrix()'::regprocedure,
  $p$('overview','view','key','reports.read',NULL),$p$,
  $p$('manufacturing-food-safety','view','page',NULL,NULL),
('manufacturing-food-safety','create','page',NULL,NULL),
('manufacturing-food-safety','approve','page',NULL,NULL),
('design-product-images','view','page',NULL,NULL),
('design-product-images','update','page',NULL,NULL),
('design-print-templates','view','page',NULL,NULL),
('design-print-templates','create','page',NULL,NULL),
('design-print-templates','update','page',NULL,NULL),
('design-print-templates','delete','page',NULL,NULL),
('design-print-labels','view','page',NULL,NULL),
('overview','view','key','reports.read',NULL),$p$);

-- 2. Food safety records: the page's own ticks for Aldeem; every other brand keeps its role checks
SELECT pg_temp.patch('public.erp_food_safety_execute(uuid,text,jsonb)'::regprocedure,
  $p$BEGIN PERFORM aldeem_people_private.section_gate(p_cafe, ARRAY['manufacturing-monitor','manufacturing-operations','manufacturing-quality','manufacturing-quality-reports','manufacturing-batches'], ARRAY['create','update']); $p$,
  $p$BEGIN PERFORM aldeem_people_private.section_gate(p_cafe, CASE WHEN p_action='close' THEN ARRAY['manufacturing-food-safety','manufacturing-quality'] ELSE ARRAY['manufacturing-monitor','manufacturing-operations','manufacturing-quality','manufacturing-food-safety'] END, CASE WHEN p_action='close' THEN ARRAY['approve'] ELSE ARRAY['create','update'] END); $p$);
SELECT pg_temp.patch('public.erp_food_safety_execute(uuid,text,jsonb)'::regprocedure,
  $p$IF r='auditor' THEN RAISE EXCEPTION$p$,
  $p$IF r='auditor' AND c IS DISTINCT FROM aldeem_people_private.cafe() THEN RAISE EXCEPTION$p$);
SELECT pg_temp.patch('public.erp_food_safety_execute(uuid,text,jsonb)'::regprocedure,
  $p$IF r NOT IN('owner','manager') THEN RAISE EXCEPTION$p$,
  $p$IF r NOT IN('owner','manager') AND c IS DISTINCT FROM aldeem_people_private.cafe() THEN RAISE EXCEPTION$p$);
SELECT pg_temp.patch('public.erp_food_safety_read(uuid,date,date,text,uuid)'::regprocedure,
  $p$BEGIN PERFORM aldeem_people_private.section_gate(p_cafe, ARRAY['manufacturing-monitor','manufacturing-operations','manufacturing-quality','manufacturing-quality-reports','manufacturing-batches'], ARRAY['view']); $p$,
  $p$BEGIN PERFORM aldeem_people_private.section_gate(p_cafe, ARRAY['manufacturing-monitor','manufacturing-operations','manufacturing-quality','manufacturing-quality-reports','manufacturing-batches','manufacturing-food-safety'], ARRAY['view']); $p$);
SELECT pg_temp.patch('public.erp_food_safety_read(uuid,date,date,text,uuid)'::regprocedure,
  $p$'canClose',r IN('owner','manager'),$p$,
  $p$'canClose',CASE WHEN c=aldeem_people_private.cafe() THEN aldeem_people_private.section_allowed(c,ARRAY['manufacturing-food-safety','manufacturing-quality'],ARRAY['approve']) ELSE r IN('owner','manager') END,
  'canRecord',CASE WHEN c=aldeem_people_private.cafe() THEN aldeem_people_private.section_allowed(c,ARRAY['manufacturing-monitor','manufacturing-operations','manufacturing-quality','manufacturing-food-safety'],ARRAY['create','update']) ELSE r<>'auditor' END,$p$);

-- 3. Manufacturing documents follow the production pages: adding and editing them needs «إضافة» or «تعديل» on «مراقبة الإنتاج»
--    or «عمليات التصنيع», and starting, receiving materials, returning, finishing, generating, copying or reopening needs
--    «اعتماد» on «عمليات التصنيع». A quality tick keeps the quality stages and food safety records only
SELECT pg_temp.patch('public.erp_manufacturing_save(uuid,text,jsonb,uuid,integer,boolean,uuid)'::regprocedure,
  $p$DECLARE result jsonb;BEGIN PERFORM erp_branch_private.enter($1);$p$,
  $p$DECLARE result jsonb;BEGIN PERFORM aldeem_people_private.section_gate($1, ARRAY['manufacturing-monitor','manufacturing-operations'], ARRAY['create','update']);PERFORM erp_branch_private.enter($1);$p$);
SELECT pg_temp.patch('public.erp_manufacturing_act(uuid,jsonb)'::regprocedure,
  $p$DECLARE result jsonb;BEGIN PERFORM erp_branch_private.enter($1);$p$,
  $p$DECLARE result jsonb;BEGIN PERFORM aldeem_people_private.section_gate($1, CASE WHEN $2->>'action' IN('note','followup','cancel','related-form','custom-fields','delete') THEN ARRAY['manufacturing-monitor','manufacturing-operations'] ELSE ARRAY['manufacturing-operations'] END, CASE WHEN $2->>'action' IN('note','followup','cancel','related-form','custom-fields','delete') THEN ARRAY['create','update'] ELSE ARRAY['approve'] END);PERFORM erp_branch_private.enter($1);$p$);

-- 4. Print templates: «قوالب الطباعة» opens the print templates of these kinds with its own ticks, beside the payroll kinds of
--    «قوالب الرواتب». The access answer stays true only for a command this page or that page covers
CREATE OR REPLACE FUNCTION aldeem_people_private.print_template_kinds() RETURNS text[]
LANGUAGE sql IMMUTABLE SET search_path TO ''
AS $$ SELECT ARRAY['invoice','purchase','expense','receipt','invoice_payment','supplier_payment','requisition','stocktaking','product_label','customer','journal','manufacturing_plan','manufacturing_workstation','manufacturing_routing','manufacturing_overhead'] $$;

CREATE OR REPLACE FUNCTION aldeem_people_private.payroll_template_access(c uuid, p_action text, p_input jsonb) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO ''
AS $$
DECLARE kinds text[] := ARRAY['payroll','payroll_contract','payroll_loan']; printed text[] := aldeem_people_private.print_template_kinds();
  i text := nullif(p_input->>'id',''); k text; found_row boolean;
BEGIN
  IF c IS DISTINCT FROM aldeem_people_private.cafe() OR brand_finance_private.role_for(c) IS NOT DISTINCT FROM 'owner' THEN RETURN false; END IF;
  IF p_action = 'read' THEN RETURN aldeem_people_private.section_allowed(c, ARRAY['config-payroll-templates','design-print-templates'], ARRAY['view']); END IF;
  IF p_action = 'templates' THEN
    RETURN (coalesce(p_input->>'kind','') = ANY (kinds) AND aldeem_people_private.section_allowed(c, ARRAY['config-payroll-templates','employee-payroll'], ARRAY['view']))
      OR (coalesce(p_input->>'kind','') = ANY (printed) AND aldeem_people_private.section_allowed(c, ARRAY['design-print-templates','design-print-labels'], ARRAY['view']));
  END IF;
  IF p_action = 'save' THEN
    SELECT kind INTO k FROM public.erp_document_templates WHERE cafe_id=c AND id::text=i;
    IF coalesce(p_input->>'kind','') = ANY (printed) AND coalesce(p_input->>'channel','') = 'print' THEN
      IF k IS NOT NULL AND k <> ALL (printed) THEN RETURN false; END IF;
      PERFORM aldeem_people_private.section_gate(c, ARRAY['design-print-templates'], ARRAY[CASE WHEN k IS NULL THEN 'create' ELSE 'update' END]);
      RETURN true;
    END IF;
    IF coalesce(p_input->>'kind','') <> ALL (kinds) OR coalesce(p_input->>'channel','') NOT IN('print','email') THEN RETURN false; END IF;
    IF k IS NOT NULL AND k <> ALL (kinds) THEN RETURN false; END IF;
    PERFORM aldeem_people_private.section_gate(c, ARRAY['config-payroll-templates'], ARRAY[CASE WHEN k IS NULL THEN 'create' ELSE 'update' END]);
    RETURN true;
  ELSIF p_action = 'delete' THEN
    SELECT kind INTO k FROM public.erp_document_templates WHERE cafe_id=c AND id::text=i;
    IF k = ANY (printed) AND EXISTS (SELECT 1 FROM public.erp_document_templates WHERE cafe_id=c AND id::text=i AND channel='print') THEN
      PERFORM aldeem_people_private.section_gate(c, ARRAY['design-print-templates'], ARRAY['delete']);
      RETURN true;
    END IF;
    IF k IS NULL OR k <> ALL (kinds) THEN RETURN false; END IF;
    PERFORM aldeem_people_private.section_gate(c, ARRAY['config-payroll-templates'], ARRAY['delete']);
    RETURN true;
  ELSIF p_action = 'rule' THEN
    IF coalesce(p_input->>'entity','') NOT IN('payroll','payroll_contract') OR coalesce(p_input->>'channel','') <> 'email' OR coalesce(p_input->>'recipient','') <> 'employee'
       OR NOT EXISTS (SELECT 1 FROM public.erp_document_templates WHERE cafe_id=c AND id::text=p_input->>'template_id' AND channel='email' AND kind = ANY (kinds)) THEN RETURN false; END IF;
    SELECT true, payload->>'entity' INTO found_row, k FROM public.erp_template_rules WHERE cafe_id=c AND id::text=i;
    IF coalesce(found_row,false) AND coalesce(k,'') NOT IN('payroll','payroll_contract') THEN RETURN false; END IF;
    PERFORM aldeem_people_private.section_gate(c, ARRAY['config-payroll-templates'], ARRAY[CASE WHEN coalesce(found_row,false) THEN 'update' ELSE 'create' END]);
    RETURN true;
  ELSIF p_action = 'rule_delete' THEN
    SELECT payload->>'entity' INTO k FROM public.erp_template_rules WHERE cafe_id=c AND id::text=i;
    IF coalesce(k,'') NOT IN('payroll','payroll_contract') THEN RETURN false; END IF;
    PERFORM aldeem_people_private.section_gate(c, ARRAY['config-payroll-templates'], ARRAY['delete']);
    RETURN true;
  ELSIF p_action IN('retry','cancel') THEN
    SELECT entity INTO k FROM public.erp_template_deliveries WHERE cafe_id=c AND id::text=i;
    IF coalesce(k,'') <> ALL (kinds) THEN RETURN false; END IF;
    PERFORM aldeem_people_private.section_gate(c, ARRAY['config-payroll-templates'], ARRAY['update']);
    RETURN true;
  END IF;
  RETURN false;
END $$;

-- What an Aldeem employee reads of the templates: the payroll templates, rules and messages with «قوالب الرواتب», and the print
-- templates of the kinds above with «قوالب الطباعة»
CREATE OR REPLACE FUNCTION aldeem_people_private.payroll_templates_read(c uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO ''
AS $$ WITH a AS (SELECT aldeem_people_private.section_allowed(c, ARRAY['config-payroll-templates'], ARRAY['view']) payroll,
    aldeem_people_private.section_allowed(c, ARRAY['design-print-templates'], ARRAY['view']) printed)
  SELECT jsonb_build_object(
  'templates', coalesce((SELECT jsonb_agg(to_jsonb(x)-'cafe_id' ORDER BY updated_at DESC) FROM erp_branch_private.erp_document_templates x, a WHERE x.cafe_id=c
     AND (a.payroll AND x.kind IN('payroll','payroll_contract','payroll_loan') OR a.printed AND x.channel='print' AND x.kind = ANY (aldeem_people_private.print_template_kinds()))),'[]'::jsonb),
  'rules', coalesce((SELECT jsonb_agg(payload||jsonb_build_object('revision',revision)) FROM erp_branch_private.erp_template_rules, a WHERE a.payroll AND cafe_id=c AND payload->>'entity' IN('payroll','payroll_contract')),'[]'::jsonb),
  'deliveries', coalesce((SELECT jsonb_agg(to_jsonb(x)-'cafe_id'-'lease_id'-'lease_until'-'values'-'cc'-'bcc' ORDER BY created_at DESC) FROM (SELECT d.* FROM erp_branch_private.erp_template_deliveries d, a WHERE a.payroll AND d.cafe_id=c AND d.entity IN('payroll','payroll_contract','payroll_loan') ORDER BY d.created_at DESC LIMIT 300) x),'[]'::jsonb)) FROM a $$;
REVOKE ALL ON FUNCTION aldeem_people_private.print_template_kinds(), aldeem_people_private.payroll_template_access(uuid,text,jsonb), aldeem_people_private.payroll_templates_read(uuid) FROM PUBLIC, anon, authenticated, service_role;

-- The write flags of the templates read follow either page's ticks
SELECT pg_temp.patch('public.erp_templates(uuid,text,jsonb,uuid)'::regprocedure,
  $p$'canWrite',aldeem_people_private.section_allowed(p_cafe_id,ARRAY['config-payroll-templates'],ARRAY['create','update','delete']),'canCreate',aldeem_people_private.section_allowed(p_cafe_id,ARRAY['config-payroll-templates'],ARRAY['create']),'canUpdate',aldeem_people_private.section_allowed(p_cafe_id,ARRAY['config-payroll-templates'],ARRAY['update']),'canDelete',aldeem_people_private.section_allowed(p_cafe_id,ARRAY['config-payroll-templates'],ARRAY['delete'])$p$,
  $p$'canWrite',aldeem_people_private.section_allowed(p_cafe_id,ARRAY['config-payroll-templates','design-print-templates'],ARRAY['create','update','delete']),'canCreate',aldeem_people_private.section_allowed(p_cafe_id,ARRAY['config-payroll-templates','design-print-templates'],ARRAY['create']),'canUpdate',aldeem_people_private.section_allowed(p_cafe_id,ARRAY['config-payroll-templates','design-print-templates'],ARRAY['update']),'canDelete',aldeem_people_private.section_allowed(p_cafe_id,ARRAY['config-payroll-templates','design-print-templates'],ARRAY['delete'])$p$);

-- 5. Product photos and barcode labels: the products with their code, barcode, unit, sale price, tax and photo, sixty at a time
CREATE OR REPLACE FUNCTION public.aldeem_design_products(p_cafe uuid, p_query text DEFAULT '', p_offset integer DEFAULT 0)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO ''
AS $$
DECLARE q text := btrim(coalesce(p_query,''));
BEGIN
  IF p_cafe IS DISTINCT FROM aldeem_people_private.cafe() OR auth.uid() IS NULL THEN RAISE EXCEPTION 'هذه الصفحة لحساب الديم' USING ERRCODE='42501'; END IF;
  PERFORM aldeem_people_private.section_gate(p_cafe, ARRAY['design-product-images','design-print-labels'], ARRAY['view']);
  IF length(q) > 120 OR p_offset < 0 OR p_offset > 100000 THEN RAISE EXCEPTION 'بحث غير صالح' USING ERRCODE='22023'; END IF;
  RETURN (WITH rows AS (
      SELECT b.id, b.name, coalesce(b.sku,'') sku, coalesce(b.barcode,'') barcode, nullif(b.image_path,'') "imagePath", coalesce(u.name, b.unit, '') unit,
        coalesce(nullif(i.payload->>'salePrice','')::numeric, 0) price, coalesce(nullif(i.payload->>'tax1','')::numeric, s.vat_rate, 0) tax, i.revision
      FROM public.bf_items b JOIN public.erp_inventory_items i ON i.cafe_id=b.cafe_id AND i.item_id=b.id
      LEFT JOIN public.bf_item_units u ON u.cafe_id=b.cafe_id AND u.id=b.unit_id
      LEFT JOIN public.bf_settings s ON s.cafe_id=b.cafe_id
      WHERE b.cafe_id=p_cafe AND b.active AND coalesce(i.status,'active') <> 'archived'
        AND (q='' OR b.name ILIKE '%'||q||'%' OR b.sku ILIKE '%'||q||'%' OR b.barcode ILIKE '%'||q||'%'))
    SELECT jsonb_build_object('total', (SELECT count(*) FROM rows),
      'rows', coalesce((SELECT jsonb_agg(to_jsonb(r) ORDER BY r.name) FROM (SELECT * FROM rows ORDER BY name LIMIT 60 OFFSET p_offset) r),'[]'::jsonb),
      'inclusive', coalesce((SELECT tax_inclusive FROM public.bf_settings WHERE cafe_id=p_cafe), true),
      'canUpdate', aldeem_people_private.section_allowed(p_cafe, ARRAY['design-product-images'], ARRAY['update'])));
END $$;

-- Sets or removes a product photo already stored in the account's private inventory images folder
CREATE OR REPLACE FUNCTION public.aldeem_design_image_set(p_cafe uuid, p_item uuid, p_path text, p_revision integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $$
DECLARE path text := nullif(btrim(coalesce(p_path,'')),''); rev integer;
BEGIN
  IF p_cafe IS DISTINCT FROM aldeem_people_private.cafe() OR auth.uid() IS NULL THEN RAISE EXCEPTION 'هذه الصفحة لحساب الديم' USING ERRCODE='42501'; END IF;
  PERFORM aldeem_people_private.section_gate(p_cafe, ARRAY['design-product-images'], ARRAY['update']);
  IF path IS NOT NULL AND path !~ ('^' || p_cafe::text || '/[0-9a-f-]{36}\.webp$') THEN RAISE EXCEPTION 'مسار الصورة غير صالح' USING ERRCODE='22023'; END IF;
  SELECT revision INTO rev FROM public.erp_inventory_items WHERE cafe_id=p_cafe AND item_id=p_item FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'المنتج غير موجود' USING ERRCODE='42501'; END IF;
  IF rev IS DISTINCT FROM p_revision THEN RAISE EXCEPTION 'تغير المنتج أعد تحميل الصفحة' USING ERRCODE='40001'; END IF;
  UPDATE public.bf_items SET image_path=path WHERE cafe_id=p_cafe AND id=p_item;
  UPDATE public.erp_inventory_items SET payload=CASE WHEN path IS NULL THEN payload-'imagePath' ELSE jsonb_set(payload,'{imagePath}',to_jsonb(path)) END, revision=revision+1
   WHERE cafe_id=p_cafe AND item_id=p_item RETURNING revision INTO rev;
  INSERT INTO public.erp_inventory_events(cafe_id,actor,action,record_id,detail) VALUES(p_cafe,auth.uid(),CASE WHEN path IS NULL THEN 'image_removed' ELSE 'image_set' END,p_item,jsonb_build_object('page','design-product-images','path',path));
  RETURN jsonb_build_object('id',p_item,'revision',rev,'imagePath',path);
END $$;
REVOKE ALL ON FUNCTION public.aldeem_design_products(uuid,text,integer), public.aldeem_design_image_set(uuid,uuid,text,integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.aldeem_design_products(uuid,text,integer), public.aldeem_design_image_set(uuid,uuid,text,integer) TO authenticated;
COMMIT;
