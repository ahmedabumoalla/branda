-- Khayal Aldeem seller defaults take card too (2026-12-04). A seller with no saved definition got the screen's six defaults,
-- which had no network payment, so the till could take cash only. The defaults now add «إدخال الشبكات», «المدفوع شبكة» and
-- «مرتجعات شبكة» beside the cash ones.
BEGIN;
DO $defaults$
DECLARE d text := pg_get_functiondef('aldeem_pos_private.seller_defaults()'::regprocedure);
  a text := $x$"مبيعات نقدية","مرتجعات نقدية","المدفوع نقدًا"]$x$;
BEGIN
  IF (length(d) - length(replace(d, a, ''))) / length(a) <> 1 THEN RAISE EXCEPTION 'seller defaults anchor changed'; END IF;
  EXECUTE replace(d, a, $x$"مبيعات نقدية","مرتجعات نقدية","المدفوع نقدًا","إدخال الشبكات","المدفوع شبكة","مرتجعات شبكة"]$x$);
END $defaults$;
REVOKE ALL ON FUNCTION aldeem_pos_private.seller_defaults() FROM PUBLIC, anon, authenticated, service_role;
COMMIT;
