-- User report 2026-12-07 (خيال الديم): the email sign-in was created and given a staff row, but this trigger reverted the
-- employee link because the platform administrator was not counted as the owner. It now is, as in assert_owner
CREATE OR REPLACE FUNCTION aldeem_people_private.guard_employee()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE owner boolean := auth.uid() IS NULL OR public.is_platform_admin() OR EXISTS (SELECT 1 FROM public.cafes WHERE id = NEW.cafe_id AND owner_user_id = auth.uid());
  granted boolean := coalesce(current_setting('aldeem.people_grant', true), '') = NEW.id::text;
  k text;
BEGIN
  IF NEW.cafe_id IS DISTINCT FROM aldeem_people_private.cafe() THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' THEN
    IF NOT owner THEN
      NEW.payload := coalesce(NEW.payload, '{}'::jsonb) - 'pageActions' - 'sidebarSections' - 'userId' - 'jobRoleId';
      NEW.user_id := NULL;
    END IF;
    RETURN NEW;
  END IF;
  FOREACH k IN ARRAY ARRAY['pageActions', 'sidebarSections', 'jobRoleId'] LOOP
    -- inside a checked call the new state stands as sent (a removed role stays removed); elsewhere a missing key keeps the saved one
    IF NOT (owner OR granted) OR (NOT granted AND NOT (coalesce(NEW.payload, '{}'::jsonb) ? k)) THEN
      NEW.payload := CASE WHEN OLD.payload ? k THEN jsonb_set(coalesce(NEW.payload, '{}'::jsonb), ARRAY[k], OLD.payload -> k) ELSE coalesce(NEW.payload, '{}'::jsonb) - k END;
    END IF;
  END LOOP;
  IF NOT owner THEN
    NEW.user_id := OLD.user_id;
    NEW.payload := CASE WHEN OLD.payload ? 'userId' THEN jsonb_set(NEW.payload, '{userId}', OLD.payload -> 'userId') ELSE NEW.payload - 'userId' END;
  END IF;
  RETURN NEW;
END $function$;
