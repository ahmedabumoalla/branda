-- Khayal Aldeem employee register: each row carries its job role name, so the owner sees who is linked to which role
BEGIN;
DO $reg$
DECLARE d text := pg_get_functiondef('public.aldeem_employee_register(jsonb)'::regprocedure);
  a text := $x$'login', CASE WHEN owner THEN$x$;
BEGIN
  IF (length(d) - length(replace(d, a, ''))) / length(a) <> 1 THEN RAISE EXCEPTION 'aldeem_employee_register changed, review the anchor'; END IF;
  EXECUTE replace(d, a, $x$'jobRole', (SELECT r.name FROM aldeem_people_private.job_roles r WHERE r.cafe_id = c AND r.id::text = e.payload->>'jobRoleId'),
        'login', CASE WHEN owner THEN$x$);
END $reg$;
COMMIT;
