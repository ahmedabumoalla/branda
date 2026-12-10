BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '30s';

-- purchases.credit is the key a credit (deferred) purchase invoice needs at save and at approval
-- The shared page-permission table carries it on purchase-invoices create and approve; a later full redefinition of page_matrix()
-- that drops these two rows would silently refuse every credit purchase for employees, so this migration asserts them and pins a note on the function
DO $check$
BEGIN
  IF (SELECT count(*) FROM aldeem_people_private.page_matrix() WHERE section = 'purchase-invoices' AND kind = 'key' AND a = 'purchases.credit' AND action IN ('create', 'approve')) <> 2 THEN
    RAISE EXCEPTION 'page_matrix() lost the purchases.credit rows on purchase-invoices create/approve';
  END IF;
END $check$;

COMMENT ON FUNCTION aldeem_people_private.page_matrix() IS
  'Shared Aldeem page-permission table. Any full redefinition must keep the purchases.credit key rows on purchase-invoices create and approve (credit purchase invoices), asserted in 20261210170200';

COMMIT;
