BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '30s';

-- Aldeem productive families: deleting a family that has no documents failed on the immutable guard of its own event log
-- (the creation event), so «حذف الأسرة» always ended in «تعذر حفظ العملية». The log stays immutable: an event is removed only
-- inside aldeem_family_write's delete_family for that same family, which marks the family in a transaction-local setting.
-- Its supplier card is deleted, or switched off when another guard keeps it
CREATE FUNCTION brand_finance_private.family_events_guard() RETURNS trigger LANGUAGE plpgsql SET search_path TO ''
AS $$
BEGIN
  IF TG_OP = 'DELETE' AND current_setting('aldeem.family_delete', true) = OLD.family_id::text THEN RETURN OLD; END IF;
  RAISE EXCEPTION 'Posted finance records are immutable';
END $$;
REVOKE ALL ON FUNCTION brand_finance_private.family_events_guard() FROM PUBLIC;

DROP TRIGGER immutable ON public.erp_family_events;
CREATE TRIGGER immutable BEFORE DELETE OR UPDATE ON public.erp_family_events FOR EACH ROW EXECUTE FUNCTION brand_finance_private.family_events_guard();

CREATE FUNCTION pg_temp.patch(p_fn regprocedure, p_anchor text, p_replacement text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE d text := pg_get_functiondef(p_fn); n int := (length(d) - length(replace(d, p_anchor, ''))) / length(p_anchor);
BEGIN
  IF n <> 1 THEN RAISE EXCEPTION 'anchor in % found % times: %', p_fn, n, left(p_anchor, 90); END IF;
  EXECUTE replace(d, p_anchor, p_replacement);
END $$;

SELECT pg_temp.patch('public.aldeem_family_write(uuid, uuid, text, jsonb)'::regprocedure,
  $p$    DELETE FROM public.erp_family_events WHERE cafe_id = c AND family_id = f.id;
$p$,
  $p$    PERFORM set_config('aldeem.family_delete', f.id::text, true);
    DELETE FROM public.erp_family_events WHERE cafe_id = c AND family_id = f.id;
    PERFORM set_config('aldeem.family_delete', '', true);
$p$);

SELECT pg_temp.patch('public.aldeem_family_write(uuid, uuid, text, jsonb)'::regprocedure,
  $p$    EXCEPTION WHEN foreign_key_violation THEN
      UPDATE public.bf_parties SET active = false WHERE cafe_id = c AND id = f.supplier_id;$p$,
  $p$    EXCEPTION WHEN OTHERS THEN
      UPDATE public.bf_parties SET active = false WHERE cafe_id = c AND id = f.supplier_id;$p$);

COMMIT;
