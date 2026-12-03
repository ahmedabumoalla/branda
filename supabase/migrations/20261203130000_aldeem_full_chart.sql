-- Khayal Aldeem: the full chart of accounts becomes real accounts. Nothing existing is deleted; existing rows keep their
-- names except two placeholders created earlier today on codes the Aldeem chart already owns (010203003 بضاعة آخر المدة,
-- 05020012 مصروف الكهرباء), corrected only while no entry uses them. Goods in transit and transfer shortages move to their
-- own new codes (010203004, 05020031). Rows whose names are personal (partners, suppliers, employees, banks, branch boxes)
-- are loaded as data outside this public file. The platform accounts the sales engine posts to (1000…5300) keep their codes
-- and names and are placed under their Aldeem groups so the tree reads as one. aldeem_chart_read serves the live tree and the
-- ledger of one account, under the accounting read permission. Branch cash boxes and bank accounts are treasuries capped
-- by the plan (3 cash, 5 bank, 3 POS): their headings are added, the accounts themselves come from the treasury screen.
BEGIN;
DO $chart$
DECLARE c uuid; placement record;
BEGIN
  SELECT id INTO c FROM public.cafes WHERE slug = 'khayal-aldeem' AND deleted_at IS NULL;
  IF c IS NULL THEN RETURN; END IF;

  UPDATE public.bf_accounts a SET name = 'بضاعة آخر المدة', revision = revision + 1
  WHERE a.cafe_id = c AND a.code = '010203003' AND a.name = 'بضاعة في الطريق بين المستودعات' AND NOT EXISTS (SELECT FROM public.bf_journal j WHERE j.account_id = a.id);
  UPDATE public.bf_accounts a SET name = 'مصروف الكهرباء', revision = revision + 1
  WHERE a.cafe_id = c AND a.code = '05020012' AND a.name = 'عجز وفروقات التحويلات المخزنية' AND NOT EXISTS (SELECT FROM public.bf_journal j WHERE j.account_id = a.id);

  INSERT INTO public.bf_accounts (cafe_id, code, name, kind, is_group, parent_id)
SELECT c, v.code, v.name, v.kind, v.is_group, (SELECT p.id FROM public.bf_accounts p WHERE p.cafe_id = c AND p.code = v.parent)
FROM (VALUES
('01', 'الأصول', 'fixed_asset', true, NULL),
('02', 'الإلتزامات و حقوق الملكية', 'equity', true, NULL),
('03', 'الإيرادات', 'revenue', true, NULL),
('04', 'التكاليف', 'expense', true, NULL),
('05', 'المصروفات', 'expense', true, NULL)
) v(code, name, kind, is_group, parent)
ORDER BY length(v.code), v.code
ON CONFLICT (cafe_id, code) DO NOTHING;
  INSERT INTO public.bf_accounts (cafe_id, code, name, kind, is_group, parent_id)
SELECT c, v.code, v.name, v.kind, v.is_group, (SELECT p.id FROM public.bf_accounts p WHERE p.cafe_id = c AND p.code = v.parent)
FROM (VALUES
('0101', 'الأصول الثابتة', 'fixed_asset', true, '01'),
('0102', 'الأصول المتداولة', 'receivable', true, '01'),
('0103', 'الأصول غير الملموسة', 'fixed_asset', true, '01'),
('0201', 'حقوق الملكية', 'equity', true, '02'),
('0202', 'الخصوم المتداولة', 'payable', true, '02'),
('0203', 'الإلتزامات طويلة الأجل', 'payable', true, '02'),
('0301', 'إيرادات الفرع', 'revenue', true, '03'),
('0302', 'إيرادات أخرى', 'revenue', true, '03'),
('0401', 'تكاليف عامة', 'expense', true, '04'),
('0501', 'المصروفات العمومية والإدارية', 'expense', true, '05'),
('0502', 'المصاريف التشغيلية', 'expense', true, '05')
) v(code, name, kind, is_group, parent)
ORDER BY length(v.code), v.code
ON CONFLICT (cafe_id, code) DO NOTHING;
  INSERT INTO public.bf_accounts (cafe_id, code, name, kind, is_group, parent_id)
SELECT c, v.code, v.name, v.kind, v.is_group, (SELECT p.id FROM public.bf_accounts p WHERE p.cafe_id = c AND p.code = v.parent)
FROM (VALUES
('010101', 'الأثاث والمفروشات', 'fixed_asset', true, '0101'),
('010102', 'نظم محاسبية وأجهزة كمبيوتر وطابعات', 'fixed_asset', true, '0101'),
('010103', 'الأجهزة الكهربائية', 'fixed_asset', true, '0101'),
('010104', 'السيارات', 'fixed_asset', true, '0101'),
('010105', 'وسائل نقل', 'fixed_asset', true, '0101'),
('010106', 'آلات ومعدات', 'fixed_asset', true, '0101'),
('010107', 'المباني', 'fixed_asset', true, '0101'),
('010108', 'الأراضي', 'fixed_asset', false, '0101'),
('010109', 'تحسينات على أصول مستأجرة', 'fixed_asset', false, '0101'),
('010201', 'الصناديق', 'receivable', true, '0102'),
('010202', 'البنوك', 'receivable', true, '0102'),
('010203', 'المخزون', 'inventory', true, '0102'),
('010204', 'العملاء', 'receivable', true, '0102'),
('010205', 'ذمم العاملين', 'employee', true, '0102'),
('010206', 'ذمم مدينة أخرى', 'receivable', true, '0102'),
('010207', 'عهد الموظفين', 'employee', true, '0102'),
('010208', 'المصروفات المدفوعة مقدما', 'receivable', true, '0102'),
('010209', 'أطراف ذات علاقة', 'receivable', true, '0102'),
('020101', 'رأس المال', 'equity', false, '0201'),
('020102', 'جاري الشركاء', 'equity', true, '0201'),
('020103', 'الأرباح أو الخسائر', 'equity', false, '0201'),
('020104', 'حساب توزيع الأرباح و الخسائر', 'equity', false, '0201'),
('020201', 'الموردين', 'payable', true, '0202'),
('020202', 'الإقفالات', 'equity', false, '0202'),
('020203', 'جاري الفروع', 'payable', true, '0202'),
('020204', 'أرصدة دائنة أخرى', 'payable', true, '0202'),
('020205', 'المصروفات المستحقة', 'payable', true, '0202'),
('020301', 'قروض بنكية', 'payable', false, '0203'),
('020302', 'المخصصات', 'payable', true, '0203'),
('020303', 'مجمع الاهلاك', 'accumulated_depreciation', true, '0203'),
('030101', 'مبيعات الفرع', 'revenue', true, '0301'),
('030201', 'إيرادات التوصيل', 'revenue', false, '0302'),
('030202', 'إيرادات فرع الرحيلي', 'revenue', false, '0302'),
('030203', 'إيرادات مبيعات تويو - أرام', 'revenue', false, '0302'),
('030204', 'إيرادات دعم التوظيف', 'revenue', false, '0302'),
('030205', 'إيرادات أخرى', 'revenue', false, '0302'),
('040101', 'مشتريات الفرع', 'expense', true, '0401'),
('040102', 'وسيط التحويلات المخزنية', 'expense', true, '0401'),
('050105', 'مستحقات نهاية خدمة', 'expense', false, '0501'),
('050106', 'مصروف فوائد قروض بنكية', 'expense', false, '0501'),
('010210', 'تسويات نقاط البيع والشبكات', 'receivable', true, '0102'),
('040103', 'تكلفة المبيعات', 'expense', true, '0401')
) v(code, name, kind, is_group, parent)
ORDER BY length(v.code), v.code
ON CONFLICT (cafe_id, code) DO NOTHING;
  INSERT INTO public.bf_accounts (cafe_id, code, name, kind, is_group, parent_id)
SELECT c, v.code, v.name, v.kind, v.is_group, (SELECT p.id FROM public.bf_accounts p WHERE p.cafe_id = c AND p.code = v.parent)
FROM (VALUES
('0103001', 'العلامة التجارية - فرنشايز', 'fixed_asset', false, '0103')
) v(code, name, kind, is_group, parent)
ORDER BY length(v.code), v.code
ON CONFLICT (cafe_id, code) DO NOTHING;
  INSERT INTO public.bf_accounts (cafe_id, code, name, kind, is_group, parent_id)
SELECT c, v.code, v.name, v.kind, v.is_group, (SELECT p.id FROM public.bf_accounts p WHERE p.cafe_id = c AND p.code = v.parent)
FROM (VALUES
('01020601', 'ضريبة القيمة المضافة على المشتريات', 'vat_input', false, '010206'),
('01020801', 'إيجارات مدفوعة مقدما', 'receivable', false, '010208'),
('01020802', 'إيرادات مستحقة', 'receivable', false, '010208'),
('02020401', 'ضريبة القيمة المضافة من المبيعات', 'vat_output', false, '020204'),
('02020402', 'ضريبة القيمة المضافة المستحقة', 'vat_output', false, '020204'),
('05010001', 'مصروف الرواتب والأجور', 'expense', false, '0501'),
('05010002', 'بدل الإجازة', 'expense', false, '0501'),
('05010003', 'بدل المواصلات', 'expense', false, '0501'),
('05010004', 'تذاكر سفر', 'expense', false, '0501'),
('05010005', 'الأجر الإضافي', 'expense', false, '0501'),
('05010006', 'حوافز ومكافآت', 'expense', false, '0501'),
('05010007', 'حوافز أخرى', 'expense', false, '0501'),
('05010008', 'علاجات وتأمين طبي', 'expense', false, '0501'),
('05010009', 'رسوم حكومية - تجديد إقامات وكرت عمل', 'expense', false, '0501'),
('05010010', 'رسوم حكومية - نقل خدمات', 'expense', false, '0501'),
('05010011', 'رسوم حكومية - مخالفات', 'expense', false, '0501'),
('05010012', 'رسوم حكومية - تراخيص', 'expense', false, '0501'),
('05010013', 'رسوم حكومية أخرى', 'expense', false, '0501'),
('05010014', 'تأمينات اجتماعية', 'expense', false, '0501'),
('05010015', 'ضيافة وإكراميات', 'expense', false, '0501'),
('05010016', 'مصروف مستحقات نهاية خدمة', 'expense', false, '0501'),
('05010017', 'مصروف فوائد قروض بنكية', 'expense', false, '0501'),
('05020001', 'صيانة عامة', 'expense', false, '0502'),
('05020002', 'وقود ومحروقات', 'expense', false, '0502'),
('05020003', 'صيانة سيارات', 'expense', false, '0502'),
('05020004', 'صيانة وسائل نقل', 'expense', false, '0502'),
('05020005', 'صيانة آلات ومعدات', 'expense', false, '0502'),
('05020006', 'شحن وتفريغ وتخليص جمركي', 'expense', false, '0502'),
('05020007', 'نقل وترحيل', 'expense', false, '0502'),
('05020008', 'أدوات مكتبية', 'expense', false, '0502'),
('05020009', 'تجهيزات الموقع', 'expense', false, '0502'),
('05020010', 'عمولات بيعية', 'expense', false, '0502'),
('05020011', 'مصروفات متنوعة', 'expense', false, '0502'),
('05020012', 'مصروف الكهرباء', 'expense', false, '0502'),
('05020013', 'هاتف وإنترنت', 'expense', false, '0502'),
('05020014', 'مصروفات مياه', 'expense', false, '0502'),
('05020015', 'بوفيه ونظافة', 'expense', false, '0502'),
('05020016', 'مصروفات نظافة', 'expense', false, '0502'),
('05020017', 'مصروف سباكة', 'expense', false, '0502'),
('05020018', 'تأمين سيارات', 'expense', false, '0502'),
('05020019', 'مصروف الإيجارات', 'expense', false, '0502'),
('05020020', 'مصروف الزكاة', 'expense', false, '0502'),
('05020021', 'مصروفات بيعية وتسويقية', 'expense', false, '0502'),
('05020022', 'شهادات صحية', 'expense', false, '0502'),
('05020023', 'تنظيف زجاج ولوحات', 'expense', false, '0502'),
('05020024', 'نثرية سفر', 'expense', false, '0502'),
('05020025', 'تحميل وتنزيل', 'expense', false, '0502'),
('05020026', 'مطبوعات', 'expense', false, '0502'),
('05020027', 'عمولات بنكية', 'expense', false, '0502'),
('05020028', 'رسوم الشبكة', 'expense', false, '0502'),
('05020029', 'دعاية وإعلان', 'expense', false, '0502'),
('05020030', 'إيجار سيارات', 'expense', false, '0502'),
('05020031', 'عجز وفروقات التحويلات المخزنية', 'expense', false, '0502'),
('05020032', 'هالك وتالف المنتجات', 'expense', false, '0502'),
('05020033', 'فروقات الجرد', 'expense', false, '0502'),
('05020034', 'فروقات الصناديق', 'expense', false, '0502')
) v(code, name, kind, is_group, parent)
ORDER BY length(v.code), v.code
ON CONFLICT (cafe_id, code) DO NOTHING;
  INSERT INTO public.bf_accounts (cafe_id, code, name, kind, is_group, parent_id)
SELECT c, v.code, v.name, v.kind, v.is_group, (SELECT p.id FROM public.bf_accounts p WHERE p.cafe_id = c AND p.code = v.parent)
FROM (VALUES
('010104001', 'سيارة كورلا ٢٠١٥', 'fixed_asset', false, '010104'),
('010104002', 'سيارة كامري موديل ٢٠٠٠', 'fixed_asset', false, '010104'),
('010104003', 'سيارة النترا', 'fixed_asset', false, '010104'),
('010104004', 'سيارة ياريس ٢٠١٧', 'fixed_asset', false, '010104'),
('010104005', 'سيارة يارس موديل ٢٠١٣', 'fixed_asset', false, '010104'),
('010105001', 'ديانا', 'fixed_asset', false, '010105'),
('010105002', 'ديانا', 'fixed_asset', false, '010105'),
('010105003', 'ديانا', 'fixed_asset', false, '010105'),
('010105004', 'ديانا', 'fixed_asset', false, '010105'),
('010107001', 'مباني مملوكة للشركة', 'fixed_asset', false, '010107'),
('010107002', 'تحسينات على أصول مستأجرة', 'fixed_asset', false, '010107'),
('010203001', 'مخزون أول المدة', 'inventory', false, '010203'),
('010203002', 'قيمة المخزون', 'inventory', false, '010203'),
('010203003', 'بضاعة آخر المدة', 'inventory', false, '010203'),
('010209001', 'فروع الفرنشايز', 'receivable', false, '010209'),
('020205001', 'الرواتب و الاجور المستحقة', 'payable', false, '020205'),
('020205002', 'بدل الإجازة المستحقة', 'payable', false, '020205'),
('020205003', 'بدل تذاكر سفر مستحقة', 'payable', false, '020205'),
('020205004', 'إيجارات مستحقة', 'payable', false, '020205'),
('020205005', 'تأمينات اجتماعية مستحقة', 'payable', false, '020205'),
('020205006', 'الفوائد المستحقة', 'payable', false, '020205'),
('020302001', 'مخصص الهبوط في القيمة السوقية للمخزون', 'payable', false, '020302'),
('020302002', 'مخصص الديون المشكوك فيها', 'payable', false, '020302'),
('020302003', 'مخصص مكافأة نهاية الخدمة', 'payable', false, '020302'),
('020302004', 'مخصص الزكاة', 'payable', false, '020302'),
('020303001', 'مجمع إهلاك الأثاثات و المفروشات', 'accumulated_depreciation', false, '020303'),
('020303002', 'مجمع إهلاك النظم و البرامج المحاسبية', 'accumulated_depreciation', false, '020303'),
('020303003', 'مجمع إهلاك الأجهزة الكهربائية', 'accumulated_depreciation', false, '020303'),
('020303004', 'مجمع إهلاك السيارات', 'accumulated_depreciation', false, '020303'),
('020303005', 'مجمع إهلاك وسائل النقل', 'accumulated_depreciation', false, '020303'),
('020303006', 'مجمع إهلاك الآلات و المعدات', 'accumulated_depreciation', false, '020303'),
('020303007', 'مجمع إهلاك المباني', 'accumulated_depreciation', false, '020303'),
('020303008', 'مجمع إهلاك التحسينات على أصول مستأجرة', 'accumulated_depreciation', false, '020303'),
('030101001', 'مبيعات نقدية', 'revenue', false, '030101'),
('030101002', 'مردود مبيعات نقدية', 'revenue', false, '030101'),
('030101003', 'مبيعات آجلة', 'revenue', false, '030101'),
('030101004', 'مردود مبيعات آجلة', 'revenue', false, '030101'),
('030101005', 'الخصم المسموح به', 'revenue', false, '030101'),
('040101001', 'مشتريات نقدية', 'expense', false, '040101'),
('040101002', 'مردود مشتريات نقدية', 'expense', false, '040101'),
('040101003', 'مشتريات آجلة', 'expense', false, '040101'),
('040101004', 'مردودات مشتريات آجلة', 'expense', false, '040101'),
('040101005', 'خصم مكتسب', 'expense', false, '040101'),
('040102001', 'تكلفة التحويلات المخزنية', 'expense', false, '040102'),
('010203004', 'بضاعة في الطريق بين المستودعات', 'inventory', false, '010203'),
('010203005', 'مخزون المواد الخام', 'inventory', false, '010203'),
('010203006', 'مخزون مواد التغليف', 'inventory', false, '010203'),
('010203007', 'مخزون المنتجات تامة الصنع', 'inventory', false, '010203'),
('040103001', 'تكلفة البضاعة المباعة', 'expense', false, '040103'),
('040103002', 'تكلفة المواد الخام المستهلكة', 'expense', false, '040103'),
('040103003', 'تكلفة مواد التغليف المستهلكة', 'expense', false, '040103')
) v(code, name, kind, is_group, parent)
ORDER BY length(v.code), v.code
ON CONFLICT (cafe_id, code) DO NOTHING;
  INSERT INTO public.bf_accounts (cafe_id, code, name, kind, is_group, parent_id)
SELECT c, v.code, v.name, v.kind, v.is_group, (SELECT p.id FROM public.bf_accounts p WHERE p.cafe_id = c AND p.code = v.parent)
FROM (VALUES
('0101010001', 'أثاث ومفروشات', 'fixed_asset', false, '010101'),
('0101010002', 'ديكورات ونجارة', 'fixed_asset', false, '010101'),
('0101010003', 'ستاندات عرض', 'fixed_asset', false, '010101'),
('0101010004', 'أثاثات أخرى', 'fixed_asset', false, '010101'),
('0101020001', 'جهاز كمبيوتر بملحقاته', 'fixed_asset', false, '010102'),
('0101020002', 'أجهزة لابتوب', 'fixed_asset', false, '010102'),
('0101020003', 'أجهزة كاشيرات', 'fixed_asset', false, '010102'),
('0101020004', 'طابعات وأجهزة كاشيرات', 'fixed_asset', false, '010102'),
('0101020005', 'نظام محاسبي ونقطة بيع', 'fixed_asset', false, '010102'),
('0101020008', 'نظام موارد بشرية', 'fixed_asset', false, '010102'),
('0101020009', 'جهاز بصمة', 'fixed_asset', false, '010102'),
('0101020010', 'أجهزة أخرى', 'fixed_asset', false, '010102'),
('0101030001', 'مكيفات', 'fixed_asset', false, '010103'),
('0101030002', 'ثلاجة عصائر', 'fixed_asset', false, '010103'),
('0101030003', 'ثلاجة كيك', 'fixed_asset', false, '010103'),
('0101030004', 'كاميرات مراقبة وشاشات', 'fixed_asset', false, '010103'),
('0101030005', 'أجهزة أخرى', 'fixed_asset', false, '010103'),
('0101060001', 'رافعة يدوية هايدروليكية - مستودع الرياض', 'fixed_asset', false, '010106'),
('0101060002', 'فرن كهرباء', 'fixed_asset', false, '010106'),
('0101060003', 'مكائن تغليف', 'fixed_asset', false, '010106'),
('0101060004', 'طبلية بلاستيك أسود + أزرق', 'fixed_asset', false, '010106'),
('0101060005', 'ميزان إلكتروني', 'fixed_asset', false, '010106'),
('0101060006', 'قوالب ومعدات تجهيز شوكلت', 'fixed_asset', false, '010106')
) v(code, name, kind, is_group, parent)
ORDER BY length(v.code), v.code
ON CONFLICT (cafe_id, code) DO NOTHING;
  INSERT INTO public.bf_accounts (cafe_id, code, name, kind, is_group, parent_id)
SELECT c, v.code, v.name, v.kind, v.is_group, (SELECT p.id FROM public.bf_accounts p WHERE p.cafe_id = c AND p.code = v.parent)
FROM (VALUES
('01010600007', 'مكينة تعقيم', 'fixed_asset', false, '010106')
) v(code, name, kind, is_group, parent)
ORDER BY length(v.code), v.code
ON CONFLICT (cafe_id, code) DO NOTHING;

  FOR placement IN SELECT * FROM (VALUES ('1000','010201'),('1001-CASHIER','010201'),('1010','010202'),('1020','010210'),('1030','010207'),('1100','010204'),
      ('1200','010203'),('1300','010206'),('2000','020201'),('2100','020204'),('3000','0201'),('4000','030101'),('5000','040103'),('5100','0502'),('5200','0502'),('5300','0502')) v(code, parent) LOOP
    UPDATE public.bf_accounts a SET parent_id = (SELECT p.id FROM public.bf_accounts p WHERE p.cafe_id = c AND p.code = placement.parent AND p.is_group), revision = revision + 1
    WHERE a.cafe_id = c AND a.code = placement.code AND a.parent_id IS NULL
      AND EXISTS (SELECT FROM public.bf_accounts p WHERE p.cafe_id = c AND p.code = placement.parent AND p.is_group);
  END LOOP;
END $chart$;

-- Transfers post goods in transit and shortages to their own accounts
DO $codes$
DECLARE d text := pg_get_functiondef('public.aldeem_transfer_write(uuid,uuid,text,jsonb)'::regprocedure);
BEGIN
  IF (length(d) - length(replace(d, '''010203003''', ''))) / 11 <> 2 OR (length(d) - length(replace(d, '''05020012''', ''))) / 10 <> 1 THEN RAISE EXCEPTION 'aldeem_transfer_write codes changed, review'; END IF;
  EXECUTE replace(replace(d, '''010203003''', '''010203004'''), '''05020012''', '''05020031''');
END $codes$;

-- The live tree (lean) and one account's ledger (on open)
CREATE FUNCTION public.aldeem_chart_read(p_mode text, p_account uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO ''
AS $$
DECLARE c uuid := aldeem_people_private.cafe(); a public.bf_accounts;
BEGIN
  IF c IS NULL THEN RAISE EXCEPTION 'الحساب غير متاح' USING ERRCODE = '42501'; END IF;
  PERFORM erp_access_private.assert_allowed(c, 'accounting', 'read');
  IF p_mode = 'tree' THEN
    RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', x.id, 'code', x.code, 'name', x.name, 'kind', x.kind, 'group', x.is_group, 'parent', x.parent_id,
        'active', x.active, 'balance', coalesce(b.balance, 0), 'lines', coalesce(b.lines, 0)) ORDER BY x.code)
      FROM public.bf_accounts x
      LEFT JOIN (SELECT account_id, sum(debit - credit) balance, count(*) lines FROM public.bf_journal WHERE cafe_id = c GROUP BY account_id) b ON b.account_id = x.id
      WHERE x.cafe_id = c AND x.deleted_at IS NULL), '[]'::jsonb);
  ELSIF p_mode = 'ledger' THEN
    SELECT * INTO a FROM public.bf_accounts WHERE cafe_id = c AND id = p_account AND deleted_at IS NULL;
    IF NOT FOUND THEN RAISE EXCEPTION 'الحساب غير موجود'; END IF;
    RETURN jsonb_build_object(
      'account', jsonb_build_object('id', a.id, 'code', a.code, 'name', a.name, 'kind', a.kind),
      'total', (SELECT count(*) FROM public.bf_journal WHERE cafe_id = c AND account_id = a.id),
      'lines', coalesce((SELECT jsonb_agg(q.row ORDER BY q.at DESC, q.id DESC) FROM (
        SELECT l.row, l.at, l.id FROM (
          SELECT jsonb_build_object('id', j.id, 'at', coalesce(d.created_at, j.created_at), 'document', d.id, 'number', d.number, 'kind', d.kind,
              'note', coalesce(nullif(j.memo, ''), d.note, ''), 'debit', j.debit, 'credit', j.credit, 'party', p.name,
              'balance', sum(j.debit - j.credit) OVER (ORDER BY coalesce(d.created_at, j.created_at), j.id)) row,
            coalesce(d.created_at, j.created_at) at, j.id
          FROM public.bf_journal j
          LEFT JOIN public.bf_documents d ON d.cafe_id = j.cafe_id AND d.id = j.document_id
          LEFT JOIN public.bf_parties p ON p.cafe_id = j.cafe_id AND p.id = j.party_id
          WHERE j.cafe_id = c AND j.account_id = a.id) l
        ORDER BY l.at DESC, l.id DESC LIMIT 300) q), '[]'::jsonb));
  END IF;
  RAISE EXCEPTION 'عرض غير صالح';
END $$;
REVOKE ALL ON FUNCTION public.aldeem_chart_read(text, uuid) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.aldeem_chart_read(text, uuid) TO authenticated;
COMMIT;
