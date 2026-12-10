BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '30s';

-- Aldeem: moving an employee to another branch is a transfer the business keeps track of
-- Both branches log it in «سجل الفرع» with the employee and the other branch, the employee file logs «نقل بين الفروع»,
-- and a branch manager who leaves the branch stops being its manager
-- Branch data access (موظفو الفرع) stays an explicit grant on its own screen
CREATE OR REPLACE FUNCTION aldeem_people_private.employee_transferred()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE who text := concat_ws(' ', NEW.first_name, NEW.last_name);
  actor uuid := coalesce(auth.uid(), (SELECT owner_user_id FROM public.cafes WHERE id = NEW.cafe_id));
  from_name text := (SELECT name FROM public.branches WHERE id = OLD.branch_id);
  to_name text := (SELECT name FROM public.branches WHERE id = NEW.branch_id);
BEGIN
  IF NEW.cafe_id IS DISTINCT FROM aldeem_people_private.cafe() OR NEW.branch_id IS NOT DISTINCT FROM OLD.branch_id THEN RETURN NEW; END IF;
  DELETE FROM aldeem_people_private.branch_managers WHERE branch_id = OLD.branch_id AND employee_id = NEW.id;
  IF OLD.branch_id IS NOT NULL THEN
    INSERT INTO public.erp_branch_events(cafe_id, branch_id, action, payload, actor)
    VALUES (NEW.cafe_id, OLD.branch_id, 'employee_out', jsonb_build_object('employeeId', NEW.id, 'name', who, 'code', NEW.code, 'branch', to_name), actor);
  END IF;
  IF NEW.branch_id IS NOT NULL THEN
    INSERT INTO public.erp_branch_events(cafe_id, branch_id, action, payload, actor)
    VALUES (NEW.cafe_id, NEW.branch_id, 'employee_in', jsonb_build_object('employeeId', NEW.id, 'name', who, 'code', NEW.code, 'branch', from_name), actor);
  END IF;
  INSERT INTO public.erp_hr_events(cafe_id, record_id, action, actor) VALUES (NEW.cafe_id, NEW.id, 'transfer', actor);
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION aldeem_people_private.employee_transferred() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS aldeem_employee_transferred ON public.erp_hr_employees;
CREATE TRIGGER aldeem_employee_transferred AFTER UPDATE OF branch_id ON public.erp_hr_employees
  FOR EACH ROW EXECUTE FUNCTION aldeem_people_private.employee_transferred();

-- «سجل الفرع» shows who joined or left and from or to which branch, and who was named manager
DO $det$
DECLARE d text := pg_get_functiondef('public.aldeem_branch_detail(uuid)'::regprocedure);
  o1 text := $o$jsonb_build_object('id', ev.id, 'action', ev.action, 'created_at', ev.created_at,$o$;
  n1 text := $n$jsonb_build_object('id', ev.id, 'action', ev.action, 'created_at', ev.created_at,
        'detail', CASE WHEN ev.action IN ('employee_in', 'employee_out', 'manager') THEN jsonb_build_object('name', ev.payload->>'name', 'branch', ev.payload->>'branch') END,$n$;
BEGIN
  IF position(o1 IN d) = 0 THEN RAISE EXCEPTION 'branch detail anchor missing'; END IF;
  IF position($k$'detail', CASE WHEN ev.action$k$ IN d) = 0 THEN EXECUTE replace(d, o1, n1); END IF;
END $det$;

COMMIT;
