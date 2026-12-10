BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '30s';

-- «قسائم راتبي»: the payslip also carries the loan installment taken from it and the approved commissions added to it,
-- so the employee sees every amount between the gross and the net (the lines alone left a loan deduction unexplained)
CREATE OR REPLACE FUNCTION public.aldeem_employee_self_file(p_month date DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE
  e public.erp_hr_employees := aldeem_people_private.self_employee();
  c uuid := e.cafe_id;
  tz text := coalesce((SELECT payload->>'timezone' FROM public.erp_att_settings WHERE cafe_id = c), 'Asia/Riyadh');
  today date := (now() AT TIME ZONE tz)::date;
  month_start date := date_trunc('month', coalesce(p_month, today))::date;
  month_end date := (date_trunc('month', coalesce(p_month, today)) + interval '1 month - 1 day')::date;
BEGIN
  IF month_start < today - 800 OR month_start > today + 31 THEN RAISE EXCEPTION 'اختر شهرًا ضمن آخر سنتين'; END IF;
  RETURN jsonb_build_object(
    'today', today,
    'month', month_start,
    'profile', jsonb_build_object(
      'id', e.id, 'code', e.code, 'name', concat_ws(' ', e.first_name, e.payload->>'middleName', e.last_name),
      'department', (SELECT name FROM public.erp_org_units WHERE id = e.department_id),
      'designation', (SELECT name FROM public.erp_org_units WHERE id = e.designation_id),
      'type', (SELECT name FROM public.erp_org_units WHERE id = e.type_id),
      'level', (SELECT name FROM public.erp_org_units WHERE id = e.level_id),
      'branch', (SELECT name FROM public.branches WHERE id = e.branch_id),
      'manager', (SELECT concat_ws(' ', m.first_name, m.last_name) FROM public.erp_hr_employees m WHERE m.cafe_id = c AND m.id = e.manager_id),
      'joinDate', e.payload->>'joinDate', 'mobile', e.payload->>'mobile', 'email', e.payload->>'email',
      'idType', e.payload->>'idType', 'idExpiry', e.payload->>'idExpiry',
      'iban', CASE WHEN length(coalesce(e.payload->>'iban', '')) > 6 THEN left(e.payload->>'iban', 4) || repeat('•', 6) || right(e.payload->>'iban', 4) ELSE NULL END,
      'shift', (SELECT s.name FROM public.erp_att_assignments a JOIN public.erp_att_shifts s ON s.cafe_id = a.cafe_id AND s.id = a.primary_shift_id
                WHERE a.cafe_id = c AND a.employee_id = e.id AND a.effective_from <= today AND coalesce(a.effective_to, 'infinity') >= today ORDER BY a.effective_from DESC LIMIT 1)),
    'attendance', coalesce((SELECT jsonb_agg(jsonb_build_object('date', d.work_date, 'slot', d.slot, 'status', d.status,
        'checkIn', to_char(d.check_in AT TIME ZONE tz, 'HH24:MI'), 'checkOut', to_char(d.check_out AT TIME ZONE tz, 'HH24:MI'),
        'worked', d.worked_minutes, 'scheduled', d.scheduled_minutes, 'late', d.late_minutes, 'early', d.early_minutes, 'overtime', d.overtime_minutes, 'leave', d.leave_minutes,
        'shift', (SELECT name FROM public.erp_att_shifts WHERE cafe_id = c AND id = d.shift_id)) ORDER BY d.work_date DESC, d.slot)
      FROM public.erp_att_days d WHERE d.cafe_id = c AND d.employee_id = e.id AND d.work_date BETWEEN month_start AND month_end), '[]'::jsonb),
    'logs', coalesce((SELECT jsonb_agg(jsonb_build_object('at', to_char(l.occurred_at AT TIME ZONE tz, 'YYYY-MM-DD HH24:MI'), 'direction', l.direction, 'source', l.source) ORDER BY l.occurred_at DESC)
      FROM public.erp_att_logs l WHERE l.cafe_id = c AND l.employee_id = e.id AND NOT l.voided AND (l.occurred_at AT TIME ZONE tz)::date BETWEEN month_start AND month_end), '[]'::jsonb),
    'leaveTypes', coalesce((SELECT jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name, 'balance', erp_attendance_private.balance(c, e.id, t.id, today)) ORDER BY t.name)
      FROM public.erp_att_leave_types t WHERE t.cafe_id = c AND t.active), '[]'::jsonb),
    'requests', coalesce((SELECT jsonb_agg(jsonb_build_object('id', l.id, 'revision', l.revision, 'type', l.permission_type, 'leaveType', (SELECT name FROM public.erp_att_leave_types WHERE cafe_id = c AND id = l.leave_type_id),
        'from', l.from_date, 'to', l.to_date, 'days', l.days, 'minutes', l.minutes, 'status', l.status, 'note', coalesce(l.payload->>'description', ''), 'createdAt', l.created_at,
        'levels', jsonb_array_length(l.approval_snapshot), 'level', l.level,
        'decisions', coalesce((SELECT jsonb_agg(jsonb_build_object('decision', x.decision, 'note', x.note, 'at', x.created_at) ORDER BY x.created_at) FROM public.erp_att_leave_decisions x WHERE x.cafe_id = c AND x.leave_id = l.id), '[]'::jsonb))
        ORDER BY l.created_at DESC)
      FROM (SELECT * FROM public.erp_att_leaves WHERE cafe_id = c AND employee_id = e.id ORDER BY created_at DESC LIMIT 60) l), '[]'::jsonb),
    'payslips', coalesce((SELECT jsonb_agg(jsonb_build_object('id', p.id, 'code', p.code, 'name', p.name, 'status', p.status, 'from', p.date_from, 'to', p.date_to, 'postingDate', p.posting_date,
        'currency', p.currency, 'amount', p.amount, 'paid', p.paid, 'basic', p.calculation->'basic', 'gross', p.calculation->'gross', 'deductions', p.calculation->'deductions', 'net', p.calculation->'net',
        'loanDeduction', coalesce(p.calculation->'loanDeduction', '0'::jsonb), 'commission', coalesce(p.calculation->'commission', '0'::jsonb),
        'lines', coalesce((SELECT jsonb_agg(jsonb_build_object('name', x->>'name', 'kind', x->>'kind', 'amount', x->'amount')) FROM jsonb_array_elements(coalesce(p.calculation->'lines', '[]'::jsonb)) x WHERE NOT coalesce((x->>'referenceOnly')::boolean, false)), '[]'::jsonb))
        ORDER BY p.date_from DESC)
      FROM (SELECT * FROM public.erp_payroll_records WHERE cafe_id = c AND kind = 'payslip' AND employee_id = e.id AND status IN ('approved', 'paid', 'closed') ORDER BY date_from DESC LIMIT 36) p), '[]'::jsonb),
    'loans', coalesce((SELECT jsonb_agg(jsonb_build_object('id', p.id, 'code', p.code, 'status', p.status, 'date', p.date_from, 'currency', p.currency, 'amount', p.amount,
        'installment', p.payload->'installmentAmount',
        'remaining', coalesce((SELECT sum(i.amount - i.repaid) FROM public.erp_payroll_loan_installments i WHERE i.cafe_id = c AND i.loan_id = p.id), p.amount),
        'nextDue', (SELECT min(i.due_on) FROM public.erp_payroll_loan_installments i WHERE i.cafe_id = c AND i.loan_id = p.id AND i.repaid < i.amount)) ORDER BY p.date_from DESC)
      FROM public.erp_payroll_records p WHERE p.cafe_id = c AND p.kind = 'loan' AND p.employee_id = e.id AND p.status IN ('approved', 'active', 'paid', 'closed')), '[]'::jsonb),
    -- Requests of other employees waiting for this employee's decision at their current approval level
    'toApprove', coalesce((SELECT jsonb_agg(jsonb_build_object('id', l.id, 'revision', l.revision, 'employee', concat_ws(' ', x.first_name, x.last_name), 'code', x.code,
        'type', l.permission_type, 'leaveType', (SELECT name FROM public.erp_att_leave_types WHERE cafe_id = c AND id = l.leave_type_id),
        'from', l.from_date, 'to', l.to_date, 'days', l.days, 'minutes', l.minutes, 'note', coalesce(l.payload->>'description', ''), 'level', l.level, 'levels', jsonb_array_length(l.approval_snapshot), 'createdAt', l.created_at) ORDER BY l.created_at)
      FROM public.erp_att_leaves l JOIN public.erp_hr_employees x ON x.cafe_id = l.cafe_id AND x.id = l.employee_id
      WHERE l.cafe_id = c AND l.status = 'pending' AND l.employee_id <> e.id AND coalesce(l.approval_snapshot->l.level->'users', '[]'::jsonb) ? auth.uid()::text), '[]'::jsonb)
  );
END $$;
REVOKE ALL ON FUNCTION public.aldeem_employee_self_file(date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.aldeem_employee_self_file(date) TO authenticated;


COMMIT;
