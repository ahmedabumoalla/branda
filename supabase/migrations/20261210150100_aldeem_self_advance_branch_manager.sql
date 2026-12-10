BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '30s';

-- 1. Reversing one payslip's payment left its run at «المدفوع 0» while the other payslips stayed paid: the run now keeps
--    the paid amount of the payslips that remain paid
DO $rev$
DECLARE d text := pg_get_functiondef('erp_branch_private.erp_payroll_write_before_scope(uuid,text,jsonb,uuid)'::regprocedure);
  old text := $o$UPDATE public.erp_payroll_records SET status='approved',paid=0,revision=revision+1 WHERE id=r.run_id AND status='paid';$o$;
  new text := $n$UPDATE public.erp_payroll_records SET status='approved',paid=greatest(paid-r.paid,0),revision=revision+1 WHERE id=r.run_id AND status='paid';$n$;
BEGIN
  IF position(old IN d) = 0 THEN RAISE EXCEPTION 'reverse payment anchor missing'; END IF;
  EXECUTE replace(d, old, new);
END $rev$;
UPDATE public.erp_payroll_records run SET paid = s.paid, revision = run.revision + 1
FROM (SELECT run_id, sum(paid) AS paid FROM public.erp_payroll_records WHERE cafe_id = 'd027657c-c109-4b4f-9c89-53f8f652c28c' AND kind = 'payslip' AND status = 'paid' GROUP BY run_id) s
WHERE run.cafe_id = 'd027657c-c109-4b4f-9c89-53f8f652c28c' AND run.kind = 'run' AND run.id = s.run_id AND run.status = 'approved' AND run.paid IS DISTINCT FROM s.paid;

-- 2. Job roles and the new payroll ticks (migration 20261210150000): the general manager holds every button, HR deletes
--    drafts but no longer pays, and the finance manager pays salaries and downloads the bank file
UPDATE aldeem_people_private.job_roles SET page_actions = jsonb_set(page_actions, '{employee-payroll}',
    (SELECT jsonb_agg(DISTINCT v) FROM jsonb_array_elements_text((page_actions->'employee-payroll') || CASE WHEN seed_key = 'general-manager' THEN '["delete","pay"]'::jsonb ELSE '["delete"]'::jsonb END) v))
WHERE cafe_id = 'd027657c-c109-4b4f-9c89-53f8f652c28c' AND jsonb_typeof(page_actions->'employee-payroll') = 'array'
  AND page_actions->'employee-payroll' ? 'approve' AND page_actions->'employee-payroll' ? 'create';
UPDATE aldeem_people_private.job_roles SET page_actions = jsonb_set(page_actions, '{employee-schedules}',
    (SELECT jsonb_agg(DISTINCT v) FROM jsonb_array_elements_text((page_actions->'employee-schedules') || '["delete"]'::jsonb) v))
WHERE cafe_id = 'd027657c-c109-4b4f-9c89-53f8f652c28c' AND jsonb_typeof(page_actions->'employee-schedules') = 'array'
  AND page_actions->'employee-schedules' ? 'approve' AND page_actions->'employee-schedules' ? 'create'
  AND (seed_key IN ('general-manager', 'hr') OR name = 'مدير الموارد البشرية');
UPDATE aldeem_people_private.job_roles SET page_actions = jsonb_set(page_actions, '{employee-payroll}', '["view","pay"]'::jsonb)
WHERE cafe_id = 'd027657c-c109-4b4f-9c89-53f8f652c28c' AND seed_key = 'finance-manager' AND page_actions->'employee-payroll' = '["view"]'::jsonb;

-- 3. «سلفي»: an employee asks for an advance himself. The request is a draft advance in «مسيرات الرواتب» that HR completes
--    with the paying treasury and approves or rejects; the employee withdraws it while it is a draft. One open request at a time
CREATE OR REPLACE FUNCTION public.aldeem_employee_self_advance(p_action text, p_data jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE
  e public.erp_hr_employees := aldeem_people_private.self_employee();
  c uuid := e.cafe_id;
  tz text := coalesce((SELECT payload->>'timezone' FROM public.erp_att_settings WHERE cafe_id = c), 'Asia/Riyadh');
  today date := (now() AT TIME ZONE tz)::date;
  amount numeric; installment numeric; starts date; note text; rid uuid; r public.erp_payroll_records;
BEGIN
  IF coalesce(jsonb_typeof(p_data), '') <> 'object' OR octet_length(p_data::text) > 8000 THEN RAISE EXCEPTION 'بيانات الطلب غير صالحة'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(c::text || e.id::text, 60413));
  IF p_action = 'request' THEN
    BEGIN
      amount := round((p_data->>'amount')::numeric, 2); installment := round((p_data->>'installmentAmount')::numeric, 2); starts := (p_data->>'startsOn')::date;
    EXCEPTION WHEN OTHERS THEN RAISE EXCEPTION 'راجع مبلغ السلفة والقسط وتاريخ أول قسط';
    END;
    note := btrim(coalesce(p_data->>'note', ''));
    IF amount IS NULL OR amount <= 0 OR amount > 50000 THEN RAISE EXCEPTION 'مبلغ السلفة بين ١ و ٥٠٬٠٠٠ ريال'; END IF;
    IF installment IS NULL OR installment <= 0 OR installment > amount THEN RAISE EXCEPTION 'القسط الشهري أكبر من صفر ولا يتجاوز مبلغ السلفة'; END IF;
    IF ceil(amount / installment) > 24 THEN RAISE EXCEPTION 'السلفة تُسدد خلال ٢٤ قسطًا شهريًا كحد أقصى'; END IF;
    IF starts IS NULL OR starts < date_trunc('month', today)::date OR starts > today + 400 THEN RAISE EXCEPTION 'اختر تاريخ أول قسط من هذا الشهر حتى سنة قادمة'; END IF;
    IF length(note) = 0 OR length(note) > 1000 THEN RAISE EXCEPTION 'اكتب سبب طلب السلفة في ١٠٠٠ حرف كحد أقصى'; END IF;
    IF EXISTS (SELECT 1 FROM public.erp_payroll_records WHERE cafe_id = c AND kind = 'loan' AND employee_id = e.id AND status = 'draft') THEN
      RAISE EXCEPTION 'لديك طلب سلفة قيد المراجعة اسحبه أو انتظر قرار الموارد البشرية';
    END IF;
    rid := erp_payroll_private.save_record(c, 'loan', jsonb_build_object('employeeId', e.id, 'applicationDate', today, 'amount', amount, 'currency', 'SAR', 'exchangeRate', 1,
      'installmentAmount', installment, 'frequency', 'monthly', 'startsOn', starts, 'repayFromPayslip', true, 'note', note, 'tags', jsonb_build_array('طلب الموظف'), 'source', 'self'));
    INSERT INTO public.erp_payroll_events(cafe_id, record_id, action, actor, detail) VALUES (c, rid, 'self_request', auth.uid(), jsonb_build_object('amount', amount, 'installment', installment));
    RETURN jsonb_build_object('id', rid, 'status', 'draft');
  ELSIF p_action = 'cancel' THEN
    SELECT * INTO r FROM public.erp_payroll_records WHERE cafe_id = c AND kind = 'loan' AND id = (p_data->>'id')::uuid AND employee_id = e.id AND payload->>'source' = 'self' FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'الطلب غير متاح' USING ERRCODE = '42501'; END IF;
    IF r.status <> 'draft' THEN RAISE EXCEPTION 'يمكن سحب طلب السلفة قبل قرار الموارد البشرية فقط'; END IF;
    IF r.revision IS DISTINCT FROM (p_data->>'revision')::integer THEN RAISE EXCEPTION 'تغير الطلب حدّث الصفحة' USING ERRCODE = '40001'; END IF;
    UPDATE public.erp_payroll_records SET status = 'cancelled', revision = revision + 1, updated_at = now() WHERE id = r.id;
    INSERT INTO public.erp_payroll_events(cafe_id, record_id, action, actor, detail) VALUES (c, r.id, 'self_cancel', auth.uid(), '{}'::jsonb);
    RETURN jsonb_build_object('id', r.id, 'status', 'cancelled');
  END IF;
  RAISE EXCEPTION 'إجراء غير مدعوم';
END $$;
REVOKE ALL ON FUNCTION public.aldeem_employee_self_advance(text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.aldeem_employee_self_advance(text, jsonb) TO authenticated;

-- His own advance requests appear in «سلفي» from the moment he sends them, with their reason
DO $self$
DECLARE d text := pg_get_functiondef('public.aldeem_employee_self_file(date)'::regprocedure);
  o1 text := $o$AND p.kind = 'loan' AND p.employee_id = e.id AND p.status IN ('approved', 'active', 'paid', 'closed')), '[]'::jsonb),$o$;
  n1 text := $n$AND p.kind = 'loan' AND p.employee_id = e.id AND (p.status IN ('approved', 'active', 'paid', 'closed') OR p.payload->>'source' = 'self')), '[]'::jsonb),$n$;
  o2 text := $o$'installment', p.payload->'installmentAmount',$o$;
  n2 text := $n$'installment', p.payload->'installmentAmount', 'revision', p.revision, 'note', coalesce(p.payload->>'note', ''), 'self', coalesce(p.payload->>'source', '') = 'self',$n$;
BEGIN
  IF position(o1 IN d) = 0 OR position(o2 IN d) = 0 THEN RAISE EXCEPTION 'self file anchor missing'; END IF;
  EXECUTE replace(replace(d, o1, n1), o2, n2);
END $self$;

-- 4. «مدير الفرع»: each branch names its manager from the active employees, set from the branch form
CREATE TABLE IF NOT EXISTS aldeem_people_private.branch_managers (
  branch_id uuid PRIMARY KEY REFERENCES public.branches(id) ON DELETE CASCADE,
  cafe_id uuid NOT NULL,
  employee_id uuid NOT NULL REFERENCES public.erp_hr_employees(id) ON DELETE CASCADE,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid
);
ALTER TABLE aldeem_people_private.branch_managers ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON aldeem_people_private.branch_managers FROM PUBLIC, anon, authenticated;
CREATE INDEX IF NOT EXISTS branch_managers_employee_idx ON aldeem_people_private.branch_managers(employee_id);

CREATE OR REPLACE FUNCTION public.aldeem_branch_manager(p_branch uuid, p_employee uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE c uuid := aldeem_people_private.cafe(); before uuid; who text;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'سجل الدخول' USING ERRCODE = '42501'; END IF;
  PERFORM aldeem_people_private.section_gate(c, ARRAY['branch-management'], ARRAY['update']);
  IF NOT EXISTS (SELECT 1 FROM public.branches WHERE cafe_id = c AND id = p_branch AND deleted_at IS NULL) THEN RAISE EXCEPTION 'الفرع غير متاح' USING ERRCODE = '42501'; END IF;
  SELECT employee_id INTO before FROM aldeem_people_private.branch_managers WHERE branch_id = p_branch FOR UPDATE;
  IF p_employee IS NULL THEN
    DELETE FROM aldeem_people_private.branch_managers WHERE branch_id = p_branch;
  ELSE
    SELECT btrim(concat_ws(' ', first_name, last_name)) INTO who FROM public.erp_hr_employees WHERE cafe_id = c AND id = p_employee AND active;
    IF NOT FOUND THEN RAISE EXCEPTION 'اختر موظفًا نشطًا مديرًا للفرع'; END IF;
    INSERT INTO aldeem_people_private.branch_managers(branch_id, cafe_id, employee_id, updated_by) VALUES (p_branch, c, p_employee, auth.uid())
    ON CONFLICT (branch_id) DO UPDATE SET employee_id = excluded.employee_id, updated_at = now(), updated_by = excluded.updated_by;
  END IF;
  IF before IS DISTINCT FROM p_employee THEN
    INSERT INTO public.erp_branch_events(cafe_id, branch_id, action, payload, actor) VALUES (c, p_branch, 'manager', jsonb_build_object('from', before, 'to', p_employee, 'name', who), auth.uid());
  END IF;
  RETURN jsonb_build_object('branch', p_branch, 'manager', p_employee);
END $$;
REVOKE ALL ON FUNCTION public.aldeem_branch_manager(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.aldeem_branch_manager(uuid, uuid) TO authenticated;

-- The directory and the branch page show the manager; the directory lists the active employees for the form's choice
DO $dir$
DECLARE d text := pg_get_functiondef('public.aldeem_branch_directory()'::regprocedure);
  o1 text := $o$'details', jsonb_build_object('code', d.code, 'email', d.email, 'tax_number', d.tax_number, 'registration', d.registration, 'note', d.note)) ORDER BY b.is_primary DESC, b.name)$o$;
  n1 text := $n$'details', jsonb_build_object('code', d.code, 'email', d.email, 'tax_number', d.tax_number, 'registration', d.registration, 'note', d.note),
        'manager', (SELECT jsonb_build_object('id', me.id, 'name', btrim(concat_ws(' ', me.first_name, me.last_name))) FROM aldeem_people_private.branch_managers bm JOIN public.erp_hr_employees me ON me.id = bm.employee_id WHERE bm.branch_id = b.id)) ORDER BY b.is_primary DESC, b.name)$n$;
  o2 text := $o$'canWrite', manage));$o$;
  n2 text := $n$'staff', CASE WHEN manage THEN coalesce((SELECT jsonb_agg(jsonb_build_object('id', s.id, 'name', btrim(concat_ws(' ', s.first_name, s.last_name)), 'code', s.code, 'branchId', s.branch_id) ORDER BY s.first_name, s.last_name)
        FROM public.erp_hr_employees s WHERE s.cafe_id = c AND s.active), '[]'::jsonb) ELSE '[]'::jsonb END,
    'canWrite', manage));$n$;
BEGIN
  IF position(o1 IN d) = 0 OR position(o2 IN d) = 0 THEN RAISE EXCEPTION 'branch directory anchor missing'; END IF;
  EXECUTE replace(replace(d, o1, n1), o2, n2);
END $dir$;

DO $det$
DECLARE d text := pg_get_functiondef('public.aldeem_branch_detail(uuid)'::regprocedure);
  o1 text := $o$'details', jsonb_build_object('code', d.code, 'email', d.email, 'tax_number', d.tax_number, 'registration', d.registration, 'note', d.note))$o$;
  n1 text := $n$'details', jsonb_build_object('code', d.code, 'email', d.email, 'tax_number', d.tax_number, 'registration', d.registration, 'note', d.note),
        'manager', (SELECT jsonb_build_object('id', me.id, 'name', btrim(concat_ws(' ', me.first_name, me.last_name))) FROM aldeem_people_private.branch_managers bm JOIN public.erp_hr_employees me ON me.id = bm.employee_id WHERE bm.branch_id = b.id))$n$;
BEGIN
  IF position(o1 IN d) = 0 THEN RAISE EXCEPTION 'branch detail anchor missing'; END IF;
  EXECUTE replace(d, o1, n1);
END $det$;

-- Employees holding the payroll and attendance pages through these roles get the new grants now
DO $resync$
DECLARE e uuid;
BEGIN
  FOR e IN SELECT DISTINCT t.id FROM public.erp_hr_employees t, aldeem_people_private.employee_actions(t.id) a
    WHERE t.cafe_id = aldeem_people_private.cafe() AND a.section IN ('employee-payroll', 'employee-schedules') LOOP
    PERFORM aldeem_people_private.sync_role(e); PERFORM aldeem_people_private.sync_staff(e);
  END LOOP;
END $resync$;

COMMIT;
