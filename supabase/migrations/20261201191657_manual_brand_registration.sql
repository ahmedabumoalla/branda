BEGIN;
SET LOCAL lock_timeout = '5s';

-- A deployment with the former signup form may still be serving requests.
-- Block both new challenges and consumption of proofs verified before cutover.
CREATE FUNCTION owner_onboarding_private.require_manual_registration() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  RAISE EXCEPTION 'manual_brand_registration_required' USING ERRCODE = '42501';
END;
$$;
REVOKE ALL ON FUNCTION owner_onboarding_private.require_manual_registration()
  FROM PUBLIC, anon, authenticated, service_role;

CREATE TRIGGER require_manual_registration_on_start
  BEFORE INSERT ON owner_onboarding_private.challenges
  FOR EACH ROW EXECUTE FUNCTION owner_onboarding_private.require_manual_registration();
CREATE TRIGGER require_manual_registration_on_completion
  BEFORE UPDATE OF consumed_by ON owner_onboarding_private.challenges
  FOR EACH ROW WHEN (NEW.consumed_by IS NOT NULL AND OLD.consumed_by IS DISTINCT FROM NEW.consumed_by)
  EXECUTE FUNCTION owner_onboarding_private.require_manual_registration();
COMMIT;
