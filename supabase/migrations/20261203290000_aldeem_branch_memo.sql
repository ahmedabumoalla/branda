-- Khayal Aldeem speed: every branch-scoped view checks the viewer's current branch for each row, so a page listing 357
-- accounts computed it 357 times (about 300 ms). For Aldeem only, the answer is computed once per request and reused for
-- the rest of that request (same user, same statement start). The rule itself is unchanged; other brands are untouched.
BEGIN;
DO $core$
DECLARE d text := pg_get_functiondef('erp_branch_private.current_branch_before_provider_payment(uuid)'::regprocedure);
BEGIN
  EXECUTE replace(d, 'erp_branch_private.current_branch_before_provider_payment(', 'erp_branch_private.current_branch_core(');
END $core$;
REVOKE ALL ON FUNCTION erp_branch_private.current_branch_core(uuid) FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION erp_branch_private.current_branch_before_provider_payment(c uuid) RETURNS uuid LANGUAGE plpgsql STABLE SET search_path TO ''
AS $$
DECLARE k text; memo text; b uuid;
BEGIN
  IF c IS DISTINCT FROM 'd027657c-c109-4b4f-9c89-53f8f652c28c'::uuid THEN RETURN erp_branch_private.current_branch_core(c); END IF;
  k := coalesce(auth.uid()::text, '-') || '|' || statement_timestamp()::text;
  memo := current_setting('aldeem.branch_memo', true);
  IF memo IS NOT NULL AND split_part(memo, '#', 1) = k THEN RETURN nullif(split_part(memo, '#', 2), '')::uuid; END IF;
  b := erp_branch_private.current_branch_core(c);
  PERFORM set_config('aldeem.branch_memo', k || '#' || coalesce(b::text, ''), true);
  RETURN b;
END $$;
COMMIT;
