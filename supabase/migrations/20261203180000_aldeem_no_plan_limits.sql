-- Khayal Aldeem is a unique account outside Branda's plans (user, 2026-12-03: «لا تلتزم بأي باقة او خيار في خيارات برندة»).
-- The plan cap on cash, bank and POS accounts no longer applies to Aldeem; every other treasury rule (archiving with a balance,
-- open shifts, linked banks, terminal fees) stays exactly as it is.
BEGIN;
DO $cap$
DECLARE d text := pg_get_functiondef('brand_finance_private.treasury_account_guard()'::regprocedure);
  a text := $x$IF NEW.deleted_at IS NULL AND (NEW.kind='cash' OR NEW.active) AND (TG_OP='INSERT' OR (NEW.active AND NOT OLD.active))$x$;
BEGIN
  IF (length(d) - length(replace(d, a, ''))) / length(a) <> 1 THEN RAISE EXCEPTION 'treasury_account_guard changed, review the anchor'; END IF;
  EXECUTE replace(d, a, $x$IF NOT EXISTS(SELECT 1 FROM public.cafes WHERE id=NEW.cafe_id AND slug='khayal-aldeem') AND NEW.deleted_at IS NULL AND (NEW.kind='cash' OR NEW.active) AND (TG_OP='INSERT' OR (NEW.active AND NOT OLD.active))$x$);
END $cap$;
COMMIT;
