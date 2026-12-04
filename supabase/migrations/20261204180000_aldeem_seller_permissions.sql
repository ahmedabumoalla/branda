-- Khayal Aldeem seller definitions take effect (2026-12-04, user's word «لا تخلي شي للعرض فقط»). The «تعريف البائعين»
-- options were kept only in the browser. They are now saved per employee and enforced: the POS sale checks cash and network
-- payment, the network authorization number, the customer and floor seller when required, vouchers and the discount cap;
-- an Aldeem refund checks returns, cash and network refunds, the return period, refunds from earlier years and the link to
-- the original sale. The cashier receives the signed-in seller's options to hide what is not allowed. The owner is never
-- restricted; a signed-in user who is not an Aldeem employee keeps the current behaviour; an employee with no saved
-- definition gets the screen's defaults.
BEGIN;

CREATE TABLE aldeem_pos_private.seller_permissions (
  cafe_id uuid NOT NULL, employee_id uuid NOT NULL,
  flags text[] NOT NULL DEFAULT '{}', choices jsonb NOT NULL DEFAULT '{}'::jsonb, limits jsonb NOT NULL DEFAULT '{}'::jsonb,
  revision int NOT NULL DEFAULT 1, updated_by uuid, updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (cafe_id, employee_id),
  FOREIGN KEY (cafe_id, employee_id) REFERENCES public.erp_hr_employees(cafe_id, id) ON DELETE CASCADE,
  CHECK (jsonb_typeof(choices) = 'object' AND jsonb_typeof(limits) = 'object')
);
ALTER TABLE aldeem_pos_private.seller_permissions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON aldeem_pos_private.seller_permissions FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION aldeem_pos_private.seller_flag_names() RETURNS text[] LANGUAGE sql IMMUTABLE SET search_path TO ''
AS $$ SELECT ARRAY['إصدار التصحيح الضريبي مباشرة','حذف الأصناف','فتح الدرج','إلغاء فاتورة','إدخال مرتجعات','إدخال الشبكات','رقم المصادقة إجباري','عرض فاتورة البيع في المرتجع','إدخال بالباركود فقط','السماح بخروج البائع','منع تكرار الصنف','استبدال من كاونتر آخر','إيقاف الأصناف التي تجاوزت الحد','سند صرف لاستبدال','تحديد الإرجاع بعدد أيام','مرتجع من سنوات سابقة','قبول المرتجع لفاتورة بيع فقط','استخدام الكروت الخاصة','تنبيه في الجرد','مبيعات آجلة','إضافة عملاء نقديين','منع الجمع بين الخصم والبونص','استخدام العروض','إنزال الأصناف في المرتجع','إرجاع الفاتورة بكاملها','استخدام كروت الحسم','مبيعات نقدية','مرتجعات نقدية','مرتجعات استبدال','مقبوضات','مصروفات','مرتجعات شبكة','المدفوع نقدًا','المدفوع شبكة','تشغيل الفواتير المعلقة','حذف الفواتير المعلقة','طباعة الفواتير المعلقة','إدخال عميل نقدي','عدم تكرار إصدار العهدة','بائع الصالة إجباري']::text[] $$;

CREATE FUNCTION aldeem_pos_private.seller_choice_options() RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path TO ''
AS $$ SELECT '{"الكمية":["تفعيل فقط","تعطيل","تفعيل مؤشر"],"سعر البيع":["تفعيل فقط","تعطيل","تفعيل مؤشر","محظور"],"القيمة":["تفعيل فقط","تعطيل","تفعيل مؤشر"],"السعر شامل الضريبة":["تفعيل فقط","تعطيل","تفعيل مؤشر"],"استخدام الخصم":["غير مستخدم","على إجمالي الفاتورة","على مستوى الصنف","الحسم"],"حد الحسم":["غير مستخدم","على إجمالي الفاتورة"],"حذف أجزاء العملة":["تشغيل فقط","تشغيل وتعديل","تعديل فقط"],"طباعة الفاتورة":["آخر فاتورة","تعطيل","كل الفواتير"],"إدخال بيانات العميل":["دون طلب","تنبيه","إجباري"]}'::jsonb $$;

-- The screen's defaults: the first option of every choice and these six switches
CREATE FUNCTION aldeem_pos_private.seller_defaults() RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path TO ''
AS $$ SELECT jsonb_build_object(
  'flags', '["حذف الأصناف","فتح الدرج","إدخال مرتجعات","مبيعات نقدية","مرتجعات نقدية","المدفوع نقدًا"]'::jsonb,
  'choices', (SELECT jsonb_object_agg(key, value->0) FROM jsonb_each(aldeem_pos_private.seller_choice_options())),
  'limits', '{"percent":"","days":"","digits":""}'::jsonb) $$;

CREATE FUNCTION aldeem_pos_private.seller_definition(c uuid, employee uuid) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO ''
AS $$
  SELECT coalesce(
    (SELECT jsonb_build_object('flags', to_jsonb(s.flags), 'choices', aldeem_pos_private.seller_defaults()->'choices' || s.choices,
       'limits', aldeem_pos_private.seller_defaults()->'limits' || s.limits, 'revision', s.revision, 'saved', true)
     FROM aldeem_pos_private.seller_permissions s WHERE s.cafe_id = c AND s.employee_id = employee),
    aldeem_pos_private.seller_defaults() || '{"revision":0,"saved":false}'::jsonb);
$$;

-- The signed-in user's seller options; NULL means unrestricted (the owner, or someone who is not an Aldeem employee)
CREATE FUNCTION aldeem_pos_private.my_seller(c uuid) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO ''
AS $$
DECLARE e uuid;
BEGIN
  IF auth.uid() IS NULL OR EXISTS (SELECT 1 FROM public.cafes WHERE id = c AND owner_user_id = auth.uid()) THEN RETURN NULL; END IF;
  SELECT id INTO e FROM public.erp_hr_employees WHERE cafe_id = c AND user_id = auth.uid() AND active ORDER BY number LIMIT 1;
  IF e IS NULL THEN RETURN NULL; END IF;
  RETURN aldeem_pos_private.seller_definition(c, e);
END $$;

CREATE FUNCTION aldeem_pos_private.seller_has(perms jsonb, flag text) RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path TO ''
AS $$ SELECT perms IS NULL OR coalesce(perms->'flags' ? flag, false) $$;

-- POS sale checks, after the promotions and branch discounts are known
CREATE FUNCTION aldeem_pos_private.seller_sale_gate(c uuid, p_payload jsonb, offer_discount numeric) RETURNS void LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO ''
AS $$
DECLARE perms jsonb := aldeem_pos_private.my_seller(c); gross numeric; cap text;
BEGIN
  IF perms IS NULL THEN RETURN; END IF;
  IF p_payload->>'method' = 'cash' AND NOT aldeem_pos_private.seller_has(perms, 'مبيعات نقدية') THEN RAISE EXCEPTION 'البيع النقدي غير مسموح لك في تعريف البائع' USING ERRCODE = '42501'; END IF;
  IF p_payload->>'method' = 'card' AND NOT aldeem_pos_private.seller_has(perms, 'إدخال الشبكات') THEN RAISE EXCEPTION 'الدفع بالشبكة غير مسموح لك في تعريف البائع' USING ERRCODE = '42501'; END IF;
  IF p_payload->>'method' = 'card' AND aldeem_pos_private.seller_has(perms, 'رقم المصادقة إجباري') AND perms->'flags' ? 'رقم المصادقة إجباري' AND nullif(btrim(coalesce(p_payload->>'cardAuthorization', '')), '') IS NULL THEN
    RAISE EXCEPTION 'أدخل رقم المصادقة الظاهر على إيصال الشبكة' USING ERRCODE = '22023';
  END IF;
  IF perms->'choices'->>'إدخال بيانات العميل' = 'إجباري' AND nullif(p_payload->>'partyId', '') IS NULL THEN RAISE EXCEPTION 'اختر العميل قبل إتمام الفاتورة' USING ERRCODE = '22023'; END IF;
  IF perms->'flags' ? 'بائع الصالة إجباري' AND nullif(p_payload->>'sellerId', '') IS NULL THEN RAISE EXCEPTION 'اختر بائع الصالة قبل إتمام الفاتورة' USING ERRCODE = '22023'; END IF;
  IF nullif(btrim(coalesce(p_payload->>'voucherCode', '')), '') IS NOT NULL AND NOT (perms->'flags' ? 'استخدام العروض' OR perms->'flags' ? 'استخدام كروت الحسم') THEN
    RAISE EXCEPTION 'استخدام القسائم والعروض غير مسموح لك في تعريف البائع' USING ERRCODE = '42501';
  END IF;
  cap := btrim(coalesce(perms->'limits'->>'percent', ''));
  IF cap ~ '^[0-9]{1,3}(\.[0-9]{1,2})?$' AND offer_discount > 0 THEN
    SELECT coalesce(sum((x->>'quantity')::numeric * (x->>'expectedUnitPrice')::numeric), 0) INTO gross FROM jsonb_array_elements(p_payload->'lines') x;
    IF gross > 0 AND offer_discount > round(gross * cap::numeric / 100, 2) + 0.005 THEN
      RAISE EXCEPTION 'الخصم يتجاوز الحد المسموح لك وهو % بالمئة', cap USING ERRCODE = '42501';
    END IF;
  END IF;
END $$;

DO $execute$
DECLARE d text := pg_get_functiondef('public.aldeem_pos_execute(uuid,text,jsonb,uuid)'::regprocedure);
  a text := $x$discount:=discount+coalesce((pricing->>'discount')::numeric,0);$x$;
BEGIN
  IF (length(d) - length(replace(d, a, ''))) / length(a) <> 1 THEN RAISE EXCEPTION 'pos execute anchor changed'; END IF;
  EXECUTE replace(d, a, a || $x$
   PERFORM aldeem_pos_private.seller_sale_gate(c,p_payload,coalesce((promo->>'discount')::numeric,0)+coalesce((pricing->>'discount')::numeric,0));$x$);
END $execute$;

DO $read$
DECLARE d text := pg_get_functiondef('public.aldeem_pos_read(uuid,uuid,text)'::regprocedure);
  a text := $x$'operations',aldeem_pos_private.options(c,p),$x$;
BEGIN
  IF (length(d) - length(replace(d, a, ''))) / length(a) <> 1 THEN RAISE EXCEPTION 'pos read anchor changed'; END IF;
  EXECUTE replace(d, a, a || $x$'seller',aldeem_pos_private.my_seller(c),$x$);
END $read$;

-- Aldeem refunds follow the refunding employee's seller options
CREATE FUNCTION aldeem_pos_private.seller_refund_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $$
DECLARE perms jsonb; sale public.bf_documents; kind text; days text;
BEGIN
  IF NEW.kind <> 'refund' OR NEW.cafe_id IS DISTINCT FROM aldeem_people_private.cafe() THEN RETURN NEW; END IF;
  perms := aldeem_pos_private.my_seller(NEW.cafe_id);
  IF perms IS NULL THEN RETURN NEW; END IF;
  IF NOT perms->'flags' ? 'إدخال مرتجعات' THEN RAISE EXCEPTION 'تسجيل المرتجعات غير مسموح لك في تعريف البائع' USING ERRCODE = '42501'; END IF;
  IF perms->'flags' ? 'قبول المرتجع لفاتورة بيع فقط' AND NEW.reference_id IS NULL THEN RAISE EXCEPTION 'اربط المرتجع بفاتورة البيع الأصلية' USING ERRCODE = '22023'; END IF;
  IF coalesce(NEW.paid, 0) > 0 AND NEW.account_id IS NOT NULL THEN
    SELECT a.kind INTO kind FROM public.bf_accounts a WHERE a.cafe_id = NEW.cafe_id AND a.id = NEW.account_id;
    IF kind = 'cash' AND NOT perms->'flags' ? 'مرتجعات نقدية' THEN RAISE EXCEPTION 'رد المرتجع نقدًا غير مسموح لك في تعريف البائع' USING ERRCODE = '42501'; END IF;
    IF kind IN ('bank', 'pos') AND NOT perms->'flags' ? 'مرتجعات شبكة' THEN RAISE EXCEPTION 'رد المرتجع عبر الشبكة غير مسموح لك في تعريف البائع' USING ERRCODE = '42501'; END IF;
  END IF;
  IF NEW.reference_id IS NOT NULL THEN
    SELECT * INTO sale FROM public.bf_documents WHERE cafe_id = NEW.cafe_id AND id = NEW.reference_id;
    IF sale.id IS NOT NULL THEN
      days := btrim(coalesce(perms->'limits'->>'days', ''));
      IF perms->'flags' ? 'تحديد الإرجاع بعدد أيام' AND days ~ '^[0-9]{1,4}$'
        AND (sale.created_at AT TIME ZONE 'Asia/Riyadh')::date + days::int < (now() AT TIME ZONE 'Asia/Riyadh')::date THEN
        RAISE EXCEPTION 'انتهت مهلة الإرجاع المسموحة لك وهي % يوم من تاريخ البيع', days USING ERRCODE = '42501';
      END IF;
      IF NOT perms->'flags' ? 'مرتجع من سنوات سابقة'
        AND extract(year FROM sale.created_at AT TIME ZONE 'Asia/Riyadh') < extract(year FROM now() AT TIME ZONE 'Asia/Riyadh') THEN
        RAISE EXCEPTION 'إرجاع فاتورة من سنة سابقة غير مسموح لك في تعريف البائع' USING ERRCODE = '42501';
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER aldeem_seller_refund_guard BEFORE INSERT ON public.bf_documents FOR EACH ROW WHEN (NEW.kind = 'refund')
  EXECUTE FUNCTION aldeem_pos_private.seller_refund_guard();

-- Who may read and change a seller's options: the owner, or a POS supervisor; never one's own
CREATE FUNCTION aldeem_pos_private.seller_editor(c uuid, employee uuid, p_write boolean) RETURNS void LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO ''
AS $$
BEGIN
  IF c IS NULL OR auth.uid() IS NULL THEN RAISE EXCEPTION 'طلب غير صالح'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.erp_hr_employees WHERE cafe_id = c AND id = employee) THEN RAISE EXCEPTION 'الموظف غير موجود'; END IF;
  IF EXISTS (SELECT 1 FROM public.cafes WHERE id = c AND owner_user_id = auth.uid()) THEN RETURN; END IF;
  IF EXISTS (SELECT 1 FROM public.erp_hr_employees WHERE cafe_id = c AND id = employee AND user_id = auth.uid()) THEN RAISE EXCEPTION 'لا يعدل البائع تعريفه بنفسه' USING ERRCODE = '42501'; END IF;
  IF NOT aldeem_people_private.section_allowed(c, ARRAY['branch-pos-management'], CASE WHEN p_write THEN ARRAY['approve'] ELSE ARRAY['view','approve'] END)
    AND NOT (NOT p_write AND aldeem_people_private.section_allowed(c, ARRAY['pos-main-settings'], ARRAY['view'])) THEN
    RAISE EXCEPTION 'تعريف البائعين ليس ضمن صلاحياتك' USING ERRCODE = '42501';
  END IF;
END $$;

CREATE FUNCTION public.aldeem_seller_permissions_read(p_employee uuid) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO ''
AS $$
DECLARE c uuid := aldeem_people_private.cafe();
BEGIN
  PERFORM aldeem_pos_private.seller_editor(c, p_employee, false);
  RETURN aldeem_pos_private.seller_definition(c, p_employee);
END $$;

CREATE FUNCTION public.aldeem_seller_permissions_save(p_employee uuid, p_flags text[], p_choices jsonb, p_limits jsonb, p_revision int) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $$
DECLARE c uuid := aldeem_people_private.cafe(); current int; options jsonb := aldeem_pos_private.seller_choice_options(); k text; v text;
BEGIN
  PERFORM aldeem_pos_private.seller_editor(c, p_employee, true);
  IF p_flags IS NULL OR cardinality(p_flags) > 60 OR NOT (p_flags <@ aldeem_pos_private.seller_flag_names()) THEN RAISE EXCEPTION 'راجع خيارات البائع'; END IF;
  IF jsonb_typeof(p_choices) IS DISTINCT FROM 'object' OR jsonb_typeof(p_limits) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'راجع خيارات البائع'; END IF;
  FOR k, v IN SELECT key, value FROM jsonb_each_text(p_choices) LOOP
    IF NOT options ? k OR NOT (options->k) ? v THEN RAISE EXCEPTION 'راجع صلاحيات التعديل للبائع'; END IF;
  END LOOP;
  FOR k, v IN SELECT key, value FROM jsonb_each_text(p_limits) LOOP
    IF k NOT IN ('percent', 'days', 'digits') THEN RAISE EXCEPTION 'راجع حدود البائع'; END IF;
    v := btrim(coalesce(v, ''));
    IF v <> '' AND (k = 'percent' AND (v !~ '^[0-9]{1,3}(\.[0-9]{1,2})?$' OR v::numeric > 100)
      OR k = 'days' AND v !~ '^[0-9]{1,4}$' OR k = 'digits' AND (v !~ '^[0-9]$' OR v::int > 6)) THEN
      RAISE EXCEPTION 'راجع حدود البائع: الخصم من صفر إلى مئة وأيام الإرجاع رقم صحيح وخانات الكمية حتى ست';
    END IF;
  END LOOP;
  SELECT revision INTO current FROM aldeem_pos_private.seller_permissions WHERE cafe_id = c AND employee_id = p_employee FOR UPDATE;
  IF coalesce(current, 0) IS DISTINCT FROM p_revision THEN RAISE EXCEPTION 'تغير تعريف البائع من جلسة أخرى أعد فتحه' USING ERRCODE = '40001'; END IF;
  INSERT INTO aldeem_pos_private.seller_permissions (cafe_id, employee_id, flags, choices, limits, revision, updated_by)
  VALUES (c, p_employee, (SELECT coalesce(array_agg(DISTINCT f), '{}') FROM unnest(p_flags) f), p_choices, p_limits, 1, auth.uid())
  ON CONFLICT (cafe_id, employee_id) DO UPDATE SET flags = excluded.flags, choices = excluded.choices, limits = excluded.limits,
    revision = aldeem_pos_private.seller_permissions.revision + 1, updated_by = excluded.updated_by, updated_at = now();
  PERFORM public.write_audit_log(c, 'aldeem_seller_permissions', 'erp_hr_employees', p_employee, jsonb_build_object('flags', cardinality(p_flags)));
  RETURN aldeem_pos_private.seller_definition(c, p_employee);
END $$;

REVOKE ALL ON FUNCTION aldeem_pos_private.seller_flag_names(), aldeem_pos_private.seller_choice_options(), aldeem_pos_private.seller_defaults(),
  aldeem_pos_private.seller_definition(uuid, uuid), aldeem_pos_private.my_seller(uuid), aldeem_pos_private.seller_has(jsonb, text),
  aldeem_pos_private.seller_sale_gate(uuid, jsonb, numeric), aldeem_pos_private.seller_refund_guard(), aldeem_pos_private.seller_editor(uuid, uuid, boolean)
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.aldeem_seller_permissions_read(uuid), public.aldeem_seller_permissions_save(uuid, text[], jsonb, jsonb, int) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.aldeem_seller_permissions_read(uuid), public.aldeem_seller_permissions_save(uuid, text[], jsonb, jsonb, int) TO authenticated;
COMMIT;
