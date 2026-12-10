BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '30s';

-- «حذف» on «الحضور والإجازات» (migration 20261210150000) opens the attendance write gate by itself: an employee who holds
-- only view and delete reaches the delete operation, whose own database grant still decides
DO $att$
DECLARE d text;
BEGIN
  d := pg_get_functiondef('erp_attendance_private.authorize(uuid,boolean)'::regprocedure);
  IF (length(d) - length(replace(d, $o$ARRAY['create','update','approve']$o$, ''))) / length($o$ARRAY['create','update','approve']$o$) <> 2 THEN RAISE EXCEPTION 'attendance authorize anchor changed'; END IF;
  EXECUTE replace(d, $o$ARRAY['create','update','approve']$o$, $n$ARRAY['create','update','delete','approve']$n$);
  d := pg_get_functiondef('erp_attendance_private.capabilities(uuid,text,boolean)'::regprocedure);
  IF position($o$ARRAY['create','update','approve']$o$ IN d) = 0 THEN RAISE EXCEPTION 'attendance capabilities anchor changed'; END IF;
  EXECUTE replace(d, $o$ARRAY['create','update','approve']$o$, $n$ARRAY['create','update','delete','approve']$n$);
END $att$;

COMMIT;
