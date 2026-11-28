BEGIN;
SET LOCAL lock_timeout='5s';

ALTER TABLE public.cafe_loyalty_programs ADD COLUMN points_credit jsonb
  CHECK (points_credit IS NULL OR (
    jsonb_typeof(points_credit)='object' AND points_credit ?& ARRAY['valueSar','minPoints','maxPoints']
    AND points_credit - 'valueSar' - 'minPoints' - 'maxPoints' = '{}'::jsonb
    AND jsonb_typeof(points_credit->'valueSar')='number'
    AND jsonb_typeof(points_credit->'minPoints')='number' AND jsonb_typeof(points_credit->'maxPoints')='number'
    AND (points_credit->>'valueSar')::numeric BETWEEN 0.01 AND 1000000
    AND (points_credit->>'valueSar')::numeric = round((points_credit->>'valueSar')::numeric,2)
    AND (points_credit->>'minPoints') ~ '^[1-9][0-9]{0,9}$'
    AND (points_credit->>'maxPoints') ~ '^[1-9][0-9]{0,9}$'
    AND (points_credit->>'maxPoints')::numeric BETWEEN (points_credit->>'minPoints')::numeric AND 1000000000
  ));

DROP TRIGGER validate_points_program ON public.cafe_loyalty_programs;
CREATE TRIGGER validate_points_program BEFORE INSERT OR UPDATE OF points_mode,points_milestones,points_rate_quantity,points_rate_sar,points_credit
  ON public.cafe_loyalty_programs FOR EACH ROW EXECUTE FUNCTION loyalty_read_private.validate_points_program();

CREATE OR REPLACE FUNCTION public.save_loyalty_points_terms(
  p_cafe_id uuid, p_mode text, p_rate_sar numeric, p_rate_quantity integer,
  p_milestones jsonb, p_expected jsonb, p_credit jsonb
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  program public.cafe_loyalty_programs;
  saved jsonb;
BEGIN
  IF auth.uid() IS NULL OR p_cafe_id IS NULL
    OR NOT EXISTS (SELECT 1 FROM public.cafes WHERE id=p_cafe_id AND deleted_at IS NULL)
    OR platform_access_private.service_enabled(p_cafe_id,'loyalty') IS NOT TRUE
    OR (public.is_cafe_owner(p_cafe_id) OR public.is_platform_admin()) IS NOT TRUE THEN
    RAISE EXCEPTION 'Loyalty settings denied' USING ERRCODE='42501';
  END IF;
  IF p_mode IS NULL OR p_mode NOT IN ('stamps','points') THEN RAISE EXCEPTION 'Invalid mode' USING ERRCODE='22023'; END IF;
  INSERT INTO public.cafe_loyalty_programs(cafe_id) VALUES(p_cafe_id) ON CONFLICT(cafe_id) DO NOTHING;
  SELECT * INTO STRICT program FROM public.cafe_loyalty_programs WHERE cafe_id=p_cafe_id FOR UPDATE;
  saved := jsonb_build_object('mode',program.points_mode,'rateSar',program.points_rate_sar,
    'rateQuantity',program.points_rate_quantity,'milestones',program.points_milestones);
  saved := saved || jsonb_strip_nulls(jsonb_build_object('credit',program.points_credit));
  IF p_mode='points' AND saved=(jsonb_strip_nulls(jsonb_build_object('credit',p_credit)) || jsonb_build_object('mode',p_mode,'rateSar',p_rate_sar,
    'rateQuantity',p_rate_quantity,'milestones',p_milestones)) THEN RETURN; END IF;
  IF p_expected IS NOT NULL AND p_expected IS DISTINCT FROM saved THEN
    -- A stale editor needs owner review. Serialization errors trigger automatic retries.
    RAISE EXCEPTION 'Loyalty settings changed' USING ERRCODE='PT409', DETAIL=saved::text;
  END IF;
  IF p_mode='stamps' THEN
    UPDATE public.cafe_loyalty_programs SET points_mode='stamps',updated_at=clock_timestamp()
      WHERE cafe_id=p_cafe_id AND points_mode<>'stamps';
    RETURN;
  END IF;
  IF p_rate_sar IS NULL OR p_rate_sar NOT BETWEEN 0.01 AND 1000000 OR p_rate_sar<>round(p_rate_sar,2)
    OR p_rate_quantity IS NULL OR p_rate_quantity NOT BETWEEN 1 AND 1000000
    OR jsonb_typeof(p_milestones) IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'Invalid points settings' USING ERRCODE='22023'; END IF;
  UPDATE public.cafe_loyalty_programs SET points_mode=p_mode,points_rate_sar=p_rate_sar,points_rate_quantity=p_rate_quantity,
    points_milestones=p_milestones,points_credit=p_credit,updated_at=clock_timestamp() WHERE cafe_id=p_cafe_id;
END $$;

REVOKE ALL ON FUNCTION public.save_loyalty_points_terms(uuid,text,numeric,integer,jsonb,jsonb,jsonb) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.save_loyalty_points_terms(uuid,text,numeric,integer,jsonb,jsonb,jsonb) TO authenticated;

-- Legacy editors cannot silently turn off an active credit policy.
CREATE OR REPLACE FUNCTION public.save_loyalty_points_program(p_cafe_id uuid,p_mode text,p_rate_sar numeric,p_rate_quantity integer,p_milestones jsonb,p_expected jsonb DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF auth.uid() IS NULL OR platform_access_private.service_enabled(p_cafe_id,'loyalty') IS NOT TRUE
    OR (public.is_cafe_owner(p_cafe_id) OR public.is_platform_admin()) IS NOT TRUE THEN
    RAISE EXCEPTION 'Loyalty settings denied' USING ERRCODE='42501';
  END IF;
  INSERT INTO public.cafe_loyalty_programs(cafe_id) VALUES(p_cafe_id) ON CONFLICT(cafe_id) DO NOTHING;
  PERFORM 1 FROM public.cafe_loyalty_programs WHERE cafe_id=p_cafe_id FOR UPDATE;
  IF EXISTS(SELECT 1 FROM public.cafe_loyalty_programs WHERE cafe_id=p_cafe_id AND points_credit IS NOT NULL) THEN
    RAISE EXCEPTION 'Reload points settings' USING ERRCODE='PT409';
  END IF;
  PERFORM public.save_loyalty_points_terms(p_cafe_id,p_mode,p_rate_sar,p_rate_quantity,p_milestones,p_expected,NULL);
END $$;

-- Preserve the existing authorization, single-use approvals, card lock and receipt transaction.
DO $migration$
DECLARE edit record; definition text;
BEGIN
 FOR edit IN SELECT * FROM (VALUES
    ('loyalty_read_private.validate_points_program()',$old$IF NEW.points_mode='stamps'$old$,$new$IF NEW.points_credit IS NULL AND (TG_OP='INSERT' OR OLD.points_credit IS NULL) AND NEW.points_mode='stamps'$new$),
    ('loyalty_read_private.validate_points_program()',$old$CASE WHEN NEW.points_mode='points' THEN 1$old$,$new$CASE WHEN NEW.points_mode='points' AND NEW.points_credit IS NULL THEN 1$new$),
    ('brand_finance_private.loyalty_customer_balance(uuid,uuid)',$old$CASE WHEN program.points_mode = 'points' THEN ($old$,$new$CASE WHEN program.points_mode = 'points' AND program.points_credit IS NULL THEN ($new$),
    ('public.get_loyalty_brand_read_snapshot(text)',$old$'points_milestones',p.points_milestones$old$,$new$'points_credit',p.points_credit,'points_milestones',p.points_milestones$new$),
    ('loyalty_read_private.run_card_points(text,text,text,uuid,numeric,numeric,integer,integer,text,integer)',$old$    payload:=jsonb_build_object('kind'$old$,$new$    IF p_operation='spend_points' AND p_amount_sar IS NOT NULL THEN
      IF p_amount_sar NOT BETWEEN 0.01 AND 1000000 OR p_amount_sar<>round(p_amount_sar,2)
        OR p_expected_rate_sar IS NULL OR p_expected_rate_sar NOT BETWEEN 0.01 AND 1000000
        OR p_expected_rate_sar<>round(p_expected_rate_sar,2) OR p_expected_balance IS NULL THEN
        RAISE EXCEPTION 'Invalid invoice redemption' USING ERRCODE='22023';
      END IF;
      intent:=intent||jsonb_build_object('invoiceSar',p_amount_sar,'valueSar',p_expected_rate_sar,
        'discountSar',p_cost*p_expected_rate_sar,'remainingSar',p_amount_sar-p_cost*p_expected_rate_sar);
    END IF;
    payload:=jsonb_build_object('kind'$new$),
    ('loyalty_read_private.run_card_points(text,text,text,uuid,numeric,numeric,integer,integer,text,integer)',$old$OR NOT (prior.result @> intent)$old$,$new$OR (prior.result ? 'discountSar')<>(intent ? 'discountSar') OR NOT (prior.result @> intent)$new$),
    ('loyalty_read_private.run_card_points(text,text,text,uuid,numeric,numeric,integer,integer,text,integer)',$old$IF NOT (cached.payload @> payload)$old$,$new$IF (cached.payload ? 'discountSar')<>(intent ? 'discountSar') OR NOT (cached.payload @> payload)$new$),
    ('loyalty_read_private.run_card_points(text,text,text,uuid,numeric,numeric,integer,integer,text,integer)',$old$'status','points_options','cardCode'$old$,$new$'status','points_options','credit',program.points_credit,'cardCode'$new$),
    ('loyalty_read_private.run_card_points(text,text,text,uuid,numeric,numeric,integer,integer,text,integer)',$old$IF NOT (program.points_milestones @>$old$,$new$IF p_amount_sar IS NOT NULL THEN
      IF program.points_credit IS NULL OR (program.points_credit->>'valueSar')::numeric <> p_expected_rate_sar THEN
        RETURN jsonb_build_object('ok',false,'errorCode','points_terms_changed'); END IF;
      IF p_cost NOT BETWEEN (program.points_credit->>'minPoints')::integer AND (program.points_credit->>'maxPoints')::integer THEN
        RETURN jsonb_build_object('ok',false,'errorCode','points_credit_limit'); END IF;
      IF p_cost*p_expected_rate_sar > p_amount_sar THEN RETURN jsonb_build_object('ok',false,'errorCode','discount_exceeds_invoice'); END IF;
    ELSIF program.points_credit IS NOT NULL OR NOT (program.points_milestones @>$new$),
    ('loyalty_read_private.run_card_points(text,text,text,uuid,numeric,numeric,integer,integer,text,integer)',$old$'redeemedByCashierId',session_row.cashier_id)) RETURNING$old$,$new$'redeemedByCashierId',session_row.cashier_id)||intent) RETURNING$new$)
 ) AS changes(signature,needle,replacement) LOOP
   definition:=pg_get_functiondef(edit.signature::regprocedure);
   IF array_length(string_to_array(definition,edit.needle),1) IS DISTINCT FROM 2 THEN
     RAISE EXCEPTION 'Unexpected definition: %',edit.signature;
   END IF;
   EXECUTE replace(definition,edit.needle,edit.replacement);
 END LOOP;
 definition:=pg_get_functiondef('loyalty_read_private.run_card_points(text,text,text,uuid,numeric,numeric,integer,integer,text,integer)'::regprocedure);
 EXECUTE replace(definition,'points_options(program.points_milestones,balance)',
   'points_options(CASE WHEN program.points_credit IS NULL THEN program.points_milestones ELSE ''[]''::jsonb END,balance)');
END $migration$;

CREATE FUNCTION public.redeem_loyalty_invoice_credit(p_session_token text,p_card_code text,p_request_id uuid,p_cost integer,
  p_invoice_sar numeric,p_value_sar numeric,p_expected_balance integer)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER STRICT SET search_path='' AS $$
 SELECT loyalty_read_private.card_points('spend_points',p_session_token,p_card_code,p_request_id,p_invoice_sar,p_value_sar,
   NULL,p_cost,'خصم من الفاتورة',p_expected_balance)
$$;
REVOKE ALL ON FUNCTION public.redeem_loyalty_invoice_credit(text,text,uuid,integer,numeric,numeric,integer) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.redeem_loyalty_invoice_credit(text,text,uuid,integer,numeric,numeric,integer) TO service_role;
NOTIFY pgrst,'reload schema';
COMMIT;
