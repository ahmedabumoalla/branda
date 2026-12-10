BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '30s';

-- The courier's view of an order must answer true or false, never NULL: an order nobody picked up gave NULL, and NOT NULL
-- let the order detail open for a holder of the courier tick before the workshop dispatched it
CREATE OR REPLACE FUNCTION aldeem_pack_private.courier_sees(c uuid, x aldeem_pack_private.transfers) RETURNS boolean
LANGUAGE sql STABLE SET search_path TO '' AS $$
  SELECT coalesce(aldeem_pack_private.ticked(c, 'workshop-courier', 'view')
    AND EXISTS (SELECT FROM aldeem_pack_private.sites WHERE cafe_id = c AND warehouse_id = x.source_id AND kind = 'workshop')
    AND ((x.status = 'dispatched' AND (x.courier_id IS NULL OR x.courier_id = auth.uid())) OR x.picked_up_by IS NOT DISTINCT FROM auth.uid() AND x.picked_up_by IS NOT NULL), false);
$$;
REVOKE ALL ON FUNCTION aldeem_pack_private.courier_sees(uuid, aldeem_pack_private.transfers) FROM PUBLIC;
COMMIT;
