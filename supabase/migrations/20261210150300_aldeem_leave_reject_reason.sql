BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '30s';

-- Aldeem: refusing a leave or permission request from the attendance pages needs a reason, as it already does from
-- «بياناتي» (migration 20261210122100), so the employee always reads why his request was refused
DO $rej$
DECLARE d text := (SELECT pg_get_functiondef(p.oid) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'erp_attendance_private' AND p.proname = 'leave_action');
  old text := $o$IF length(note)>2000 THEN RAISE EXCEPTION 'ملاحظة الموافقة أطول من المسموح';END IF;$o$;
  new text := $n$IF length(note)>2000 THEN RAISE EXCEPTION 'ملاحظة الموافقة أطول من المسموح';END IF;IF p_action='reject_leave' AND length(btrim(note))=0 AND p_cafe=aldeem_people_private.cafe() THEN RAISE EXCEPTION 'اكتب سبب الرفض ليظهر للموظف';END IF;$n$;
BEGIN
  IF (length(d) - length(replace(d, old, ''))) / length(old) <> 1 THEN RAISE EXCEPTION 'leave_action anchor changed'; END IF;
  EXECUTE replace(d, old, new);
END $rej$;

COMMIT;
