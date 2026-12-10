BEGIN;
SET LOCAL lock_timeout='2s';
SET LOCAL statement_timeout='30s';
-- A voucher made from a recurring schedule was numbered REC-<schedule uuid>-<date>, 51 characters that filled the voucher list
-- It now carries the source voucher's number, the date and four characters of the schedule, such as RCP-A1-20261210-ba13
CREATE OR REPLACE FUNCTION erp_finance_private.generate_schedule(c uuid, i uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$DECLARE s public.erp_finance_schedules;v public.erp_finance_vouchers;n uuid;d date;next_d date;step interval;BEGIN
 PERFORM erp_finance_private.authorize(c,'create');SELECT * INTO s FROM public.erp_finance_schedules WHERE cafe_id=c AND id=i FOR UPDATE;IF NOT FOUND OR NOT s.active OR s.next_date>(now() AT TIME ZONE 'Asia/Riyadh')::date THEN RAISE EXCEPTION 'التكرار غير نشط أو لم يحن موعده';END IF;
 IF s.auto_post THEN PERFORM erp_finance_private.authorize(c,'approve');END IF;
 SELECT * INTO v FROM public.erp_finance_vouchers WHERE cafe_id=c AND id=s.source_voucher;IF v.status='reversed' THEN RAISE EXCEPTION 'السند المصدر معكوس';END IF;
 d:=s.next_date;SELECT voucher_id INTO n FROM public.erp_finance_occurrences WHERE cafe_id=c AND schedule_id=i AND dated=d;
 IF n IS NULL THEN n:=erp_finance_private.save_voucher(c,v.payload||jsonb_build_object('id',NULL,'revision',0,'date',d,'code',left(coalesce(nullif(btrim(v.code),''),'REC'),40)||'-'||to_char(d,'YYYYMMDD')||'-'||left(i::text,4),'customValues','{}'::jsonb));INSERT INTO public.erp_finance_occurrences VALUES(c,i,d,n);IF s.auto_post THEN PERFORM erp_finance_private.post_voucher(c,n);END IF;END IF;
 step:=CASE s.frequency WHEN 'weekly' THEN interval '7 days' WHEN 'biweekly' THEN interval '14 days' WHEN 'fourweekly' THEN interval '28 days' WHEN 'monthly' THEN interval '1 month' WHEN 'bimonthly' THEN interval '2 months' WHEN 'quarterly' THEN interval '3 months' WHEN 'semiannual' THEN interval '6 months' WHEN 'annual' THEN interval '1 year' ELSE interval '2 years' END;
 next_d:=(d+step)::date;UPDATE public.erp_finance_schedules SET next_date=CASE WHEN until_date IS NOT NULL AND next_d>until_date THEN next_date ELSE next_d END,active=(until_date IS NULL OR next_d<=until_date),revision=revision+1,last_error='' WHERE cafe_id=c AND id=i;
 PERFORM erp_finance_private.event(c,i,'generated',jsonb_build_object('voucherId',n,'date',d,'posted',s.auto_post));RETURN jsonb_build_object('voucherId',n);
END $function$;
COMMIT;
