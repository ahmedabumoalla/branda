-- Khayal Aldeem: the employee's own page and the owner's «الدخول بالنيابة» read the employee's effective buttons from the
-- database (job role + personal ticks, owner-only pages removed), not the personal ticks alone, so a role's pages appear.
BEGIN;
CREATE FUNCTION aldeem_people_private.effective_actions(p_employee uuid) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO ''
AS $$
  SELECT coalesce(jsonb_object_agg(section, list), '{}'::jsonb)
  FROM (SELECT t.section, jsonb_agg(t.action ORDER BY t.action) list FROM aldeem_people_private.employee_actions(p_employee) t GROUP BY t.section) g;
$$;
REVOKE ALL ON FUNCTION aldeem_people_private.effective_actions(uuid) FROM PUBLIC, anon, authenticated, service_role;

DO $self$
DECLARE f text; d text;
  a text := $x$'approverActive', aldeem_people_private.approver_for(e.id) IS NOT NULL,$x$;
  b text := $x$'actions', aldeem_people_private.effective_actions(e.id),
    'jobRole', (SELECT r.name FROM aldeem_people_private.job_roles r WHERE r.cafe_id = c AND r.id::text = e.payload->>'jobRoleId'),
    'approverActive', aldeem_people_private.approver_for(e.id) IS NOT NULL,$x$;
BEGIN
  FOREACH f IN ARRAY ARRAY['public.aldeem_employee_self()', 'public.aldeem_employee_preview(uuid)'] LOOP
    d := pg_get_functiondef(f::regprocedure);
    IF (length(d) - length(replace(d, a, ''))) / length(a) <> 1 THEN RAISE EXCEPTION '% changed, review the anchor', f; END IF;
    EXECUTE replace(d, a, b);
  END LOOP;
END $self$;
COMMIT;
