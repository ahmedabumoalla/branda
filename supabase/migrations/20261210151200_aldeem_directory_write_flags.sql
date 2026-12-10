BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '30s';

-- «إضافة» or «حذف» alone on «إدارة الفروع» and the organization pages (departments, designations, types) passed the
-- database check but the page hid its buttons, because canWrite only followed «تعديل». canWrite now follows any write
-- tick; each button still checks its own tick on the page and in the database. The branch staff list (for «مدير الفرع»)
-- stays with «تعديل», which is what saving a manager needs
DO $fix$
DECLARE d text := pg_get_functiondef('public.aldeem_branch_directory()'::regprocedure);
  o1 text := $o$'canWrite', manage))$o$;
  n1 text := $n$'canWrite', manage OR aldeem_people_private.section_allowed(c, ARRAY['branch-management'], ARRAY['create', 'delete'])))$n$;
  e text := pg_get_functiondef('public.aldeem_org_directory(text)'::regprocedure);
  o2 text := $o$'canWrite', brand_finance_private.role_for(c) = 'owner' OR erp_access_private.allowed(c, 'organization', 'update')))$o$;
  n2 text := $n$'canWrite', brand_finance_private.role_for(c) = 'owner' OR erp_access_private.allowed(c, 'organization', 'update') OR erp_access_private.allowed(c, 'organization', 'create') OR erp_access_private.allowed(c, 'organization', 'delete')))$n$;
BEGIN
  IF position(o1 IN d) = 0 OR position(o2 IN e) = 0 THEN RAISE EXCEPTION 'directory anchor missing'; END IF;
  EXECUTE replace(d, o1, n1);
  EXECUTE replace(e, o2, n2);
END $fix$;

COMMIT;
