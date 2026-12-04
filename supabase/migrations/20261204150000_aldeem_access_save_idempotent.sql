-- Khayal Aldeem employee permissions save is idempotent (2026-12-04). From 09:29 UTC a page on the developer's machine
-- resent one permissions save every second with the revision before the last save, and each was refused with
-- «تغير ملف الموظف أعد فتحه», about 3,600 database errors an hour. A stale save whose role and ticks equal what is already
-- saved now returns the current revision; a stale save that would change anything is still refused.
BEGIN;
DO $save$
DECLARE d text := pg_get_functiondef('public.aldeem_employee_access_save(uuid,uuid,jsonb,integer)'::regprocedure);
  a text := $x$IF e.revision IS DISTINCT FROM p_revision THEN RAISE EXCEPTION 'تغير ملف الموظف أعد فتحه' USING ERRCODE = '40001'; END IF;$x$;
BEGIN
  IF (length(d) - length(replace(d, a, ''))) / length(a) <> 1 THEN RAISE EXCEPTION 'access save anchor changed'; END IF;
  EXECUTE replace(d, a, $x$IF e.revision IS DISTINCT FROM p_revision THEN
    IF aldeem_people_private.clean_actions(coalesce(e.payload->'pageActions', '{}'::jsonb)) = acts AND (e.payload->>'jobRoleId') IS NOT DISTINCT FROM p_role::text THEN RETURN e.revision; END IF;
    RAISE EXCEPTION 'تغير ملف الموظف أعد فتحه' USING ERRCODE = '40001';
  END IF;$x$);
END $save$;
COMMIT;
