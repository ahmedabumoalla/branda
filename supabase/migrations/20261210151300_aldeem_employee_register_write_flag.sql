BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '30s';

-- «حذف» (or «إضافة») alone on «إدارة الموظفين» passed the database check but the employee file hid its button: the
-- register's canWrite only followed «تعديل». It now follows any write tick; canCreate, canUpdate and canDelete still
-- come from each tick's own grant, and every write keeps its own check
DO $hr$
DECLARE d text := pg_get_functiondef('erp_access_private.snapshot_erp_hr_read(uuid,jsonb)'::regprocedure);
  o1 text := $o$'canWrite',r='owner' OR aldeem_people_private.section_allowed(p_cafe_id,ARRAY['employee-management'],ARRAY['update'])$o$;
  n1 text := $n$'canWrite',r='owner' OR aldeem_people_private.section_allowed(p_cafe_id,ARRAY['employee-management'],ARRAY['create','update','delete'])$n$;
BEGIN
  IF position(o1 IN d) = 0 THEN RAISE EXCEPTION 'hr snapshot anchor missing'; END IF;
  EXECUTE replace(d, o1, n1);
END $hr$;

COMMIT;
