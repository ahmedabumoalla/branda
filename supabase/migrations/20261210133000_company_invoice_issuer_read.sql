-- The invoice form read the seller's national address straight from erp_system_settings with the service role, but that
-- table is revoked from service_role since 2026-11-13, so the read always failed with «تعذر تحميل بيانات البائع» and the
-- form could never issue. This narrow reader returns the same seller the issuing functions stamp on the invoice
-- (brand_finance_private.company_seller) and is callable by the server only
BEGIN;
SET LOCAL lock_timeout='2s';
SET LOCAL statement_timeout='30s';

CREATE OR REPLACE FUNCTION public.company_invoice_issuer(p_cafe uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO '' AS $$
  SELECT jsonb_build_object(
    'name', c.name,
    'vatNumber', coalesce(nullif(btrim(s.tax_number), ''), ''),
    'address', coalesce(brand_finance_private.company_seller(c.id, '{}'::jsonb)->>'address', ''),
    'fromAccountSettings', EXISTS (SELECT 1 FROM public.erp_system_settings g WHERE g.cafe_id = c.id AND g.kind = 'general'))
  FROM public.cafes c LEFT JOIN public.cafe_settings s ON s.cafe_id = c.id
  WHERE c.id = p_cafe
$$;
REVOKE ALL ON FUNCTION public.company_invoice_issuer(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.company_invoice_issuer(uuid) TO service_role;

COMMIT;
