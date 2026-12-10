BEGIN;
SET LOCAL lock_timeout='2s';
SET LOCAL statement_timeout='30s';
-- Aldeem back-office audit, fork C (2026-12-10): a franchise product now links a partner to an inventory catalogue
-- product (migration 20261210124200), so its key points at bf_items instead of menu_products. No franchise product
-- existed before this change: Aldeem has no menu products, so none could be saved
ALTER TABLE aldeem_franchise_private.records DROP CONSTRAINT records_product_id_fkey;
ALTER TABLE aldeem_franchise_private.records ADD CONSTRAINT records_product_id_fkey FOREIGN KEY (product_id) REFERENCES public.bf_items(id);
COMMIT;
