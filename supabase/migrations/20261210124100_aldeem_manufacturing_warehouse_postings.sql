BEGIN;
SET LOCAL lock_timeout='2s';
SET LOCAL statement_timeout='30s';

-- Every Aldeem warehouse is a guarded site: a stock movement is accepted only inside a posting the warehouse
-- functions open. Manufacturing posted its material issues, returns, finished output and reopen reversals
-- straight through stock_move, so the guard refused them in every Aldeem warehouse and no order could run.
-- The manufacturing action now opens a batch posting for the warehouse it moves, for this transaction only,
-- after checking the person's own right in that warehouse: issue to take materials or reverse output,
-- receipt to return materials or receive the finished product. The owner and maintenance keep full access
CREATE OR REPLACE FUNCTION public.erp_manufacturing_act(p_cafe_id uuid, p_command jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$DECLARE result jsonb; act text:=$2->>'action'; aldeem boolean; full_access boolean; w uuid; need text; postings uuid[]:='{}'; pid uuid;
BEGIN PERFORM aldeem_people_private.section_gate($1, CASE WHEN act IN('note','followup','cancel','related-form','custom-fields','delete') THEN ARRAY['manufacturing-monitor','manufacturing-operations'] ELSE ARRAY['manufacturing-operations'] END, CASE WHEN act IN('note','followup','cancel','related-form','custom-fields','delete') THEN ARRAY['create','update'] ELSE ARRAY['approve'] END);PERFORM erp_branch_private.enter($1);PERFORM erp_branch_private.assert_context($1);PERFORM erp_branch_private.assert_input($1,$2);
 aldeem:=EXISTS(SELECT 1 FROM public.cafes WHERE id=$1 AND slug='khayal-aldeem' AND deleted_at IS NULL);
 IF aldeem AND $2->>'kind'='orders' AND act IN('receive','return','finish','reopen') THEN
  full_access:=EXISTS(SELECT 1 FROM public.cafes WHERE id=$1 AND owner_user_id=auth.uid())
   OR (EXISTS(SELECT 1 FROM public.profiles WHERE id=auth.uid() AND role='platform_admin' AND status='active') AND brand_finance_private.invoice_settings_maintenance($1));
  need:=CASE WHEN act IN('receive','reopen') THEN 'issue' ELSE 'receipt' END;
  FOR w IN
   SELECT nullif($2->>'warehouseId','')::uuid WHERE act<>'reopen'
   UNION SELECT DISTINCT m.warehouse_id FROM public.bf_movements m JOIN public.erp_mfg_orders o ON o.cafe_id=m.cafe_id AND m.document_id=o.output_document_id
    WHERE act='reopen' AND o.cafe_id=$1 AND o.id=nullif($2->>'id','')::uuid
  LOOP
   CONTINUE WHEN w IS NULL OR NOT EXISTS(SELECT 1 FROM aldeem_pack_private.sites WHERE cafe_id=$1 AND warehouse_id=w);
   IF NOT full_access AND NOT need=ANY(aldeem_pack_private.rights($1,w)) THEN
    RAISE EXCEPTION '%', CASE need WHEN 'issue' THEN 'لا تملك صلاحية الصرف من هذا المستودع' ELSE 'لا تملك صلاحية الاستلام في هذا المستودع' END USING ERRCODE='42501';
   END IF;
   pid:=gen_random_uuid();postings:=postings||pid;
   INSERT INTO aldeem_pack_private.batch_postings(cafe_id,doc_id,warehouse_id,posting_transaction) VALUES($1,pid,w,txid_current());
  END LOOP;
 END IF;
 result:=erp_branch_private.erp_manufacturing_act_before_scope($1,$2);
 IF cardinality(postings)>0 THEN DELETE FROM aldeem_pack_private.batch_postings WHERE cafe_id=$1 AND doc_id=ANY(postings); END IF;
 RETURN result; END$function$;

REVOKE ALL ON FUNCTION public.erp_manufacturing_act(uuid,jsonb) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.erp_manufacturing_act(uuid,jsonb) TO authenticated;

COMMIT;
