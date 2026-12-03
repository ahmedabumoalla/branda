-- Khayal Aldeem cashier receipt (written 2026-11-26 as 20261126202000, never applied): the cashier's own receipt read and the
-- card authorization and note on the sale
BEGIN;
CREATE FUNCTION public.aldeem_cashier_receipt(p_cafe uuid,p_point uuid,p_document uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE sale aldeem_pos_private.requests; receipt jsonb; buyer jsonb;
BEGIN
 PERFORM aldeem_pos_private.point(p_cafe,p_point);
 SELECT r.* INTO sale FROM aldeem_pos_private.requests r
 WHERE r.cafe_id=p_cafe AND r.point_id=p_point AND r.action='sale' AND r.document_id IS NOT NULL
 AND (p_document IS NULL OR r.document_id=p_document) ORDER BY r.created_at DESC,r.request_id DESC LIMIT 1;
 IF NOT FOUND THEN RETURN NULL; END IF;
 receipt:=brand_finance_private.customer_message_receipt(p_cafe,sale.document_id);
 IF receipt IS NULL THEN RETURN NULL; END IF;
 receipt:=receipt||jsonb_strip_nulls(jsonb_build_object('receiptSeller',(SELECT to_jsonb(d)->'receipt_seller' FROM public.bf_documents d WHERE d.cafe_id=p_cafe AND d.id=sale.document_id)));
 buyer:=sale.result#>'{directory,customer}';
 IF jsonb_typeof(buyer)='object' THEN
   receipt:=receipt||jsonb_build_object('customerName',coalesce(nullif(buyer->>'legalName',''),buyer->>'name'),
     'customerTaxNumber',buyer->>'taxNumber','customerAddress',buyer->>'address');
 END IF;
 RETURN receipt||jsonb_build_object('cafeId',p_cafe,'documentId',sale.document_id);
END $$;
DO $patch$
DECLARE src text:=pg_get_functiondef('public.aldeem_pos_execute(uuid,text,jsonb,uuid)'::regprocedure);
 needle text:=$anchor$'note','نقطة بيع '||p.name$anchor$;
BEGIN
 IF strpos(src,needle)=0 THEN RAISE EXCEPTION 'Unexpected cashier invoice note';END IF;
 EXECUTE replace(src,needle,$body$'note',concat_ws(' · ','نقطة بيع '||p.name,nullif(left(btrim(p_payload->>'note'),240),''),
  CASE WHEN p_payload->>'method'='card' AND nullif(btrim(p_payload->>'cardAuthorization'),'') IS NOT NULL THEN 'مصادقة الشبكة '||left(btrim(p_payload->>'cardAuthorization'),64) END)$body$);
END $patch$;
REVOKE ALL ON FUNCTION public.aldeem_cashier_receipt(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.aldeem_cashier_receipt(uuid,uuid,uuid) TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
