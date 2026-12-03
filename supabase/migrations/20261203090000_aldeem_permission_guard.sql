-- Khayal Aldeem: only the account owner decides what an employee may do.
-- An employee with the right to edit employee files must not be able to change anyone's page permissions or sign-in link,
-- their own included, through the ordinary employee form or a direct call. A save that leaves the permission keys out
-- (an older form) keeps the saved permissions instead of wiping them.
BEGIN;

CREATE FUNCTION aldeem_people_private.guard_employee() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $$
DECLARE owner boolean := auth.uid() IS NULL OR EXISTS (SELECT 1 FROM public.cafes WHERE id = NEW.cafe_id AND owner_user_id = auth.uid());
  k text;
BEGIN
  IF NEW.cafe_id IS DISTINCT FROM aldeem_people_private.cafe() THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' THEN
    IF NOT owner THEN
      NEW.payload := coalesce(NEW.payload, '{}'::jsonb) - 'pageActions' - 'sidebarSections' - 'userId';
      NEW.user_id := NULL;
    END IF;
    RETURN NEW;
  END IF;
  FOREACH k IN ARRAY ARRAY['pageActions', 'sidebarSections'] LOOP
    IF NOT owner OR NOT (coalesce(NEW.payload, '{}'::jsonb) ? k) THEN
      NEW.payload := CASE WHEN OLD.payload ? k THEN jsonb_set(coalesce(NEW.payload, '{}'::jsonb), ARRAY[k], OLD.payload -> k) ELSE coalesce(NEW.payload, '{}'::jsonb) - k END;
    END IF;
  END LOOP;
  IF NOT owner THEN
    NEW.user_id := OLD.user_id;
    NEW.payload := CASE WHEN OLD.payload ? 'userId' THEN jsonb_set(NEW.payload, '{userId}', OLD.payload -> 'userId') ELSE NEW.payload - 'userId' END;
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER aldeem_employee_guard BEFORE INSERT OR UPDATE ON public.erp_hr_employees FOR EACH ROW EXECUTE FUNCTION aldeem_people_private.guard_employee();

REVOKE ALL ON FUNCTION aldeem_people_private.guard_employee() FROM PUBLIC, anon, authenticated, service_role;
COMMIT;
