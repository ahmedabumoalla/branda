-- Khayal Aldeem split payment: the network part names its terminal in splitNetworkId, because a cash sale may not carry
-- networkId (the cash tender refuses it). Follows 20261204225000_aldeem_pos_discounts_split.
BEGIN;
DO $split$
DECLARE d text := pg_get_functiondef('aldeem_pos_private.split_card(uuid,aldeem_pos_private.points,public.bf_shifts,jsonb,uuid)'::regprocedure);
  a text := $x$(p_payload - 'method') || '{"method":"card"}'::jsonb$x$;
BEGIN
  IF (length(d) - length(replace(d, a, ''))) / length(a) <> 1 THEN RAISE EXCEPTION 'split card anchor changed'; END IF;
  EXECUTE replace(d, a, $x$(p_payload - 'method' - 'networkId') || jsonb_build_object('method', 'card', 'networkId', nullif(p_payload->>'splitNetworkId', ''))$x$);
END $split$;
COMMIT;
