-- User's word of 2026-12-10: a collection voucher in the super admin finance page records the money only and never activates
-- or replaces a brand's subscription; the receipt is optional for collections and payments; each voucher states whether
-- the money moved by bank transfer or cash. Existing vouchers keep their request, subscription and receipt untouched.
BEGIN;
SET LOCAL lock_timeout = '2s';

ALTER TABLE public.platform_finance_entries
  ADD COLUMN IF NOT EXISTS payment_method text
  CONSTRAINT platform_finance_entries_payment_method_check CHECK (payment_method IS NULL OR payment_method IN ('bank_transfer', 'cash'));

ALTER TABLE public.platform_finance_entries
  DROP CONSTRAINT platform_finance_entries_source_check,
  ADD CONSTRAINT platform_finance_entries_source_check
    CHECK (source IN ('manual_subscription', 'subscription_approval', 'manual_payment', 'manual_collection')),
  DROP CONSTRAINT platform_finance_entries_check1,
  ADD CONSTRAINT platform_finance_entries_kind_rules CHECK (
    (kind = 'collection' AND category = 'subscription' AND cafe_id IS NOT NULL AND currency = 'SAR'
      AND (subscription_request_id IS NOT NULL OR (source = 'manual_collection' AND subscription_id IS NULL)))
    OR (kind = 'payment' AND source = 'manual_payment' AND category <> 'subscription'
      AND subscription_request_id IS NULL AND subscription_id IS NULL));

CREATE OR REPLACE FUNCTION public.admin_post_finance_entry(p_id uuid, p_input jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_existing public.platform_finance_entries%ROWTYPE;
  v_cafe_id uuid:=nullif(p_input->>'cafeId','')::uuid;
  v_kind text:=p_input->>'kind';
  v_amount numeric:=(p_input->>'amount')::numeric;
  v_rate numeric:=(p_input->>'exchangeRate')::numeric;
  v_date date:=(p_input->>'date')::date;
  v_receipt text:=nullif(p_input->>'receiptPath','');
  v_method text:=p_input->>'paymentMethod';
  v_party text:=btrim(p_input->>'party');
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_platform_admin() THEN RAISE EXCEPTION 'Forbidden'; END IF;
  IF p_id IS NULL OR p_input IS NULL THEN RAISE EXCEPTION 'Invalid input'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_id::text,0));
  SELECT * INTO v_existing FROM public.platform_finance_entries WHERE id=p_id;
  IF FOUND THEN
    IF v_existing.submission IS DISTINCT FROM p_input THEN RAISE EXCEPTION 'Voucher already exists with different details'; END IF;
    RETURN v_existing.id;
  END IF;
  IF v_kind IS NULL OR v_kind NOT IN ('collection','payment') OR v_amount IS NULL OR v_amount<=0 OR v_amount<>round(v_amount,2)
    OR v_date IS NULL OR v_date>(now() AT TIME ZONE 'Asia/Riyadh')::date OR v_date<'2000-01-01'::date
    OR v_rate IS NULL OR v_rate<>round(v_rate,6) THEN RAISE EXCEPTION 'Invalid amount or date'; END IF;
  IF v_method IS NULL OR v_method NOT IN ('bank_transfer','cash') THEN RAISE EXCEPTION 'Payment method is required'; END IF;
  -- The receipt is optional; one that is sent must be this voucher's own uploaded file
  IF v_receipt IS NOT NULL AND (v_receipt !~ ('^'||p_id::text||'/[0-9a-f]{64}\.(pdf|jpg|png)$')
    OR NOT EXISTS(SELECT 1 FROM storage.objects WHERE bucket_id='platform-finance-receipts' AND name=v_receipt))
    THEN RAISE EXCEPTION 'Receipt unavailable'; END IF;
  IF v_kind='collection' THEN
    IF p_input->>'currency' IS DISTINCT FROM 'SAR' OR v_rate<>1 THEN RAISE EXCEPTION 'Collections use SAR'; END IF;
    SELECT name INTO v_party FROM public.cafes WHERE id=v_cafe_id AND deleted_at IS NULL;
    IF NOT FOUND THEN RAISE EXCEPTION 'Brand unavailable'; END IF;
  ELSIF v_party IS NULL OR v_party='' OR p_input->>'category' IS NULL OR p_input->>'category'='subscription' THEN
    RAISE EXCEPTION 'Missing payment details';
  END IF;
  -- A collection only records the money: no subscription request is created and no subscription is activated or replaced
  INSERT INTO public.platform_finance_entries(id,kind,source,category,party,description,occurred_on,currency,amount,exchange_rate,
    reference,notes,cafe_id,receipt_bucket,receipt_path,payment_method,created_by,submission)
  VALUES(p_id,v_kind,CASE WHEN v_kind='collection' THEN 'manual_collection' ELSE 'manual_payment' END,
    CASE WHEN v_kind='collection' THEN 'subscription' ELSE p_input->>'category' END,v_party,btrim(p_input->>'description'),
    v_date,p_input->>'currency',v_amount,v_rate,COALESCE(p_input->>'reference',''),COALESCE(p_input->>'notes',''),
    CASE WHEN v_kind='collection' THEN v_cafe_id END,
    CASE WHEN v_receipt IS NULL THEN NULL ELSE 'platform-finance-receipts' END,v_receipt,v_method,auth.uid(),p_input);
  PERFORM public.write_audit_log(v_cafe_id,'post_platform_finance_entry','platform_finance_entries',p_id,
    jsonb_build_object('kind',v_kind,'payment_method',v_method,'receipt',v_receipt IS NOT NULL));
  RETURN p_id;
END;
$function$;
COMMIT;
