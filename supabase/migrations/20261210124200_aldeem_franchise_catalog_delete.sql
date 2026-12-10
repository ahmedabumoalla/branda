BEGIN;
SET LOCAL lock_timeout='2s';
SET LOCAL statement_timeout='30s';
-- Aldeem back-office audit, fork C (2026-12-10)
-- 1. Franchise products linked a partner to a menu product, but Aldeem sells from one inventory catalogue and has no
--    menu products, so no franchise product could be chosen or saved. The product search, the register and the save
--    check now read the active products of the inventory catalogue (bf_items with an active erp_inventory_items product)
-- 2. Franchise records had no delete. Each franchise page gets its own «حذف» tick that the database checks.
--    A partner that still has products or agreements is refused: delete those first or set the partner inactive.
--    Settlements are payments in the original finance ledger and are never deleted here

CREATE FUNCTION pg_temp.patch(p_fn regprocedure, p_anchor text, p_replacement text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE d text := pg_get_functiondef(p_fn); n int := (length(d) - length(replace(d, p_anchor, ''))) / length(p_anchor);
BEGIN
  IF n <> 1 THEN RAISE EXCEPTION 'anchor in % found % times: %', p_fn, n, left(p_anchor, 90); END IF;
  EXECUTE replace(d, p_anchor, p_replacement);
END $$;

SELECT pg_temp.patch('aldeem_people_private.page_matrix()'::regprocedure,
  $p$('franchise-agreements','update','page',NULL,NULL),$p$,
  $p$('franchise-agreements','update','page',NULL,NULL),
('franchise-partners','delete','page',NULL,NULL),
('franchise-products','delete','page',NULL,NULL),
('franchise-agreements','delete','page',NULL,NULL),$p$);

SELECT pg_temp.patch('public.aldeem_franchise_read(uuid,text,text,integer,uuid)'::regprocedure,
  $p$SELECT m.id,m.name FROM public.menu_products m WHERE m.cafe_id=c AND m.deleted_at IS NULL
   AND (b IS NULL OR m.branch_id IS NULL OR m.branch_id=b) AND(q='' OR position(lower(q) IN lower(m.name))>0) ORDER BY m.name,m.id LIMIT 30$p$,
  $p$SELECT m.id,m.name FROM public.bf_items m JOIN public.erp_inventory_items ei ON ei.cafe_id=m.cafe_id AND ei.item_id=m.id AND ei.kind='product' AND ei.status='active'
   WHERE m.cafe_id=c AND m.active AND(q='' OR position(lower(q) IN lower(m.name))>0 OR position(lower(q) IN lower(coalesce(m.sku,'')))>0) ORDER BY m.name,m.id LIMIT 30$p$);

SELECT pg_temp.patch('public.aldeem_franchise_read(uuid,text,text,integer,uuid)'::regprocedure,
  $p$LEFT JOIN public.menu_products m ON m.cafe_id=c AND m.id=f.product_id$p$,
  $p$LEFT JOIN public.bf_items m ON m.cafe_id=c AND m.id=f.product_id$p$);

SELECT pg_temp.patch('public.aldeem_franchise_write(uuid,jsonb)'::regprocedure,
  $p$IF k='product' AND NOT EXISTS(SELECT 1 FROM public.menu_products m WHERE m.cafe_id=c AND m.deleted_at IS NULL AND m.id=(p->>'productId')::uuid AND(b IS NULL OR m.branch_id IS NULL OR m.branch_id=b)) THEN$p$,
  $p$IF k='product' AND NOT EXISTS(SELECT 1 FROM public.bf_items m JOIN public.erp_inventory_items ei ON ei.cafe_id=m.cafe_id AND ei.item_id=m.id AND ei.kind='product' AND ei.status='active' WHERE m.cafe_id=c AND m.active AND m.id=(p->>'productId')::uuid) THEN$p$);

CREATE FUNCTION public.aldeem_franchise_delete(p_cafe uuid, p_id uuid, p_revision integer)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $function$
DECLARE r aldeem_franchise_private.records; b uuid;
BEGIN
  PERFORM aldeem_franchise_private.authorize(p_cafe);
  PERFORM erp_branch_private.enter(p_cafe); b:=erp_branch_private.current_branch(p_cafe);
  SELECT * INTO r FROM aldeem_franchise_private.records WHERE cafe_id=p_cafe AND id=p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'السجل غير موجود' USING ERRCODE='42501'; END IF;
  PERFORM aldeem_people_private.section_gate(p_cafe, ARRAY[CASE r.kind WHEN 'partner' THEN 'franchise-partners' WHEN 'product' THEN 'franchise-products' ELSE 'franchise-agreements' END], ARRAY['delete']);
  IF NOT EXISTS(SELECT 1 FROM public.bf_parties x WHERE x.cafe_id=p_cafe AND x.id=coalesce(r.party_id,(SELECT f.party_id FROM aldeem_franchise_private.records f WHERE f.cafe_id=p_cafe AND f.id=r.partner_id))
      AND erp_branch_private.row_allowed(p_cafe,b,to_jsonb(x),'customer')) THEN RAISE EXCEPTION 'السجل خارج نطاق فرعك' USING ERRCODE='42501'; END IF;
  IF r.revision IS DISTINCT FROM p_revision THEN RAISE EXCEPTION 'تغير السجل أعد تحميله' USING ERRCODE='40001'; END IF;
  IF r.kind='partner' AND EXISTS(SELECT 1 FROM aldeem_franchise_private.records f WHERE f.cafe_id=p_cafe AND f.partner_id=r.id) THEN
    RAISE EXCEPTION 'للشريك منتجات أو اتفاقيات احذفها أولًا أو اجعل الشريك غير نشط'; END IF;
  DELETE FROM aldeem_franchise_private.records WHERE cafe_id=p_cafe AND id=p_id;
  RETURN jsonb_build_object('id',p_id,'deleted',true);
END $function$;
REVOKE ALL ON FUNCTION public.aldeem_franchise_delete(uuid,uuid,integer) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.aldeem_franchise_delete(uuid,uuid,integer) TO authenticated;

COMMIT;
