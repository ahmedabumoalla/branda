-- Khayal Aldeem: every sale is a tax invoice. VAT rate and inclusive pricing come from the account's finance settings and the
-- seller identity (legal name, 15-digit VAT number, commercial identifier, national address) from the central Account Settings.
-- The rate is never taken from the client: brand_finance_private.execute_before_treasury computes tax from bf_settings.
-- A sale row for Aldeem is refused until the rate and the VAT number are set, whatever path inserts it (Aldeem cashier,
-- generic finance POS, offline sync, company invoices). Refunds stay open so earlier invoices can always be credited.
-- Other brands are untouched; no historical row changes.
BEGIN;

CREATE SCHEMA IF NOT EXISTS aldeem_tax_private;
REVOKE ALL ON SCHEMA aldeem_tax_private FROM PUBLIC, anon, authenticated, service_role;

-- What is missing before Aldeem may issue tax invoices (empty when ready)
CREATE FUNCTION aldeem_tax_private.missing(c uuid) RETURNS text[] LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO ''
AS $$
  SELECT array_remove(ARRAY[
    CASE WHEN coalesce((SELECT vat_rate FROM public.bf_settings WHERE cafe_id = c), 0) <= 0 THEN 'نسبة ضريبة القيمة المضافة' END,
    CASE WHEN coalesce((SELECT btrim(tax_number) FROM public.cafe_settings WHERE cafe_id = c), '') !~ '^3[0-9]{13}3$' THEN 'الرقم الضريبي للمنشأة' END
  ], NULL);
$$;

CREATE FUNCTION aldeem_tax_private.guard_sale() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $$
DECLARE gaps text[];
BEGIN
  IF NEW.kind <> 'sale' OR NOT EXISTS (SELECT 1 FROM public.cafes WHERE id = NEW.cafe_id AND slug = 'khayal-aldeem') THEN RETURN NEW; END IF;
  gaps := aldeem_tax_private.missing(NEW.cafe_id);
  IF cardinality(gaps) > 0 THEN
    RAISE EXCEPTION 'أكمل % من إعدادات الحساب قبل إصدار الفواتير الضريبية', array_to_string(gaps, ' و') USING ERRCODE = '22023';
  END IF;
  IF coalesce(NEW.vat_rate, 0) <= 0 THEN RAISE EXCEPTION 'الفاتورة بلا ضريبة قيمة مضافة راجع إعدادات الحساب' USING ERRCODE = '22023'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER aldeem_tax_invoice_guard BEFORE INSERT ON public.bf_documents FOR EACH ROW WHEN (NEW.kind = 'sale') EXECUTE FUNCTION aldeem_tax_private.guard_sale();

-- The tax card in Aldeem's account settings: current rate and identity, and what is missing
CREATE FUNCTION public.aldeem_tax_status(p_cafe uuid) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO ''
AS $$
DECLARE r text; s public.bf_settings; seller jsonb; g jsonb;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.cafes WHERE id = p_cafe AND slug = 'khayal-aldeem') THEN RAISE EXCEPTION 'هذه المساحة خاصة بحساب الديم' USING ERRCODE = '42501'; END IF;
  r := brand_finance_private.role_for(p_cafe);
  SELECT * INTO s FROM public.bf_settings WHERE cafe_id = p_cafe;
  seller := brand_finance_private.company_seller(p_cafe, '{}'::jsonb);
  SELECT payload INTO g FROM public.erp_system_settings WHERE cafe_id = p_cafe AND kind = 'general';
  RETURN jsonb_build_object(
    'vatRate', coalesce(s.vat_rate, 0), 'taxInclusive', coalesce(s.tax_inclusive, true), 'closedThrough', s.closed_through,
    'legalName', seller->>'name', 'vatNumber', coalesce(seller->>'vatNumber', ''), 'address', coalesce(seller->>'address', ''),
    'identifierType', coalesce(g->>'identifierType', ''), 'identifier', coalesce(g->>'identifier', ''),
    'missing', to_jsonb(aldeem_tax_private.missing(p_cafe)), 'canEdit', r = 'owner');
END $$;

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA aldeem_tax_private FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.aldeem_tax_status(uuid) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.aldeem_tax_status(uuid) TO authenticated;
NOTIFY pgrst, 'reload schema';
COMMIT;
