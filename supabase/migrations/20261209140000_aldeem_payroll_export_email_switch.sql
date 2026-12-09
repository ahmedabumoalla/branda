-- Khayal Aldeem payroll (2026-12-09): the account's own email switch, the employee's salary IBAN, and the payroll run bank file.
-- 1. «تفعيل إرسال البريد الإلكتروني للحساب»: Aldeem sends template email (payslips, contract notices) only when this switch is on
--    and the platform email service is configured; the platform-wide external delivery setting no longer decides for Aldeem.
--    The switch starts off. The owner, a platform administrator in maintenance, or an employee holding the update tick of
--    «قوالب الرواتب» changes it, and every change is written to the audit log. Every other brand is unchanged
-- 2. The employee record may carry the IBAN his salary is paid to: a Saudi IBAN (SA and 22 digits) or nothing
-- 3. The payroll run bank file: the approved payslips of a run with each employee's identity, IBAN and the amounts split into
--    basic, housing, other earnings and deductions as posted to the journal, read by holders of the payroll page's view tick.
--    Each download is written to the audit log
BEGIN;

CREATE FUNCTION pg_temp.patch(p_fn regprocedure, p_anchor text, p_replacement text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE d text := pg_get_functiondef(p_fn); n int := (length(d) - length(replace(d, p_anchor, ''))) / length(p_anchor);
BEGIN
  IF n <> 1 THEN RAISE EXCEPTION 'anchor in % found % times: %', p_fn, n, left(p_anchor, 90); END IF;
  EXECUTE replace(d, p_anchor, p_replacement);
END $$;

-- 1. The email switch
CREATE TABLE aldeem_people_private.email_delivery (
  cafe_id uuid PRIMARY KEY REFERENCES public.cafes(id),
  enabled boolean NOT NULL DEFAULT false,
  updated_by uuid REFERENCES auth.users(id),
  updated_at timestamptz NOT NULL DEFAULT now()
);
REVOKE ALL ON TABLE aldeem_people_private.email_delivery FROM PUBLIC, anon, authenticated, service_role;

-- Whether Aldeem's switch is on: false for every other brand, which keep the platform setting
CREATE FUNCTION public.aldeem_email_delivery_state(p_cafe uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO ''
AS $$ SELECT p_cafe IS NOT DISTINCT FROM aldeem_people_private.cafe()
  AND coalesce((SELECT enabled FROM aldeem_people_private.email_delivery WHERE cafe_id = p_cafe), false) $$;
REVOKE ALL ON FUNCTION public.aldeem_email_delivery_state(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.aldeem_email_delivery_state(uuid) TO authenticated, service_role;

-- Turning the switch on or off
CREATE FUNCTION public.aldeem_email_delivery_set(p_cafe uuid, p_enabled boolean) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $$
DECLARE was boolean;
BEGIN
  IF auth.uid() IS NULL OR p_cafe IS DISTINCT FROM aldeem_people_private.cafe() OR p_enabled IS NULL THEN
    RAISE EXCEPTION 'هذا الإعداد غير متاح لهذا الحساب' USING ERRCODE='42501';
  END IF;
  PERFORM aldeem_people_private.section_gate(p_cafe, ARRAY['config-payroll-templates'], ARRAY['update']);
  SELECT enabled INTO was FROM aldeem_people_private.email_delivery WHERE cafe_id = p_cafe FOR UPDATE;
  INSERT INTO aldeem_people_private.email_delivery(cafe_id, enabled, updated_by, updated_at) VALUES(p_cafe, p_enabled, auth.uid(), now())
  ON CONFLICT (cafe_id) DO UPDATE SET enabled = excluded.enabled, updated_by = excluded.updated_by, updated_at = excluded.updated_at;
  IF was IS DISTINCT FROM p_enabled THEN
    INSERT INTO public.audit_logs(actor_id, cafe_id, action, entity_table, entity_id, old_data, new_data)
    VALUES(auth.uid(), p_cafe, CASE WHEN p_enabled THEN 'aldeem_email_delivery_enabled' ELSE 'aldeem_email_delivery_disabled' END,
      'aldeem_people_private.email_delivery', p_cafe, jsonb_build_object('enabled', coalesce(was, false)), jsonb_build_object('enabled', p_enabled));
  END IF;
  RETURN p_enabled;
END $$;
REVOKE ALL ON FUNCTION public.aldeem_email_delivery_set(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.aldeem_email_delivery_set(uuid, boolean) TO authenticated;

-- 2. The salary IBAN on the employee record (every brand may leave it empty; only Aldeem's form shows it)
SELECT pg_temp.patch('erp_hr_private.validate(uuid,jsonb,uuid)'::regprocedure,
  $p$ FOREACH k IN ARRAY ARRAY['email','personalEmail','mobile','phone','officialId'] LOOP$p$,
  $p$ IF coalesce(p->>'iban','')<>'' AND p->>'iban'!~'^SA[0-9]{22}$' THEN RAISE EXCEPTION 'رقم الآيبان السعودي يبدأ بـ SA ويتكون من 24 خانة' USING ERRCODE='22023';END IF;
 FOREACH k IN ARRAY ARRAY['email','personalEmail','mobile','phone','officialId'] LOOP$p$);

-- 3. The payroll run bank file. Amounts are in riyals as posted to the journal: basic and housing follow the payroll settings'
--    Mudad mapping, other earnings hold every other earning with commissions and leave settlements, and deductions hold every
--    deduction with advance installments, so basic + housing + other earnings - deductions = net. A payslip that is not approved
--    or paid is listed with its status and stays out of the file
CREATE FUNCTION public.aldeem_payroll_bank_file(p_cafe uuid, p_run uuid, p_download boolean DEFAULT false) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $$
DECLARE run public.erp_payroll_records; m jsonb; x record; l jsonb; calc jsonb; rate numeric; n numeric; basic_all numeric; earn numeric; ded numeric;
  mapped_basic numeric; mapped_housing numeric; net numeric; out_rows jsonb := '[]'::jsonb;
BEGIN
  IF auth.uid() IS NULL OR p_cafe IS DISTINCT FROM aldeem_people_private.cafe() THEN RAISE EXCEPTION 'ملف البنك غير متاح لهذا الحساب' USING ERRCODE='42501'; END IF;
  PERFORM aldeem_people_private.section_gate(p_cafe, ARRAY['employee-payroll'], ARRAY['view']);
  SELECT * INTO run FROM public.erp_payroll_records WHERE cafe_id = p_cafe AND id = p_run AND kind = 'run';
  IF NOT FOUND THEN RAISE EXCEPTION 'مسير الرواتب غير موجود' USING ERRCODE='42501'; END IF;
  SELECT coalesce(payload->'mudad', '{}'::jsonb) INTO m FROM public.erp_payroll_settings WHERE cafe_id = p_cafe;
  m := coalesce(m, '{}'::jsonb);
  IF jsonb_typeof(m->'basic') IS DISTINCT FROM 'array' THEN m := m || '{"basic":["basic"]}'::jsonb; END IF;
  FOR x IN SELECT s.id, s.number, s.status, s.currency, s.exchange_rate, s.calculation, e.id AS employee_id, e.code, e.first_name, e.last_name, e.payload AS ep
      FROM public.erp_payroll_records s JOIN public.erp_hr_employees e ON e.cafe_id = s.cafe_id AND e.id = s.employee_id
     WHERE s.cafe_id = p_cafe AND s.run_id = p_run AND s.kind = 'payslip' ORDER BY e.code, s.number LOOP
    calc := coalesce(x.calculation, '{}'::jsonb); rate := coalesce(x.exchange_rate, 1);
    basic_all := round(coalesce((calc->>'basic')::numeric, 0) * rate, 2); earn := basic_all; ded := 0;
    mapped_basic := CASE WHEN m->'basic' ? 'basic' THEN basic_all ELSE 0 END;
    mapped_housing := CASE WHEN m->'housing' ? 'basic' AND NOT m->'basic' ? 'basic' THEN basic_all ELSE 0 END;
    FOR l IN SELECT value FROM jsonb_array_elements(CASE WHEN jsonb_typeof(calc->'lines') = 'array' THEN calc->'lines' ELSE '[]'::jsonb END) LOOP
      IF coalesce((l->>'referenceOnly')::boolean, false) THEN CONTINUE; END IF;
      n := round(coalesce((l->>'amount')::numeric, 0) * rate, 2);
      IF l->>'kind' = 'earning' THEN
        earn := earn + n;
        IF m->'basic' ? (l->>'componentId') THEN mapped_basic := mapped_basic + n;
        ELSIF m->'housing' ? (l->>'componentId') THEN mapped_housing := mapped_housing + n; END IF;
      ELSE ded := ded + n; END IF;
    END LOOP;
    earn := earn + coalesce((calc->>'commission')::numeric, 0) + coalesce((calc->>'leaveSettlementBase')::numeric, 0);
    ded := ded + coalesce((calc->>'loanDeduction')::numeric, 0);
    net := coalesce((calc->>'baseNet')::numeric, earn - ded);
    out_rows := out_rows || jsonb_build_array(jsonb_build_object(
      'payslipId', x.id, 'number', x.number, 'status', x.status, 'included', x.status IN ('approved', 'paid'),
      'employeeId', x.employee_id, 'code', x.code, 'name', concat_ws(' ', x.first_name, nullif(x.ep->>'middleName', ''), nullif(x.last_name, '')),
      'idType', coalesce(x.ep->>'idType', ''), 'officialId', btrim(coalesce(x.ep->>'officialId', '')), 'iban', upper(regexp_replace(coalesce(x.ep->>'iban', ''), '\s', '', 'g')),
      'currency', x.currency, 'basic', mapped_basic, 'housing', mapped_housing, 'other', earn - mapped_basic - mapped_housing, 'deductions', ded, 'net', net));
  END LOOP;
  IF p_download THEN
    INSERT INTO public.audit_logs(actor_id, cafe_id, action, entity_table, entity_id, new_data)
    VALUES(auth.uid(), p_cafe, 'aldeem_payroll_bank_file_downloaded', 'erp_payroll_records', p_run,
      jsonb_build_object('run', run.number, 'payslips', (SELECT count(*) FROM jsonb_array_elements(out_rows) r WHERE (r->>'included')::boolean),
        'net', (SELECT coalesce(sum((r->>'net')::numeric), 0) FROM jsonb_array_elements(out_rows) r WHERE (r->>'included')::boolean)));
  END IF;
  RETURN jsonb_build_object('brand', (SELECT name FROM public.cafes WHERE id = p_cafe),
    'run', jsonb_build_object('id', run.id, 'number', run.number, 'name', run.name, 'code', run.code, 'status', run.status, 'from', run.date_from, 'to', run.date_to, 'postingDate', run.posting_date),
    'rows', out_rows);
END $$;
REVOKE ALL ON FUNCTION public.aldeem_payroll_bank_file(uuid, uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.aldeem_payroll_bank_file(uuid, uuid, boolean) TO authenticated;

COMMIT;
