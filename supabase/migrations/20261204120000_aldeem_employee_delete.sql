-- Khayal Aldeem employee deletion (2026-12-04). The generic HR delete could never remove an Aldeem employee: every employee
-- has an automatic technical role assignment that blocks the row. User's word: show every place the employee is linked,
-- with a button to remove each link and one to delete the employee with all their data.
-- Removing a link deletes the employee's own HR records (attendance, leaves, draft payroll, requests, documents, task flows,
-- seller definitions) or detaches shared records (asset holder, seller on past sales, which stay). Records already in the
-- financial ledger (approved or paid payroll, a custody with an account or funding, a leave settlement in a payroll run)
-- are never deleted here: they show as locked and are settled from their own pages first.
BEGIN;

CREATE FUNCTION aldeem_people_private.assert_delete(p_employee uuid) RETURNS public.erp_hr_employees LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $$
DECLARE c uuid := aldeem_people_private.cafe(); e public.erp_hr_employees%ROWTYPE;
  owner boolean := EXISTS (SELECT 1 FROM public.cafes WHERE id = aldeem_people_private.cafe() AND owner_user_id = auth.uid());
BEGIN
  IF auth.uid() IS NULL OR c IS NULL THEN RAISE EXCEPTION 'طلب غير صالح'; END IF;
  IF NOT (owner OR aldeem_pack_private.ticked(c, 'employee-management', 'delete')) THEN RAISE EXCEPTION 'لا تملك صلاحية حذف الموظفين' USING ERRCODE = '42501'; END IF;
  SELECT * INTO e FROM public.erp_hr_employees WHERE cafe_id = c AND id = p_employee FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'الموظف غير موجود أو حُذف'; END IF;
  IF e.user_id IS NOT DISTINCT FROM auth.uid() THEN RAISE EXCEPTION 'لا يحذف الموظف ملفه بنفسه' USING ERRCODE = '42501'; END IF;
  IF NOT owner AND NOT aldeem_people_private.within_own(c, coalesce(e.payload->'pageActions', '{}'::jsonb)) THEN
    RAISE EXCEPTION 'لهذا الموظف أزرار لا تملكها فلا يحذفه إلا من يملكها' USING ERRCODE = '42501';
  END IF;
  RETURN e;
END $$;

-- Every place the employee is linked: removable rows and locked (ledger) rows per place
CREATE FUNCTION aldeem_people_private.employee_links(c uuid, p_employee uuid) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO ''
AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('key', k, 'label', label, 'removable', removable, 'locked', locked, 'action', action, 'note', note) ORDER BY ord)
    FILTER (WHERE removable + locked > 0), '[]'::jsonb)
  FROM (VALUES
    (1, 'attendance', 'سجلات الحضور والانصراف', 'delete', '',
      (SELECT count(*) FROM public.erp_att_days WHERE cafe_id = c AND employee_id = p_employee) + (SELECT count(*) FROM public.erp_att_sessions WHERE cafe_id = c AND employee_id = p_employee)
        + (SELECT count(*) FROM public.erp_att_logs WHERE cafe_id = c AND employee_id = p_employee), 0::bigint),
    (2, 'leaves', 'الإجازات والاستئذانات', 'delete', 'تسويات دخلت في مسير رواتب تُعالج من الرواتب',
      (SELECT count(*) FROM public.erp_att_leaves WHERE cafe_id = c AND employee_id = p_employee)
        + (SELECT count(*) FROM public.erp_att_settlements WHERE cafe_id = c AND employee_id = p_employee AND payroll_run_id IS NULL AND status <> 'consumed'),
      (SELECT count(*) FROM public.erp_att_settlements WHERE cafe_id = c AND employee_id = p_employee AND (payroll_run_id IS NOT NULL OR status = 'consumed'))),
    (3, 'payroll', 'الرواتب والعقود والسلف', 'delete', 'المعتمد أو المدفوع مرتبط بالقيود ويُلغى من صفحة الرواتب أولًا',
      (SELECT count(*) FROM public.erp_payroll_records WHERE cafe_id = c AND employee_id = p_employee AND document_id IS NULL AND payment_id IS NULL AND status IN ('draft', 'rejected', 'cancelled')),
      (SELECT count(*) FROM public.erp_payroll_records WHERE cafe_id = c AND employee_id = p_employee AND NOT (document_id IS NULL AND payment_id IS NULL AND status IN ('draft', 'rejected', 'cancelled')))),
    (4, 'custodies', 'العهد المالية', 'delete', 'العهدة التي لها حساب أو صرف تُقفل من صفحة العهد في المالية',
      (SELECT count(*) FROM public.erp_finance_custodies WHERE cafe_id = c AND employee_id = p_employee AND account_id IS NULL AND funding_id IS NULL AND status IN ('draft', 'cancelled')),
      (SELECT count(*) FROM public.erp_finance_custodies WHERE cafe_id = c AND employee_id = p_employee AND NOT (account_id IS NULL AND funding_id IS NULL AND status IN ('draft', 'cancelled')))),
    (5, 'assets', 'عهد الأصول المسلمة له', 'detach', 'يبقى الأصل في السجل بلا مستلم',
      (SELECT count(*) FROM public.erp_employee_assets WHERE cafe_id = c AND holder_employee_id = p_employee) + (SELECT count(*) FROM public.erp_asset_units WHERE cafe_id = c AND employee_profile_id = p_employee), 0::bigint),
    (6, 'requests', 'طلبات الموظف', 'delete', '', (SELECT count(*) FROM public.erp_staff_requests WHERE cafe_id = c AND employee_id = p_employee), 0::bigint),
    (7, 'documents', 'المستندات', 'delete', '', (SELECT count(*) FROM public.erp_hr_documents WHERE cafe_id = c AND employee_id = p_employee), 0::bigint),
    (8, 'flows', 'مسارات المهام', 'delete', '', (SELECT count(*) FROM public.erp_hr_employee_flows WHERE cafe_id = c AND employee_id = p_employee), 0::bigint),
    (9, 'sellers', 'تعريفه بائعًا في نقاط البيع', 'delete', '', (SELECT count(*) FROM aldeem_pos_private.point_sellers WHERE cafe_id = c AND employee_id = p_employee), 0::bigint),
    (10, 'sales', 'اسمه بائعًا على فواتير سابقة', 'detach', 'تبقى الفواتير والمبالغ كما هي بدون اسم البائع',
      (SELECT count(*) FROM aldeem_pos_private.promotion_entries WHERE cafe_id = c AND seller_id = p_employee), 0::bigint)
  ) v(ord, k, label, action, note, removable, locked);
$$;

-- Removes one place's removable rows; locked rows stay
CREATE FUNCTION aldeem_people_private.employee_unlink(c uuid, p_employee uuid, p_key text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $$
BEGIN
  CASE p_key
  WHEN 'attendance' THEN
    DELETE FROM public.erp_att_days WHERE cafe_id = c AND employee_id = p_employee;
    DELETE FROM public.erp_att_sessions WHERE cafe_id = c AND employee_id = p_employee;
    DELETE FROM public.erp_att_logs WHERE cafe_id = c AND employee_id = p_employee;
  WHEN 'leaves' THEN
    DELETE FROM public.erp_att_settlements WHERE cafe_id = c AND employee_id = p_employee AND payroll_run_id IS NULL AND status <> 'consumed';
    DELETE FROM public.erp_att_leaves WHERE cafe_id = c AND employee_id = p_employee;
  WHEN 'payroll' THEN
    DELETE FROM public.erp_payroll_records WHERE cafe_id = c AND employee_id = p_employee AND kind IN ('payslip', 'loan') AND document_id IS NULL AND payment_id IS NULL AND status IN ('draft', 'rejected', 'cancelled');
    DELETE FROM public.erp_payroll_records WHERE cafe_id = c AND employee_id = p_employee AND document_id IS NULL AND payment_id IS NULL AND status IN ('draft', 'rejected', 'cancelled')
      AND NOT EXISTS (SELECT 1 FROM public.erp_payroll_records x WHERE x.cafe_id = c AND x.contract_id = erp_payroll_records.id);
  WHEN 'custodies' THEN
    DELETE FROM public.erp_finance_custodies WHERE cafe_id = c AND employee_id = p_employee AND account_id IS NULL AND funding_id IS NULL AND status IN ('draft', 'cancelled');
  WHEN 'assets' THEN
    UPDATE public.erp_employee_assets SET holder_employee_id = NULL WHERE cafe_id = c AND holder_employee_id = p_employee;
    UPDATE public.erp_asset_units SET employee_profile_id = NULL WHERE cafe_id = c AND employee_profile_id = p_employee;
  WHEN 'requests' THEN DELETE FROM public.erp_staff_requests WHERE cafe_id = c AND employee_id = p_employee;
  WHEN 'documents' THEN DELETE FROM public.erp_hr_documents WHERE cafe_id = c AND employee_id = p_employee;
  WHEN 'flows' THEN DELETE FROM public.erp_hr_employee_flows WHERE cafe_id = c AND employee_id = p_employee;
  WHEN 'sellers' THEN DELETE FROM aldeem_pos_private.point_sellers WHERE cafe_id = c AND employee_id = p_employee;
  WHEN 'sales' THEN UPDATE aldeem_pos_private.promotion_entries SET seller_id = NULL WHERE cafe_id = c AND seller_id = p_employee;
  ELSE RAISE EXCEPTION 'ارتباط غير معروف';
  END CASE;
END $$;

CREATE FUNCTION public.aldeem_employee_links(p_employee uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $$
DECLARE e public.erp_hr_employees%ROWTYPE := aldeem_people_private.assert_delete(p_employee);
BEGIN
  RETURN jsonb_build_object('revision', e.revision, 'links', aldeem_people_private.employee_links(e.cafe_id, p_employee));
END $$;

CREATE FUNCTION public.aldeem_employee_unlink(p_employee uuid, p_key text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $$
DECLARE e public.erp_hr_employees%ROWTYPE := aldeem_people_private.assert_delete(p_employee);
BEGIN
  PERFORM aldeem_people_private.employee_unlink(e.cafe_id, p_employee, p_key);
  PERFORM public.write_audit_log(e.cafe_id, 'aldeem_employee_unlink', 'erp_hr_employees', p_employee, jsonb_build_object('link', p_key));
  RETURN public.aldeem_employee_links(p_employee);
END $$;

-- Deletes the employee; with p_purge it first removes every removable link. Locked ledger rows stop the delete
CREATE FUNCTION public.aldeem_employee_delete(p_employee uuid, p_revision int DEFAULT NULL, p_purge boolean DEFAULT false) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $$
DECLARE e public.erp_hr_employees%ROWTYPE := aldeem_people_private.assert_delete(p_employee); c uuid; rid uuid; m uuid; k text; left_links jsonb;
BEGIN
  c := e.cafe_id;
  IF p_revision IS NOT NULL AND e.revision IS DISTINCT FROM p_revision THEN RAISE EXCEPTION 'تغير ملف الموظف أعد فتحه' USING ERRCODE = '40001'; END IF;
  IF p_purge THEN
    FOREACH k IN ARRAY ARRAY['attendance', 'leaves', 'payroll', 'custodies', 'assets', 'requests', 'documents', 'flows', 'sellers', 'sales'] LOOP
      PERFORM aldeem_people_private.employee_unlink(c, p_employee, k);
    END LOOP;
  END IF;
  left_links := aldeem_people_private.employee_links(c, p_employee);
  IF jsonb_array_length(left_links) > 0 THEN
    RAISE EXCEPTION 'للموظف ارتباطات في %، أزلها أولًا أو احذفه مع كل بياناته',
      (SELECT string_agg(x->>'label', ' و') FROM jsonb_array_elements(left_links) x) USING ERRCODE = '23503';
  END IF;

  -- Setup only
  SELECT role_id INTO rid FROM aldeem_people_private.personal_roles WHERE employee_id = p_employee;
  DELETE FROM public.erp_role_assignments WHERE cafe_id = c AND employee_id = p_employee;
  DELETE FROM public.erp_branch_members WHERE cafe_id = c AND employee_id = p_employee;
  DELETE FROM public.erp_inventory_employee_warehouses WHERE cafe_id = c AND employee_id = p_employee;
  DELETE FROM aldeem_pack_private.access WHERE cafe_id = c AND employee_id = p_employee;
  DELETE FROM public.erp_att_allocation_employees WHERE cafe_id = c AND employee_id = p_employee;
  DELETE FROM public.erp_att_assignments WHERE cafe_id = c AND employee_id = p_employee;
  DELETE FROM public.erp_att_balances WHERE cafe_id = c AND employee_id = p_employee;
  FOR m IN SELECT id FROM public.erp_hr_employees WHERE cafe_id = c AND manager_id = p_employee LOOP
    UPDATE public.erp_hr_employees SET manager_id = NULL, revision = revision + 1, updated_at = now() WHERE cafe_id = c AND id = m;
  END LOOP;
  IF e.user_id IS NOT NULL THEN UPDATE public.bf_staff SET active = false WHERE cafe_id = c AND user_id = e.user_id; END IF;
  DELETE FROM public.erp_hr_employees WHERE cafe_id = c AND id = p_employee;
  IF rid IS NOT NULL THEN DELETE FROM public.erp_roles WHERE cafe_id = c AND id = rid; END IF;
  PERFORM public.write_audit_log(c, 'aldeem_employee_delete', 'erp_hr_employees', p_employee, jsonb_build_object('code', e.number, 'purge', p_purge));
END $$;

REVOKE ALL ON FUNCTION aldeem_people_private.assert_delete(uuid), aldeem_people_private.employee_links(uuid, uuid), aldeem_people_private.employee_unlink(uuid, uuid, text)
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.aldeem_employee_links(uuid), public.aldeem_employee_unlink(uuid, text), public.aldeem_employee_delete(uuid, int, boolean) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.aldeem_employee_links(uuid), public.aldeem_employee_unlink(uuid, text), public.aldeem_employee_delete(uuid, int, boolean) TO authenticated;
COMMIT;
