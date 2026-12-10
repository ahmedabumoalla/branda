BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '30s';

-- The courier opens a dispatched order from his board only to carry it: the detail payload still sent him each line's unit selling price,
-- the sent value, the difference and the source stock. Least privilege: these figures now reach only the owner, the order's creator
-- and holders of a transfer page view tick (inventory-transfers, workshop-product-order, workshop-branch-requests, workshop-deliveries)
-- A courier-only role (workshop-courier) receives null for them and 'prices': false, and the window hides the columns from that flag
CREATE OR REPLACE FUNCTION aldeem_pack_private.sees_prices(c uuid, p_creator uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  SELECT coalesce((p_creator IS NOT NULL AND p_creator = auth.uid())
    OR aldeem_pack_private.ticked(c, 'inventory-transfers', 'view')
    OR aldeem_pack_private.ticked(c, 'workshop-product-order', 'view')
    OR aldeem_pack_private.ticked(c, 'workshop-branch-requests', 'view')
    OR aldeem_pack_private.ticked(c, 'workshop-deliveries', 'view'), false);
$function$;
REVOKE ALL ON FUNCTION aldeem_pack_private.sees_prices(uuid, uuid) FROM PUBLIC, anon, authenticated;

DO $migration$
DECLARE def text := pg_get_functiondef('public.aldeem_transfer_read(uuid,text,uuid,jsonb)'::regprocedure);
  pairs text[][] := ARRAY[
    ARRAY['status_filter text :=', 'priced boolean; status_filter text :='],
    ARRAY[$a$USING ERRCODE = '42501'; END IF;
    RETURN jsonb_build_object('id', t.id$a$, $b$USING ERRCODE = '42501'; END IF;
    priced := owner OR aldeem_pack_private.sees_prices(c, t.created_by);
    RETURN jsonb_build_object('id', t.id$b$],
    ARRAY[$a$'reason', t.reason, 'revision', t.revision,$a$, $b$'reason', t.reason, 'revision', t.revision, 'prices', priced,$b$],
    ARRAY[$a$'sentValue', l.sent_value, 'difference', l.difference_value, 'available', coalesce(st.quantity, 0),$a$,
          $b$'sentValue', CASE WHEN priced THEN l.sent_value END, 'difference', CASE WHEN priced THEN l.difference_value END, 'available', CASE WHEN priced THEN coalesce(st.quantity, 0) END,$b$],
    ARRAY[$a$'price', aldeem_pack_private.unit_price(c, i.id, coalesce(l.unit_name, i.unit)),$a$,
          $b$'price', CASE WHEN priced THEN aldeem_pack_private.unit_price(c, i.id, coalesce(l.unit_name, i.unit)) END,$b$],
    ARRAY[$a$'value', (SELECT coalesce(sum(l.sent_value), 0) FROM aldeem_pack_private.transfer_lines l WHERE l.cafe_id = c AND l.transfer_id = x.id),$a$,
          $b$'value', CASE WHEN owner OR aldeem_pack_private.sees_prices(c, x.created_by) THEN (SELECT coalesce(sum(l.sent_value), 0) FROM aldeem_pack_private.transfer_lines l WHERE l.cafe_id = c AND l.transfer_id = x.id) END,$b$]];
  i int; n int;
BEGIN
  FOR i IN 1 .. array_length(pairs, 1) LOOP
    n := (length(def) - length(replace(def, pairs[i][1], ''))) / length(pairs[i][1]);
    IF n <> 1 THEN RAISE EXCEPTION 'aldeem_transfer_read: expected one match for part %, found %', i, n; END IF;
    def := replace(def, pairs[i][1], pairs[i][2]);
  END LOOP;
  EXECUTE def;
END $migration$;

COMMIT;
