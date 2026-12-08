-- Khayal Aldeem «إعدادات فواتير المبيعات»: the stock display switch saves for the owner and for a platform administrator in
-- maintenance mode (2026-12-08, user's report «تعذر حفظ إعداد عرض الرصيد»). The policy save already treats maintenance as the
-- owner through brand_finance_private.role_for; this switch checked cafes.owner_user_id only and refused the administrator.
-- Employees keep reading it through their sales ticks and still cannot change it.
BEGIN;

CREATE OR REPLACE FUNCTION public.aldeem_sales_display(p_show_stock boolean DEFAULT NULL) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $$
DECLARE c uuid := aldeem_people_private.cafe(); owner boolean;
BEGIN
  owner := c IS NOT NULL AND auth.uid() IS NOT NULL AND (
    EXISTS (SELECT 1 FROM public.cafes WHERE id = c AND owner_user_id = auth.uid())
    OR (EXISTS (SELECT 1 FROM public.profiles WHERE id = auth.uid() AND role = 'platform_admin' AND status = 'active')
        AND brand_finance_private.invoice_settings_maintenance(c)));
  IF c IS NULL OR auth.uid() IS NULL OR NOT (owner OR aldeem_people_private.section_allowed(c, ARRAY['sales-invoices','sales-quotes','sales-returns'], ARRAY['view','create','update'])) THEN
    RAISE EXCEPTION 'هذه الصفحة ليست ضمن صلاحياتك' USING ERRCODE = '42501';
  END IF;
  IF p_show_stock IS NOT NULL THEN
    IF NOT owner THEN RAISE EXCEPTION 'إعدادات فواتير المبيعات يغيرها المالك' USING ERRCODE = '42501'; END IF;
    INSERT INTO aldeem_sales_private.display (cafe_id, show_stock) VALUES (c, p_show_stock)
    ON CONFLICT (cafe_id) DO UPDATE SET show_stock = excluded.show_stock, revision = aldeem_sales_private.display.revision + 1, updated_at = now();
  END IF;
  RETURN jsonb_build_object('showStock', coalesce((SELECT show_stock FROM aldeem_sales_private.display WHERE cafe_id = c), false));
END $$;

REVOKE ALL ON FUNCTION public.aldeem_sales_display(boolean) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.aldeem_sales_display(boolean) TO authenticated;
COMMIT;
