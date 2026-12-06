BEGIN;

-- The manual account creation transaction saves its chosen plans in the private draft.
-- The existing welcome claim owns the password, receipt and trial transition.
ALTER TABLE brand_onboarding_private.accounts ADD COLUMN auto_welcome_after timestamptz;
CREATE INDEX accounts_auto_welcome_due ON brand_onboarding_private.accounts (coalesce(auto_welcome_after, created_at), id)
  WHERE draft ? 'welcomePlanIds' AND state = 'ready';

CREATE FUNCTION public.next_manual_owner_welcome()
RETURNS TABLE(actor_id uuid, cafe_id uuid)
LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  WITH due AS (
    SELECT a.id FROM brand_onboarding_private.accounts a
    JOIN public.cafes c ON c.id = a.cafe_id AND c.status = 'active' AND c.deleted_at IS NULL
    JOIN public.profiles p ON p.id = a.created_by AND p.role = 'platform_admin' AND p.status = 'active'
    CROSS JOIN LATERAL (SELECT subscription_terms_private.state(a.cafe_id)->'currentPlanIds' AS ids) plans
    WHERE a.state = 'ready' AND a.draft ? 'welcomePlanIds'
      AND coalesce(a.auto_welcome_after, a.created_at) <= now() AND a.pending_edit IS NULL
      AND length(coalesce(a.draft->>'ownerName', '')) >= 2
      AND coalesce((a.draft->>'passwordReady')::boolean, true)
      AND brand_phone_private.canonical(a.cafe_id, coalesce(a.draft->>'phone', ''))
      AND a.draft->'welcomePlanIds' @> plans.ids AND a.draft->'welcomePlanIds' <@ plans.ids
    ORDER BY coalesce(a.auto_welcome_after, a.created_at), a.id LIMIT 1 FOR UPDATE OF a SKIP LOCKED
  )
  UPDATE brand_onboarding_private.accounts a SET auto_welcome_after = now() + interval '20 minutes'
  FROM due WHERE a.id = due.id RETURNING a.created_by, a.cafe_id
$$;

REVOKE ALL ON FUNCTION public.next_manual_owner_welcome() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.next_manual_owner_welcome() TO service_role;
COMMIT;
