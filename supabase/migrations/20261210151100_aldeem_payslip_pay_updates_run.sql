BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '30s';

-- Paying one payslip on its own left its run at the old paid amount and still «معتمد», so the run kept offering «صرف»
-- and the payroll totals were wrong. The run now follows its payslips: paid is their sum, and it is «مدفوع» once no
-- payslip waits for payment (the mirror of 20261210150100, which fixed the reversal)
DO $pay$
DECLARE d text := pg_get_functiondef('erp_payroll_private.pay(uuid,uuid,uuid,date)'::regprocedure);
  o1 text := $o$ UPDATE public.erp_payroll_records SET paid=amount,status='paid',payment_id=doc,revision=revision+1 WHERE id=r.id;$o$;
  n1 text := $n$ UPDATE public.erp_payroll_records SET paid=amount,status='paid',payment_id=doc,revision=revision+1 WHERE id=r.id;
 IF r.kind='payslip' AND r.run_id IS NOT NULL THEN
  UPDATE public.erp_payroll_records x SET paid=(SELECT coalesce(sum(s.paid),0) FROM public.erp_payroll_records s WHERE s.cafe_id=p_cafe AND s.run_id=x.id AND s.status='paid'),
   status=CASE WHEN NOT EXISTS(SELECT 1 FROM public.erp_payroll_records s WHERE s.cafe_id=p_cafe AND s.run_id=x.id AND s.status NOT IN('paid','cancelled')) THEN 'paid' ELSE x.status END,revision=x.revision+1
   WHERE x.cafe_id=p_cafe AND x.id=r.run_id AND x.status='approved';
 END IF;$n$;
BEGIN
  IF position(o1 IN d) = 0 THEN RAISE EXCEPTION 'payroll pay anchor missing'; END IF;
  IF position('x.id=r.run_id' IN d) = 0 THEN EXECUTE replace(d, o1, n1); END IF;
END $pay$;

-- The run paid one payslip at a time before this fix
UPDATE public.erp_payroll_records x SET paid=(SELECT coalesce(sum(s.paid),0) FROM public.erp_payroll_records s WHERE s.cafe_id=x.cafe_id AND s.run_id=x.id AND s.status='paid'),
  status='paid', revision=x.revision+1
WHERE x.kind='run' AND x.status='approved'
  AND EXISTS(SELECT 1 FROM public.erp_payroll_records s WHERE s.cafe_id=x.cafe_id AND s.run_id=x.id)
  AND NOT EXISTS(SELECT 1 FROM public.erp_payroll_records s WHERE s.cafe_id=x.cafe_id AND s.run_id=x.id AND s.status NOT IN('paid','cancelled'))
  AND EXISTS(SELECT 1 FROM public.erp_payroll_records s WHERE s.cafe_id=x.cafe_id AND s.run_id=x.id AND s.status='paid');

COMMIT;
