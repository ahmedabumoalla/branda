-- Subscription invoices and quotes are issued by Branda under the freelance certificate from 2026-12-08 (user's word).
-- The seller is shown by the certificate's number and issuer only, never the holder's name. A freelancer is not VAT
-- registered, so new documents carry no tax: net = total = the amount entered, tax 0, taxRate 0.
-- Documents issued before keep their stored seller and tax untouched; the renderer draws them as issued.
-- Signatures, grants and input validation are unchanged. The 'taxInclusive' key is still required by the validation
-- (the admin pages send false) and is stored as false.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='60s';

CREATE OR REPLACE FUNCTION subscription_invoice_private.branda_seller() RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path='' AS $$
 SELECT jsonb_build_object('name','برندة','cr','','vatNumber','','nationalAddress','','buildingNumber','','additionalNumber','',
  'district','','city','','postalCode','','country','المملكة العربية السعودية',
  'certificate','FL-573469763','certificateIssuer','وزارة الموارد البشرية والتنمية الاجتماعية','email','support@barndaksa.com');
$$;
REVOKE ALL ON FUNCTION subscription_invoice_private.branda_seller() FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.admin_issue_subscription_invoice(p_id uuid,p_input jsonb) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE actor uuid:=auth.uid(); existing public.platform_subscription_invoices%ROWTYPE;
 customer jsonb; line jsonb; lines jsonb:='[]'; plan_name text; plan_id text; months integer; amount bigint;
 due_date date; net bigint; tax bigint; total bigint; sum_net bigint:=0; sum_tax bigint:=0; sum_total bigint:=0;
 seq bigint; stamp timestamptz; invoice_number text; seller jsonb; k text;
BEGIN
 IF actor IS NULL OR NOT EXISTS(SELECT 1 FROM public.profiles WHERE id=actor AND role='platform_admin' AND status='active') THEN RAISE EXCEPTION 'INVOICE_ADMIN_REQUIRED' USING ERRCODE='42501'; END IF;
 IF p_id IS NULL THEN RAISE EXCEPTION 'INVALID_INVOICE'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('subscription-invoice:'||p_id::text,0));
 SELECT * INTO existing FROM public.platform_subscription_invoices WHERE id=p_id;
 IF FOUND THEN
  IF existing.created_by<>actor OR existing.submission IS DISTINCT FROM p_input THEN RAISE EXCEPTION 'INVOICE_REQUEST_CHANGED'; END IF;
  RETURN existing.id;
 END IF;
 IF jsonb_typeof(p_input) IS DISTINCT FROM 'object' OR jsonb_typeof(p_input->'customer') IS DISTINCT FROM 'object'
  OR jsonb_typeof(p_input->'lines') IS DISTINCT FROM 'array' OR jsonb_typeof(p_input->'taxInclusive') IS DISTINCT FROM 'boolean'
  OR (p_input-ARRAY['customer','lines','taxInclusive','dueDate'])<>'{}'::jsonb THEN RAISE EXCEPTION 'INVALID_INVOICE'; END IF;
 customer:=p_input->'customer';
 IF customer-ARRAY['name','cr','vatNumber','nationalAddress','buildingNumber','additionalNumber','district','city','postalCode','country']<>'{}'::jsonb THEN RAISE EXCEPTION 'INVALID_CUSTOMER'; END IF;
 FOREACH k IN ARRAY ARRAY['name','cr','vatNumber','nationalAddress','buildingNumber','additionalNumber','district','city','postalCode','country'] LOOP
  IF jsonb_typeof(customer->k) IS DISTINCT FROM 'string' OR length(customer->>k)>160 THEN RAISE EXCEPTION 'INVALID_CUSTOMER'; END IF;
 END LOOP;
 IF length(btrim(customer->>'name')) NOT BETWEEN 2 AND 160 OR length(btrim(customer->>'country')) NOT BETWEEN 2 AND 100
  OR customer->>'cr' !~ '^(|[0-9]{10})$' OR customer->>'vatNumber' !~ '^(|3[0-9]{13}3)$'
  OR customer->>'buildingNumber' !~ '^[0-9]{0,4}$' OR customer->>'additionalNumber' !~ '^[0-9]{0,4}$'
  OR customer->>'postalCode' !~ '^(|[0-9]{5})$' THEN RAISE EXCEPTION 'INVALID_CUSTOMER'; END IF;
 IF coalesce(p_input->>'dueDate','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN RAISE EXCEPTION 'INVALID_INVOICE_DATE'; END IF;
 due_date:=(p_input->>'dueDate')::date;
 IF jsonb_array_length(p_input->'lines') NOT BETWEEN 1 AND 8 THEN RAISE EXCEPTION 'INVALID_INVOICE_LINES'; END IF;
 FOR line IN SELECT value FROM jsonb_array_elements(p_input->'lines') LOOP
  IF jsonb_typeof(line) IS DISTINCT FROM 'object' OR line-ARRAY['planId','months','amountCents']<>'{}'::jsonb
   OR jsonb_typeof(line->'planId') IS DISTINCT FROM 'string' OR jsonb_typeof(line->'months') IS DISTINCT FROM 'number'
   OR jsonb_typeof(line->'amountCents') IS DISTINCT FROM 'number' OR line->>'amountCents' !~ '^[0-9]{1,10}$'
   OR line->>'months' NOT IN('1','3','6','9','12') THEN RAISE EXCEPTION 'INVALID_INVOICE_LINES'; END IF;
  plan_id:=line->>'planId';months:=(line->>'months')::integer;amount:=(line->>'amountCents')::bigint;
  IF amount NOT BETWEEN 0 AND 9999999999 THEN RAISE EXCEPTION 'INVALID_INVOICE_AMOUNT'; END IF;
  SELECT name INTO plan_name FROM public.platform_plans WHERE id=plan_id AND active FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'INVOICE_PLAN_UNAVAILABLE'; END IF;
  net:=amount;tax:=0;total:=amount;sum_net:=sum_net+net;sum_tax:=sum_tax+tax;sum_total:=sum_total+total;
  lines:=lines||jsonb_build_array(jsonb_build_object('planId',plan_id,'planName',plan_name,'months',months,'amountCents',amount,
   'description','اشتراك '||plan_name||' لمدة '||CASE months WHEN 1 THEN 'شهر' WHEN 12 THEN 'سنة' ELSE months::text||' أشهر' END,
   'netCents',net,'taxCents',tax,'totalCents',total));
 END LOOP;
 UPDATE subscription_invoice_private.counter SET last_number=last_number+1,last_issued_at=greatest(clock_timestamp(),last_issued_at+interval '1 microsecond')
 WHERE singleton RETURNING last_number,last_issued_at INTO seq,stamp;
 invoice_number:='INV-'||to_char(stamp AT TIME ZONE 'Asia/Riyadh','YYYY-MMDD')||'-'||lpad(seq::text,greatest(6,length(seq::text)),'0');
 seller:=subscription_invoice_private.branda_seller();
 INSERT INTO public.platform_subscription_invoices(id,invoice_number,issued_at,customer_name,total_cents,submission,created_by,data)
 VALUES(p_id,invoice_number,stamp,btrim(customer->>'name'),sum_total,p_input,actor,jsonb_build_object(
  'id',p_id,'number',invoice_number,'issuedAt',to_char(stamp AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),'dueDate',due_date,
  'seller',seller,'customer',customer,'taxInclusive',false,'taxRate',0,'lines',lines,'netCents',sum_net,'taxCents',sum_tax,'totalCents',sum_total,'templateVersion',1));
 RETURN p_id;
END $$;
REVOKE ALL ON FUNCTION public.admin_issue_subscription_invoice(uuid,jsonb) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.admin_issue_subscription_invoice(uuid,jsonb) TO authenticated;

CREATE OR REPLACE FUNCTION subscription_invoice_private.quote_values(p_input jsonb) RETURNS jsonb LANGUAGE plpgsql SET search_path='' AS $$
DECLARE line jsonb;lines jsonb:='[]';customer jsonb;valid_date date;name text;months integer;qty numeric;unit_price bigint;amount bigint;net bigint;tax bigint;total bigint;sum_net bigint:=0;sum_tax bigint:=0;sum_total bigint:=0;
BEGIN
 IF jsonb_typeof(p_input) IS DISTINCT FROM 'object' OR p_input-ARRAY['customer','validUntil','taxInclusive','lines','scopeWork']<>'{}'::jsonb
 OR jsonb_typeof(p_input->'taxInclusive') IS DISTINCT FROM 'boolean' OR jsonb_typeof(p_input->'lines') IS DISTINCT FROM 'array'
 OR jsonb_typeof(p_input->'scopeWork') IS DISTINCT FROM 'string' OR length(p_input->>'scopeWork')>12000
 OR coalesce(p_input->>'validUntil','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN RAISE EXCEPTION 'INVALID_QUOTE';END IF;
 customer:=subscription_invoice_private.quote_customer(p_input->'customer');valid_date:=(p_input->>'validUntil')::date;
 IF to_char(valid_date,'YYYY-MM-DD')<>p_input->>'validUntil' OR jsonb_array_length(p_input->'lines') NOT BETWEEN 1 AND 20 THEN RAISE EXCEPTION 'INVALID_QUOTE';END IF;
 FOR line IN SELECT value FROM jsonb_array_elements(p_input->'lines') LOOP
  IF jsonb_typeof(line) IS DISTINCT FROM 'object' OR jsonb_typeof(line->'name') IS DISTINCT FROM 'string' OR length(btrim(line->>'name')) NOT BETWEEN 1 AND 200 THEN RAISE EXCEPTION 'INVALID_QUOTE_LINE';END IF;
  name:=btrim(line->>'name');
  IF line->>'kind'='subscription' THEN
   IF line-ARRAY['kind','name','months','amountCents']<>'{}'::jsonb OR jsonb_typeof(line->'months') IS DISTINCT FROM 'number' OR line->>'months' !~ '^[0-9]{1,3}$'
   OR jsonb_typeof(line->'amountCents') IS DISTINCT FROM 'number' OR line->>'amountCents' !~ '^[0-9]{1,10}$' THEN RAISE EXCEPTION 'INVALID_QUOTE_LINE';END IF;
   months:=(line->>'months')::integer;qty:=1;amount:=(line->>'amountCents')::bigint;unit_price:=amount;
   IF months NOT BETWEEN 1 AND 120 THEN RAISE EXCEPTION 'INVALID_QUOTE_LINE';END IF;
  ELSIF line->>'kind'='item' THEN
   IF line-ARRAY['kind','name','quantity','unitPriceCents']<>'{}'::jsonb OR jsonb_typeof(line->'quantity') IS DISTINCT FROM 'number'
   OR jsonb_typeof(line->'unitPriceCents') IS DISTINCT FROM 'number' OR line->>'unitPriceCents' !~ '^[0-9]{1,10}$' THEN RAISE EXCEPTION 'INVALID_QUOTE_LINE';END IF;
   qty:=(line->>'quantity')::numeric;unit_price:=(line->>'unitPriceCents')::bigint;months:=0;
   IF qty<=0 OR qty>1000000 OR qty<>round(qty,3) THEN RAISE EXCEPTION 'INVALID_QUOTE_LINE';END IF;
   amount:=round(qty*unit_price)::bigint;
  ELSE RAISE EXCEPTION 'INVALID_QUOTE_LINE';END IF;
  IF amount NOT BETWEEN 0 AND 9999999999 OR unit_price NOT BETWEEN 0 AND 9999999999 THEN RAISE EXCEPTION 'INVALID_QUOTE_AMOUNT';END IF;
  net:=amount;tax:=0;total:=amount;sum_net:=sum_net+net;sum_tax:=sum_tax+tax;sum_total:=sum_total+total;
  lines:=lines||jsonb_build_array(jsonb_build_object('planId','','planName',name,'kind',line->>'kind','quantity',qty,'unitPriceCents',unit_price,'months',months,'amountCents',amount,
   'description',CASE WHEN months>0 THEN 'اشتراك '||name||' لمدة '||CASE months WHEN 1 THEN 'شهر' WHEN 12 THEN 'سنة' ELSE months::text||' أشهر' END ELSE name END,
   'netCents',net,'taxCents',tax,'totalCents',total));
 END LOOP;
 RETURN jsonb_build_object('customer',customer,'dueDate',valid_date,'taxInclusive',false,'taxRate',0,'lines',lines,'scopeWork',btrim(p_input->>'scopeWork'),'netCents',sum_net,'taxCents',sum_tax,'totalCents',sum_total,'templateVersion',1);
END $$;
REVOKE ALL ON FUNCTION subscription_invoice_private.quote_values(jsonb) FROM PUBLIC,anon,authenticated,service_role;

-- A saved revision always carries the Branda seller: an older quote revised from now on is reissued without tax
CREATE OR REPLACE FUNCTION public.admin_save_subscription_quote(p_id uuid,p_request_id uuid,p_revision integer,p_input jsonb) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE actor uuid:=auth.uid();existing public.platform_subscription_quotes;previous subscription_invoice_private.quote_requests;values_json jsonb;request_json jsonb;stamp timestamptz;created timestamptz;seq bigint;number text;rev integer;seller jsonb;
BEGIN
 IF actor IS NULL OR NOT EXISTS(SELECT 1 FROM public.profiles WHERE id=actor AND role='platform_admin' AND status='active') THEN RAISE EXCEPTION 'QUOTE_ADMIN_REQUIRED' USING ERRCODE='42501';END IF;
 IF p_id IS NULL OR p_request_id IS NULL OR p_revision IS NULL OR p_revision<0 THEN RAISE EXCEPTION 'INVALID_QUOTE';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('subscription-quote-request:'||p_request_id::text,0));
 request_json:=jsonb_build_object('revision',p_revision,'draft',p_input);
 SELECT * INTO previous FROM subscription_invoice_private.quote_requests WHERE id=p_request_id;
 IF FOUND THEN
  IF previous.actor<>actor OR previous.quote_id<>p_id OR previous.operation<>'save' OR previous.input IS DISTINCT FROM request_json THEN RAISE EXCEPTION 'QUOTE_REQUEST_CHANGED';END IF;
  RETURN previous.result_id;
 END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('subscription-quote:'||p_id::text,0));
 SELECT * INTO existing FROM public.platform_subscription_quotes WHERE id=p_id FOR UPDATE;
 IF FOUND THEN
  IF existing.converted_invoice_id IS NOT NULL THEN RAISE EXCEPTION 'QUOTE_ALREADY_CONVERTED';END IF;
  IF existing.revision<>p_revision THEN RAISE EXCEPTION 'QUOTE_STALE';END IF;
  rev:=existing.revision+1;number:=existing.quote_number;created:=existing.created_at;
 ELSE
  IF p_revision<>0 THEN RAISE EXCEPTION 'QUOTE_STALE';END IF;
  rev:=1;created:=clock_timestamp();
  UPDATE subscription_invoice_private.quote_counter SET last_number=last_number+1 WHERE singleton RETURNING last_number INTO seq;
  number:='QT-'||to_char(created AT TIME ZONE 'Asia/Riyadh','YYYY-MMDD')||'-'||lpad(seq::text,greatest(6,length(seq::text)),'0');
 END IF;
 values_json:=subscription_invoice_private.quote_values(p_input);stamp:=clock_timestamp();
 seller:=subscription_invoice_private.branda_seller();
 values_json:=values_json||jsonb_build_object('id',p_id,'number',number,'issuedAt',to_char(created AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),'updatedAt',to_char(stamp AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),'seller',seller,'documentKind','quote','revision',rev,'convertedInvoiceId',NULL,'draft',p_input);
 IF rev=1 THEN
  INSERT INTO public.platform_subscription_quotes(id,quote_number,created_at,updated_at,customer_name,total_cents,revision,data,submission,created_by,updated_by)
  VALUES(p_id,number,created,stamp,values_json->'customer'->>'name',(values_json->>'totalCents')::bigint,rev,values_json,p_input,actor,actor);
 ELSE
  UPDATE public.platform_subscription_quotes SET updated_at=stamp,customer_name=values_json->'customer'->>'name',total_cents=(values_json->>'totalCents')::bigint,revision=rev,data=values_json,submission=p_input,updated_by=actor WHERE id=p_id;
 END IF;
 INSERT INTO subscription_invoice_private.quote_requests(id,quote_id,actor,operation,input,result_id) VALUES(p_request_id,p_id,actor,'save',request_json,p_id);
 RETURN p_id;
END $$;

-- The invoice is always computed again from the quote's saved draft with the Branda seller and no tax. A quote saved
-- before 2026-12-08 with VAT therefore converts to an invoice of the amounts entered, without the VAT it showed
CREATE OR REPLACE FUNCTION public.admin_convert_subscription_quote(p_id uuid,p_request_id uuid,p_revision integer,p_customer jsonb,p_due_date text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE actor uuid:=auth.uid();quote public.platform_subscription_quotes;previous subscription_invoice_private.quote_requests;request_json jsonb;customer jsonb;due_date date;invoice_id uuid;seq bigint;stamp timestamptz;number text;invoice jsonb;values_json jsonb;
BEGIN
 IF actor IS NULL OR NOT EXISTS(SELECT 1 FROM public.profiles WHERE id=actor AND role='platform_admin' AND status='active') THEN RAISE EXCEPTION 'QUOTE_ADMIN_REQUIRED' USING ERRCODE='42501';END IF;
 IF p_id IS NULL OR p_request_id IS NULL OR p_revision IS NULL OR p_revision<1 THEN RAISE EXCEPTION 'INVALID_QUOTE';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('subscription-quote-request:'||p_request_id::text,0));
 request_json:=jsonb_build_object('revision',p_revision,'customer',p_customer,'dueDate',p_due_date);
 SELECT * INTO previous FROM subscription_invoice_private.quote_requests WHERE id=p_request_id;
 IF FOUND THEN
  IF previous.actor<>actor OR previous.quote_id<>p_id OR previous.operation<>'convert' OR previous.input IS DISTINCT FROM request_json THEN RAISE EXCEPTION 'QUOTE_REQUEST_CHANGED';END IF;
  RETURN previous.result_id;
 END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('subscription-quote:'||p_id::text,0));
 SELECT * INTO quote FROM public.platform_subscription_quotes WHERE id=p_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'QUOTE_NOT_FOUND';END IF;
 IF quote.converted_invoice_id IS NOT NULL THEN
  IF quote.conversion_submission IS DISTINCT FROM request_json THEN RAISE EXCEPTION 'QUOTE_ALREADY_CONVERTED';END IF;
  INSERT INTO subscription_invoice_private.quote_requests(id,quote_id,actor,operation,input,result_id) VALUES(p_request_id,p_id,actor,'convert',request_json,quote.converted_invoice_id);
  RETURN quote.converted_invoice_id;
 END IF;
 IF quote.revision<>p_revision THEN RAISE EXCEPTION 'QUOTE_STALE';END IF;
 customer:=subscription_invoice_private.quote_customer(p_customer);
 IF coalesce(p_due_date,'') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN RAISE EXCEPTION 'INVALID_QUOTE_DATE';END IF;
 due_date:=p_due_date::date;IF to_char(due_date,'YYYY-MM-DD')<>p_due_date THEN RAISE EXCEPTION 'INVALID_QUOTE_DATE';END IF;
 values_json:=subscription_invoice_private.quote_values(quote.data->'draft');
 UPDATE subscription_invoice_private.counter SET last_number=last_number+1,last_issued_at=greatest(clock_timestamp(),last_issued_at+interval '1 microsecond') WHERE singleton RETURNING last_number,last_issued_at INTO seq,stamp;
 invoice_id:=gen_random_uuid();number:='INV-'||to_char(stamp AT TIME ZONE 'Asia/Riyadh','YYYY-MMDD')||'-'||lpad(seq::text,greatest(6,length(seq::text)),'0');
 invoice:=values_json||jsonb_build_object('id',invoice_id,'number',number,'issuedAt',to_char(stamp AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),'seller',subscription_invoice_private.branda_seller(),'customer',customer,'dueDate',due_date,'sourceQuoteNumber',quote.quote_number);
 INSERT INTO public.platform_subscription_invoices(id,invoice_number,issued_at,customer_name,total_cents,data,submission,created_by)
 VALUES(invoice_id,number,stamp,customer->>'name',(values_json->>'totalCents')::bigint,invoice,jsonb_build_object('sourceQuoteId',p_id,'sourceQuoteRevision',quote.revision,'conversion',request_json),actor);
 UPDATE public.platform_subscription_quotes SET converted_invoice_id=invoice_id,conversion_submission=request_json,updated_at=stamp,updated_by=actor,revision=revision+1,
  data=data||jsonb_build_object('convertedInvoiceId',invoice_id,'revision',revision+1,'updatedAt',to_char(stamp AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"')) WHERE id=p_id;
 INSERT INTO subscription_invoice_private.quote_requests(id,quote_id,actor,operation,input,result_id) VALUES(p_request_id,p_id,actor,'convert',request_json,invoice_id);
 RETURN invoice_id;
END $$;
REVOKE ALL ON FUNCTION public.admin_save_subscription_quote(uuid,uuid,integer,jsonb),public.admin_convert_subscription_quote(uuid,uuid,integer,jsonb,text) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.admin_save_subscription_quote(uuid,uuid,integer,jsonb),public.admin_convert_subscription_quote(uuid,uuid,integer,jsonb,text) TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
