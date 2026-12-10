BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '30s';

-- Khayal Aldeem: erp_inventory_read serves the products register and the inventory settings pages. It checked only the
-- ERP inventory read, which many other pages grant (the courier, the workshop and transfers pages), so an employee given
-- only «مندوب التوصيل بين الفروع» could read the whole products register and its stock by calling it. It now answers to
-- the view tick of a page that shows it. section_gate does nothing for other brands and lets the owner through
DO $m$
DECLARE d text := pg_get_functiondef('public.erp_inventory_read(uuid,jsonb)'::regprocedure);
  a text := 'AS $function$BEGIN RETURN employee_access_private.invoke(';
BEGIN
  IF position(a IN d) = 0 OR position('section_gate(' IN d) > 0 THEN RAISE EXCEPTION 'erp_inventory_read anchor not found or already gated'; END IF;
  EXECUTE replace(d, a, $b$AS $function$BEGIN PERFORM aldeem_people_private.section_gate(p_cafe, ARRAY['inventory-products','inventory-warehouses','inventory-disposal-orders','config-price-lists','config-inventory','config-barcodes','config-units','config-categories','config-brands','config-employee-warehouses'], ARRAY['view']); RETURN employee_access_private.invoke($b$);
END $m$;

COMMIT;
