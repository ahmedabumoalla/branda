-- Khayal Aldeem finance settings audit (2026-12-09): sales invoice settings, POS main settings, payments, taxes and numbering.
-- Every change below acts for Khayal Aldeem only, other brands keep their current behaviour, except F6 which fixes a numbering bug
-- for every brand. Parts: P1-P6 POS counters, F1-F3 sales invoice settings, P7-P8 POS options, N1-N3 numbering of returns,
-- payments and credit notes, F4 the fixed 15 VAT rate, F5 no payment gateway collection for Aldeem, F6 untouched numbering next,
-- F7 one gap-free tax invoice sequence for cashier sales and sales invoices, F8 an Aldeem purchase number for a purchase recorded in the finance workspace,
-- F9 Aldeem quotes saved at the 15 rate
BEGIN;

CREATE FUNCTION pg_temp.patch(p_fn regprocedure, p_anchor text, p_replacement text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE d text := pg_get_functiondef(p_fn); n int := (length(d) - length(replace(d, p_anchor, ''))) / length(p_anchor);
BEGIN
  IF n <> 1 THEN RAISE EXCEPTION 'anchor in % found % times: %', p_fn, n, left(p_anchor, 90); END IF;
  EXECUTE replace(d, p_anchor, p_replacement);
END $$;

-- POS main settings («إعدادات نقاط البيع الرئيسية»), Khayal Aldeem only (every function below refuses any other brand through
-- aldeem_pos_private.role_for / settings_gate):
-- P1 Counter definitions move from the browser of one device (IndexedDB) into the account, read back from any device, with a revision
--    per counter, a unique counter number, one bound point at most and a refusal to delete a counter bound to a point. Only the
--    options that take effect are stored: number, name, branch, counter type, delivery companies and the default payment method
-- P2 Binding a counter to a point takes the counter from the account register (number, name, branch, delivery switch), never from
--    the browser payload, and saving a bound counter refreshes its binding
-- P3 The counter type takes effect: a returns-only counter refuses sales and a sales-only counter refuses exchanges at the till
-- P4 Stopping every bank network of a point (or losing its account) falls back to the point's card account instead of locking out
--    card payments, the same as a point without networks
--    The till opens on the bound counter's default payment method when the seller may use it
-- P5 Two vouchers cannot share one code (the till would apply either one)
-- P6 An employee granted «إعدادات نقاط البيع الرئيسية» reads a point's transactions and counter activity from the settings page even
--    when he is not assigned to that point

CREATE TABLE IF NOT EXISTS aldeem_pos_private.counter_definitions (
  cafe_id uuid NOT NULL REFERENCES public.cafes(id) ON DELETE CASCADE,
  id uuid NOT NULL,
  number text NOT NULL CHECK (number ~ '^[0-9]{1,16}$'),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  branch_id uuid NOT NULL,
  body jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(body) = 'object'),
  revision integer NOT NULL DEFAULT 1,
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (cafe_id, id),
  UNIQUE (cafe_id, number),
  FOREIGN KEY (branch_id, cafe_id) REFERENCES public.branches(id, cafe_id)
);
ALTER TABLE aldeem_pos_private.counter_definitions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON aldeem_pos_private.counter_definitions FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION aldeem_pos_private.counter_type(c uuid, p_point uuid)
RETURNS text LANGUAGE sql STABLE SET search_path TO '' AS $$
  SELECT d.body->>'type' FROM aldeem_pos_private.counter_bindings b
  JOIN aldeem_pos_private.counter_definitions d ON d.cafe_id = b.cafe_id AND d.id = b.counter_id
  WHERE b.cafe_id = c AND b.point_id = p_point
$$;

CREATE OR REPLACE FUNCTION public.aldeem_pos_counters(p_cafe uuid, p_action text DEFAULT 'read', p_data jsonb DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE row_id uuid; num text; nm text; br uuid; typ text; delivery boolean; sale text; rev integer; old aldeem_pos_private.counter_definitions;
  bound aldeem_pos_private.counter_bindings; item jsonb; can_edit boolean;
BEGIN
  PERFORM aldeem_pos_private.settings_gate(p_cafe, CASE WHEN coalesce(p_action, 'read') = 'read' THEN 'view' ELSE 'update' END);
  IF p_action IS DISTINCT FROM 'read' THEN
    PERFORM pg_advisory_xact_lock(hashtextextended(p_cafe::text, 60412));
    IF p_action NOT IN ('save', 'delete', 'import') OR p_data IS NULL OR octet_length(p_data::text) > 200000 THEN RAISE EXCEPTION 'طلب غير صالح' USING ERRCODE = '22023'; END IF;
  END IF;

  IF p_action = 'import' THEN
    -- One-time move of the definitions saved earlier in this browser; rows that clash with the account are skipped
    IF jsonb_typeof(p_data) IS DISTINCT FROM 'array' OR jsonb_array_length(p_data) > 200 THEN RAISE EXCEPTION 'طلب غير صالح' USING ERRCODE = '22023'; END IF;
    FOR item IN SELECT value FROM jsonb_array_elements(p_data) LOOP
      BEGIN
        row_id := (item->>'id')::uuid; num := btrim(coalesce(item->>'number', '')); nm := btrim(coalesce(item->>'name', '')); br := (item->>'center')::uuid;
      EXCEPTION WHEN others THEN CONTINUE; END;
      CONTINUE WHEN row_id IS NULL OR num !~ '^[0-9]{1,16}$' OR length(nm) NOT BETWEEN 1 AND 120
        OR NOT EXISTS (SELECT 1 FROM public.branches WHERE cafe_id = p_cafe AND id = br) OR NOT erp_branch_private.branch_allowed(p_cafe, br);
      typ := CASE WHEN item->>'type' IN ('مبيعات', 'مرتجعات', 'مبيعات ومرتجعات') THEN item->>'type' ELSE 'مبيعات ومرتجعات' END;
      sale := CASE WHEN item->>'defaultSale' IN ('نقدي', 'شبكة') THEN item->>'defaultSale' ELSE '' END;
      INSERT INTO aldeem_pos_private.counter_definitions (cafe_id, id, number, name, branch_id, body, updated_by)
      VALUES (p_cafe, row_id, num, nm, br, jsonb_build_object('type', typ, 'deliveryCompanies', coalesce((item->>'deliveryCompanies')::boolean, false), 'defaultSale', sale), auth.uid())
      ON CONFLICT DO NOTHING;
    END LOOP;
  ELSIF p_action IN ('save', 'delete') THEN
    IF jsonb_typeof(p_data) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'طلب غير صالح' USING ERRCODE = '22023'; END IF;
    BEGIN row_id := (p_data->>'id')::uuid; rev := (p_data->>'revision')::integer;
    EXCEPTION WHEN others THEN RAISE EXCEPTION 'طلب غير صالح' USING ERRCODE = '22023'; END;
    IF row_id IS NULL OR rev IS NULL OR rev < 0 THEN RAISE EXCEPTION 'طلب غير صالح' USING ERRCODE = '22023'; END IF;
    SELECT * INTO old FROM aldeem_pos_private.counter_definitions WHERE cafe_id = p_cafe AND id = row_id FOR UPDATE;
    IF coalesce(old.revision, 0) IS DISTINCT FROM rev THEN RAISE EXCEPTION 'تغير تعريف الكاونتر من جلسة أخرى أعد تحميل السجل' USING ERRCODE = '40001'; END IF;
    SELECT * INTO bound FROM aldeem_pos_private.counter_bindings WHERE cafe_id = p_cafe AND counter_id = row_id;
    IF p_action = 'delete' THEN
      IF old.id IS NULL THEN RAISE EXCEPTION 'تعريف الكاونتر غير موجود' USING ERRCODE = '40001'; END IF;
      IF bound.point_id IS NOT NULL THEN RAISE EXCEPTION 'الكاونتر مرتبط بنقطة بيع أزل ربطه من صفحة ربط الكاونترات بالبائعين أولًا' USING ERRCODE = '23503'; END IF;
      DELETE FROM aldeem_pos_private.counter_definitions WHERE cafe_id = p_cafe AND id = row_id;
    ELSE
      num := btrim(coalesce(p_data->>'number', '')); nm := btrim(coalesce(p_data->>'name', ''));
      typ := p_data->>'type'; sale := coalesce(p_data->>'defaultSale', '');
      BEGIN br := (p_data->>'center')::uuid; EXCEPTION WHEN others THEN br := NULL; END;
      IF num !~ '^[0-9]{1,16}$' THEN RAISE EXCEPTION 'أدخل رقم كاونتر صالحًا' USING ERRCODE = '22023'; END IF;
      IF length(nm) NOT BETWEEN 1 AND 120 THEN RAISE EXCEPTION 'أدخل اسم الكاونتر' USING ERRCODE = '22023'; END IF;
      IF br IS NULL OR NOT EXISTS (SELECT 1 FROM public.branches WHERE cafe_id = p_cafe AND id = br) OR NOT erp_branch_private.branch_allowed(p_cafe, br) THEN RAISE EXCEPTION 'اختر مركز البيع' USING ERRCODE = '22023'; END IF;
      IF typ IS NULL OR typ NOT IN ('مبيعات', 'مرتجعات', 'مبيعات ومرتجعات') THEN RAISE EXCEPTION 'اختر نوع الكاونتر' USING ERRCODE = '22023'; END IF;
      IF sale NOT IN ('', 'نقدي', 'شبكة') THEN RAISE EXCEPTION 'اختر البيع الافتراضي' USING ERRCODE = '22023'; END IF;
      IF jsonb_typeof(p_data->'deliveryCompanies') IS DISTINCT FROM 'boolean' THEN RAISE EXCEPTION 'طلب غير صالح' USING ERRCODE = '22023'; END IF;
      delivery := (p_data->>'deliveryCompanies')::boolean;
      IF EXISTS (SELECT 1 FROM aldeem_pos_private.counter_definitions WHERE cafe_id = p_cafe AND number = num AND id <> row_id) THEN RAISE EXCEPTION 'رقم الكاونتر مستخدم في تعريف آخر' USING ERRCODE = '23505'; END IF;
      IF bound.point_id IS NOT NULL AND bound.branch_id IS DISTINCT FROM br THEN RAISE EXCEPTION 'الكاونتر مرتبط بنقطة بيع في فرع آخر أزل ربطه أولًا' USING ERRCODE = '22023'; END IF;
      IF old.id IS NULL THEN
        INSERT INTO aldeem_pos_private.counter_definitions (cafe_id, id, number, name, branch_id, body, revision, updated_by)
        VALUES (p_cafe, row_id, num, nm, br, jsonb_build_object('type', typ, 'deliveryCompanies', delivery, 'defaultSale', sale), 1, auth.uid());
      ELSE
        UPDATE aldeem_pos_private.counter_definitions SET number = num, name = nm, branch_id = br,
          body = jsonb_build_object('type', typ, 'deliveryCompanies', delivery, 'defaultSale', sale), revision = revision + 1, updated_by = auth.uid(), updated_at = now()
        WHERE cafe_id = p_cafe AND id = row_id;
      END IF;
      IF bound.point_id IS NOT NULL AND (bound.number, bound.name, bound.delivery_enabled) IS DISTINCT FROM (num, nm, delivery) THEN
        UPDATE aldeem_pos_private.counter_bindings SET number = num, name = nm, delivery_enabled = delivery WHERE cafe_id = p_cafe AND point_id = bound.point_id;
        UPDATE aldeem_pos_private.points SET revision = revision + 1 WHERE cafe_id = p_cafe AND id = bound.point_id;
      END IF;
    END IF;
  END IF;

  can_edit := EXISTS (SELECT 1 FROM public.cafes WHERE id = p_cafe AND owner_user_id = auth.uid()) OR aldeem_pack_private.ticked(p_cafe, 'pos-main-settings', 'update');
  RETURN jsonb_build_object('canEdit', can_edit, 'userId', auth.uid(),
    'counters', coalesce((SELECT jsonb_agg(jsonb_build_object('id', d.id, 'revision', d.revision, 'number', d.number, 'name', d.name, 'center', d.branch_id,
        'type', coalesce(d.body->>'type', 'مبيعات ومرتجعات'), 'deliveryCompanies', coalesce((d.body->>'deliveryCompanies')::boolean, false), 'defaultSale', coalesce(d.body->>'defaultSale', ''),
        'pointId', b.point_id, 'pointName', p.name) ORDER BY d.number::numeric, d.id)
      FROM aldeem_pos_private.counter_definitions d
      LEFT JOIN aldeem_pos_private.counter_bindings b ON b.cafe_id = d.cafe_id AND b.counter_id = d.id
      LEFT JOIN aldeem_pos_private.points p ON p.cafe_id = b.cafe_id AND p.id = b.point_id
      WHERE d.cafe_id = p_cafe AND erp_branch_private.branch_allowed(p_cafe, d.branch_id)), '[]'::jsonb),
    'branches', coalesce((SELECT jsonb_agg(jsonb_build_object('id', b.id, 'name', b.name) ORDER BY b.name, b.id) FROM public.branches b
      WHERE b.cafe_id = p_cafe AND erp_branch_private.branch_allowed(p_cafe, b.id)), '[]'::jsonb),
    'points', coalesce((SELECT jsonb_agg(jsonb_build_object('id', x.id, 'name', x.name, 'branchId', x.branch_id, 'branch', b.name, 'enabled', x.enabled) ORDER BY b.name, x.name, x.id)
      FROM aldeem_pos_private.points x JOIN public.branches b ON b.cafe_id = x.cafe_id AND b.id = x.branch_id
      WHERE x.cafe_id = p_cafe AND erp_branch_private.branch_allowed(p_cafe, x.branch_id)), '[]'::jsonb));
END $$;
REVOKE ALL ON FUNCTION public.aldeem_pos_counters(uuid, text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.aldeem_pos_counters(uuid, text, jsonb) TO authenticated;
REVOKE ALL ON FUNCTION aldeem_pos_private.counter_type(uuid, uuid) FROM PUBLIC, anon, authenticated;

-- P2 Binding takes the counter from the account register
SELECT pg_temp.patch($p$public.aldeem_pos_operations_save(uuid,uuid,integer,text,jsonb,uuid)$p$::regprocedure,
  $p$INSERT INTO aldeem_pos_private.counter_bindings VALUES(p_cafe,p.id,(binding->>'id')::uuid,btrim(binding->>'number'),btrim(binding->>'name'),p.branch_id,coalesce((binding->>'deliveryEnabled')::boolean,true));$p$,
  $p$IF NOT EXISTS(SELECT FROM aldeem_pos_private.counter_definitions d WHERE d.cafe_id=p_cafe AND d.id=(binding->>'id')::uuid AND d.branch_id=p.branch_id) THEN RAISE EXCEPTION 'اختر كاونترًا معرّفًا في سجل الكاونترات لفرع النقطة'; END IF;
   IF EXISTS(SELECT FROM aldeem_pos_private.counter_bindings b WHERE b.cafe_id=p_cafe AND b.counter_id=(binding->>'id')::uuid AND b.point_id<>p.id) THEN RAISE EXCEPTION 'الكاونتر مرتبط بنقطة بيع أخرى'; END IF;
   INSERT INTO aldeem_pos_private.counter_bindings SELECT p_cafe,p.id,d.id,d.number,d.name,p.branch_id,coalesce((d.body->>'deliveryCompanies')::boolean,false)
    FROM aldeem_pos_private.counter_definitions d WHERE d.cafe_id=p_cafe AND d.id=(binding->>'id')::uuid;$p$);

-- P3 Counter type at the till
SELECT pg_temp.patch($p$public.aldeem_pos_execute(uuid,text,jsonb,uuid)$p$::regprocedure,
  $p$ELSIF p_action='exchange' THEN result:=aldeem_pos_private.exchange(c,p,p_payload,p_request);$p$,
  $p$ELSIF p_action='exchange' THEN
   IF aldeem_pos_private.counter_type(c,p.id)='مبيعات' THEN RAISE EXCEPTION 'هذا الكاونتر معرّف للمبيعات فقط ولا يقبل الاستبدال' USING ERRCODE='22023';END IF;
   result:=aldeem_pos_private.exchange(c,p,p_payload,p_request);$p$);
SELECT pg_temp.patch($p$public.aldeem_pos_execute(uuid,text,jsonb,uuid)$p$::regprocedure,
  $p$IF sh.id IS NULL THEN RAISE EXCEPTION 'افتح وردية باسمك قبل إتمام البيع';END IF;$p$,
  $p$IF sh.id IS NULL THEN RAISE EXCEPTION 'افتح وردية باسمك قبل إتمام البيع';END IF;
   IF aldeem_pos_private.counter_type(c,p.id)='مرتجعات' THEN RAISE EXCEPTION 'هذا الكاونتر معرّف للمرتجعات فقط ولا يقبل البيع' USING ERRCODE='22023';END IF;$p$);

-- P4 Only an active network on an allowed account makes a network choice required; the till also reads the bound counter's default
--    payment method (P1)
SELECT pg_temp.patch($p$aldeem_pos_private.options(uuid,aldeem_pos_private.points)$p$::regprocedure,
  $p$'networkRequired',EXISTS(SELECT FROM aldeem_pos_private.terminals t WHERE t.cafe_id=c AND t.point_id=p.id),$p$,
  $p$'networkRequired',EXISTS(SELECT FROM aldeem_pos_private.terminals t WHERE t.cafe_id=c AND t.point_id=p.id AND t.active AND aldeem_pos_private.bank_allowed(c,p.branch_id,t.account_id)),
 'defaultSale',coalesce((SELECT d.body->>'defaultSale' FROM aldeem_pos_private.counter_bindings b JOIN aldeem_pos_private.counter_definitions d ON d.cafe_id=b.cafe_id AND d.id=b.counter_id WHERE b.cafe_id=c AND b.point_id=p.id),''),$p$);
SELECT pg_temp.patch($p$aldeem_pos_private.tender_account(uuid,aldeem_pos_private.points,jsonb)$p$::regprocedure,
  $p$IF tid IS NULL AND NOT EXISTS(SELECT FROM aldeem_pos_private.terminals t WHERE t.cafe_id=c AND t.point_id=p.id) THEN RETURN p.card_account_id; END IF;$p$,
  $p$IF tid IS NULL AND NOT EXISTS(SELECT FROM aldeem_pos_private.terminals t WHERE t.cafe_id=c AND t.point_id=p.id AND t.active AND aldeem_pos_private.bank_allowed(c,p.branch_id,t.account_id)) THEN RETURN p.card_account_id; END IF;$p$);

-- P5 One code per voucher
SELECT pg_temp.patch($p$public.aldeem_pos_promotions_save(uuid,jsonb)$p$::regprocedure,
  $p$v:=v||jsonb_build_object('code',upper(btrim(v->>'code')));$p$,
  $p$v:=v||jsonb_build_object('code',upper(btrim(v->>'code')));
   IF EXISTS(SELECT FROM aldeem_pos_private.promotion_definitions d WHERE d.cafe_id=p_cafe AND d.kind='voucher' AND d.id<>identity AND d.body->>'code'=v->>'code') THEN RAISE EXCEPTION 'رمز القسيمة مستخدم في قسيمة أخرى';END IF;$p$);

-- P6 Activity of a point for a settings viewer
SELECT pg_temp.patch($p$public.aldeem_pos_activity(uuid,uuid,boolean,integer)$p$::regprocedure,
  $p$p:=aldeem_pos_private.point(p_cafe,p_point);$p$,
  $p$BEGIN p:=aldeem_pos_private.point(p_cafe,p_point);
 EXCEPTION WHEN insufficient_privilege THEN p:=aldeem_pos_private.settings_point(p_cafe,p_point,'view'); END;$p$);


-- Sales invoice settings, payments, taxes and numbering («إعدادات فواتير المبيعات» and the finance settings pages), Khayal Aldeem only:
-- F1 Every Aldeem sale is a tax invoice (migration 20261203150000). The invoice settings the issue reads always carry the Saudi VAT rate,
--    every line kind and the policy's numbering, below-cost and price-hint rules, whatever screen or call writes them, so a change made
--    elsewhere can no longer make Aldeem invoices fail or drift from the sales invoice settings
-- F2 A payment method switched off in the sales invoice settings is refused when an Aldeem invoice is issued, and so is an invoice
--    without a number while automatic numbering is off (the form already hid them; the database now refuses them too)
-- F3 The sales policy read returns the number the next automatic invoice will really take, so the settings screen can say so

CREATE OR REPLACE FUNCTION aldeem_sales_private.next_number(c uuid) RETURNS bigint LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO ''
AS $$ SELECT brand_finance_private.invoice_number_next(c, 'invoice', coalesce(brand_finance_private.invoice_settings(c) #> '{advanced,numbering}', '{}'::jsonb)) $$;
REVOKE ALL ON FUNCTION aldeem_sales_private.next_number(uuid) FROM PUBLIC, anon, authenticated;

-- F1: the Aldeem-owned keys of the invoice settings always follow the Aldeem policy
CREATE OR REPLACE FUNCTION aldeem_sales_private.force_invoice_settings() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $$
DECLARE p jsonb; a jsonb;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.cafes WHERE id = NEW.cafe_id AND slug = 'khayal-aldeem') THEN RETURN NEW; END IF;
  p := aldeem_sales_private.policy(NEW.cafe_id);
  a := coalesce(NEW.settings -> 'advanced', '{}'::jsonb);
  a := a || jsonb_build_object('taxMode', 'specific', 'specificTaxRate', 15, 'taxRequired', true, 'activityKind', 'both', 'advancedPricing', true,
    'numbering', coalesce(a -> 'numbering', '{}'::jsonb) || jsonb_build_object('next', (p->>'firstNumber')::bigint, 'manual', NOT (p->>'autoNumber')::boolean OR (p->>'editNumber')::boolean));
  NEW.settings := coalesce(NEW.settings, '{}'::jsonb) || jsonb_build_object('advanced', a, 'allowBelowCost', (p->>'belowCost')::boolean,
    'priceHints', CASE WHEN (p->>'lastPrice')::boolean THEN 'last' ELSE 'hidden' END);
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION aldeem_sales_private.force_invoice_settings() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS aldeem_force_invoice_settings ON public.bf_invoice_settings;
CREATE TRIGGER aldeem_force_invoice_settings BEFORE INSERT OR UPDATE OF settings ON public.bf_invoice_settings
  FOR EACH ROW EXECUTE FUNCTION aldeem_sales_private.force_invoice_settings();

-- F2: payment methods and manual numbering at issue (inside the Aldeem block added by 20261208230000)
SELECT pg_temp.patch(fn,
  $p$THEN RAISE EXCEPTION 'الخصم مغلق في إعدادات فواتير المبيعات احذف الخصم من البنود والإجمالي' USING ERRCODE='22023'; END IF;$p$,
  $p$THEN RAISE EXCEPTION 'الخصم مغلق في إعدادات فواتير المبيعات احذف الخصم من البنود والإجمالي' USING ERRCODE='22023'; END IF;
    IF inv->>'paymentKind'<>'credit' AND NOT (CASE inv->>'paymentKind'
      WHEN 'cash' THEN coalesce((aldeem_sales_private.policy(p_cafe_id)->>'cash')::boolean,true)
      WHEN 'pos' THEN coalesce((aldeem_sales_private.policy(p_cafe_id)->>'network')::boolean,true) OR coalesce((aldeem_sales_private.policy(p_cafe_id)->>'visa')::boolean,false)
      WHEN 'bank' THEN coalesce((aldeem_sales_private.policy(p_cafe_id)->>'transfer')::boolean,true) ELSE true END)
    THEN RAISE EXCEPTION 'وسيلة الدفع المختارة مغلقة في إعدادات فواتير المبيعات اختر وسيلة مفعلة' USING ERRCODE='22023'; END IF;
    IF NOT coalesce((aldeem_sales_private.policy(p_cafe_id)->>'autoNumber')::boolean,true) AND coalesce(btrim(inv->>'manualNumber'),'')=''
    THEN RAISE EXCEPTION 'الترقيم التلقائي مغلق في إعدادات فواتير المبيعات أدخل رقم الفاتورة' USING ERRCODE='22023'; END IF;$p$)
FROM unnest(ARRAY[
  $p$brand_finance_private.issue_manual_invoice_shipping_actor(uuid,boolean,uuid,uuid,integer,numeric,uuid,text)$p$::regprocedure,
  $p$brand_finance_private.issue_company_invoice_actor(uuid,boolean,uuid,uuid,integer,numeric,uuid,text)$p$::regprocedure]) fn;

-- F3: the policy read and save answer with the real next invoice number
SELECT pg_temp.patch($p$public.aldeem_sales_policy(uuid,text,jsonb,integer)$p$::regprocedure,
  $p$    RETURN result;
  END IF;$p$,
  $p$    RETURN CASE WHEN result IS NULL THEN NULL ELSE result || jsonb_build_object('nextNumber', aldeem_sales_private.next_number(p_cafe_id)) END;
  END IF;$p$);
SELECT pg_temp.patch($p$public.aldeem_sales_policy(uuid,text,jsonb,integer)$p$::regprocedure,
  $p$  RETURN result;
END $function$$p$,
  $p$  RETURN result || jsonb_build_object('nextNumber', aldeem_sales_private.next_number(p_cafe_id));
END $function$$p$);

-- Apply F1 to the stored Aldeem invoice settings now
UPDATE public.bf_invoice_settings SET settings = settings WHERE cafe_id IN (SELECT id FROM public.cafes WHERE slug = 'khayal-aldeem');


-- POS options that now take effect, Khayal Aldeem only (every function refuses other brands through the point and role checks):
-- P7 «منع تكرار الصنف» is part of the default seller options, so a seller without a saved definition keeps one line per product;
--    a seller without it gets a new line for every add, and the per-sale limit of a product counts all of its lines together
-- P8 The counter definition stores the device name, the sales and return messages, the receipts, payments, exchange payout and
--    cash return switches, the main invoice print switch, lost sales and the customer display; older or imported definitions
--    keep every money operation allowed until the owner changes them
-- P9 The counter's receipts and payments switches gate the till's cash vouchers, and its exchange payout and cash return switches
--    gate the exchange difference paid back to the customer
-- P10 A returns-only counter accepts exchanges (the replacement sale of an exchange is not refused as a sale)
-- P11 Lost sales: a counter with «تشغيل المبيعات المفقودة» records the items customers asked for and could not buy; they appear
--    in the counter activity
-- P12 The sales message prints at the foot of the counter's receipt and the return message on its credit note

-- P7 Default seller options
CREATE OR REPLACE FUNCTION aldeem_pos_private.seller_defaults()
 RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path TO ''
AS $function$ SELECT jsonb_build_object(
  'flags', '["حذف الأصناف","فتح الدرج","إدخال مرتجعات","مبيعات نقدية","مرتجعات نقدية","المدفوع نقدًا","إدخال الشبكات","المدفوع شبكة","مرتجعات شبكة","منع تكرار الصنف"]'::jsonb,
  'choices', (SELECT jsonb_object_agg(key, value->0) FROM jsonb_each(aldeem_pos_private.seller_choice_options())),
  'limits', '{"percent":"","days":"","digits":""}'::jsonb) $function$;

-- P7 The per-sale limit sums every line of the product
SELECT pg_temp.patch('aldeem_pos_private.seller_sale_extras(uuid,aldeem_pos_private.points,jsonb,numeric,numeric)'::regprocedure,
  $p$SELECT b.name INTO over FROM jsonb_array_elements(p_payload->'lines') x$p$,
  $p$SELECT b.name INTO over FROM (SELECT y->>'productId' AS pid, sum((y->>'quantity')::numeric) AS qty FROM jsonb_array_elements(p_payload->'lines') y GROUP BY 1) x$p$);
SELECT pg_temp.patch('aldeem_pos_private.seller_sale_extras(uuid,aldeem_pos_private.points,jsonb,numeric,numeric)'::regprocedure,
  $p$m.item_id = (x->>'productId')::uuid$p$, $p$m.item_id = x.pid::uuid$p$);
SELECT pg_temp.patch('aldeem_pos_private.seller_sale_extras(uuid,aldeem_pos_private.points,jsonb,numeric,numeric)'::regprocedure,
  $p$AND (x->>'quantity')::numeric > (m.payload->>'maxPerSale')::numeric LIMIT 1;$p$,
  $p$AND x.qty > (m.payload->>'maxPerSale')::numeric LIMIT 1;$p$);

-- P8 Counter options: validated on save, defaults for older or imported definitions
CREATE OR REPLACE FUNCTION aldeem_pos_private.counter_options(p_data jsonb, p_strict boolean)
RETURNS jsonb LANGUAGE plpgsql IMMUTABLE SET search_path TO '' AS $$
DECLARE k text; result jsonb := '{}'::jsonb; v jsonb; t text; cap integer;
BEGIN
  FOREACH k IN ARRAY ARRAY['receipts', 'payments', 'exchangeVoucher', 'cashReturns', 'printMain', 'lostSales', 'customerDisplay'] LOOP
    v := p_data->k;
    IF jsonb_typeof(v) = 'boolean' THEN result := result || jsonb_build_object(k, v);
    ELSIF v IS NOT NULL AND jsonb_typeof(v) <> 'null' AND p_strict THEN RAISE EXCEPTION 'طلب غير صالح' USING ERRCODE = '22023';
    ELSE result := result || jsonb_build_object(k, k NOT IN ('lostSales', 'customerDisplay')); END IF;
  END LOOP;
  FOREACH k IN ARRAY ARRAY['device', 'salesMessage', 'returnMessage'] LOOP
    t := btrim(coalesce(p_data->>k, '')); cap := CASE WHEN k = 'device' THEN 60 ELSE 200 END;
    IF length(t) > cap THEN
      IF p_strict THEN RAISE EXCEPTION '%', CASE WHEN k = 'device' THEN 'اسم الجهاز لا يتجاوز 60 حرفًا' ELSE 'رسالة الكاونتر لا تتجاوز 200 حرف' END USING ERRCODE = '22023'; END IF;
      t := left(t, cap);
    END IF;
    result := result || jsonb_build_object(k, t);
  END LOOP;
  RETURN result;
END $$;

CREATE OR REPLACE FUNCTION aldeem_pos_private.counter_body(c uuid, p_point uuid)
RETURNS jsonb LANGUAGE sql STABLE SET search_path TO '' AS $$
  SELECT d.body FROM aldeem_pos_private.counter_bindings b
  JOIN aldeem_pos_private.counter_definitions d ON d.cafe_id = b.cafe_id AND d.id = b.counter_id
  WHERE b.cafe_id = c AND b.point_id = p_point
$$;
-- A point without a bound counter, or a definition saved before the switch existed, allows the operation
CREATE OR REPLACE FUNCTION aldeem_pos_private.counter_allows(c uuid, p_point uuid, p_key text)
RETURNS boolean LANGUAGE sql STABLE SET search_path TO '' AS $$
  SELECT coalesce((aldeem_pos_private.counter_body(c, p_point)->>p_key)::boolean, true)
$$;

CREATE OR REPLACE FUNCTION public.aldeem_pos_counters(p_cafe uuid, p_action text DEFAULT 'read', p_data jsonb DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE row_id uuid; num text; nm text; br uuid; typ text; delivery boolean; sale text; rev integer; old aldeem_pos_private.counter_definitions;
  bound aldeem_pos_private.counter_bindings; item jsonb; can_edit boolean; extra jsonb;
BEGIN
  PERFORM aldeem_pos_private.settings_gate(p_cafe, CASE WHEN coalesce(p_action, 'read') = 'read' THEN 'view' ELSE 'update' END);
  IF p_action IS DISTINCT FROM 'read' THEN
    PERFORM pg_advisory_xact_lock(hashtextextended(p_cafe::text, 60412));
    IF p_action NOT IN ('save', 'delete', 'import') OR p_data IS NULL OR octet_length(p_data::text) > 200000 THEN RAISE EXCEPTION 'طلب غير صالح' USING ERRCODE = '22023'; END IF;
  END IF;

  IF p_action = 'import' THEN
    -- One-time move of the definitions saved earlier in this browser; rows that clash with the account are skipped. Their
    -- switches never acted, so only the texts move and every money operation stays allowed
    IF jsonb_typeof(p_data) IS DISTINCT FROM 'array' OR jsonb_array_length(p_data) > 200 THEN RAISE EXCEPTION 'طلب غير صالح' USING ERRCODE = '22023'; END IF;
    FOR item IN SELECT value FROM jsonb_array_elements(p_data) LOOP
      BEGIN
        row_id := (item->>'id')::uuid; num := btrim(coalesce(item->>'number', '')); nm := btrim(coalesce(item->>'name', '')); br := (item->>'center')::uuid;
      EXCEPTION WHEN others THEN CONTINUE; END;
      CONTINUE WHEN row_id IS NULL OR num !~ '^[0-9]{1,16}$' OR length(nm) NOT BETWEEN 1 AND 120
        OR NOT EXISTS (SELECT 1 FROM public.branches WHERE cafe_id = p_cafe AND id = br) OR NOT erp_branch_private.branch_allowed(p_cafe, br);
      typ := CASE WHEN item->>'type' IN ('مبيعات', 'مرتجعات', 'مبيعات ومرتجعات') THEN item->>'type' ELSE 'مبيعات ومرتجعات' END;
      sale := CASE WHEN item->>'defaultSale' IN ('نقدي', 'شبكة') THEN item->>'defaultSale' ELSE '' END;
      extra := aldeem_pos_private.counter_options(jsonb_build_object('device', item->>'device', 'salesMessage', item->>'salesMessage', 'returnMessage', item->>'returnMessage'), false);
      INSERT INTO aldeem_pos_private.counter_definitions (cafe_id, id, number, name, branch_id, body, updated_by)
      VALUES (p_cafe, row_id, num, nm, br, jsonb_build_object('type', typ, 'deliveryCompanies', coalesce((item->>'deliveryCompanies')::boolean, false), 'defaultSale', sale) || extra, auth.uid())
      ON CONFLICT DO NOTHING;
    END LOOP;
  ELSIF p_action IN ('save', 'delete') THEN
    IF jsonb_typeof(p_data) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'طلب غير صالح' USING ERRCODE = '22023'; END IF;
    BEGIN row_id := (p_data->>'id')::uuid; rev := (p_data->>'revision')::integer;
    EXCEPTION WHEN others THEN RAISE EXCEPTION 'طلب غير صالح' USING ERRCODE = '22023'; END;
    IF row_id IS NULL OR rev IS NULL OR rev < 0 THEN RAISE EXCEPTION 'طلب غير صالح' USING ERRCODE = '22023'; END IF;
    SELECT * INTO old FROM aldeem_pos_private.counter_definitions WHERE cafe_id = p_cafe AND id = row_id FOR UPDATE;
    IF coalesce(old.revision, 0) IS DISTINCT FROM rev THEN RAISE EXCEPTION 'تغير تعريف الكاونتر من جلسة أخرى أعد تحميل السجل' USING ERRCODE = '40001'; END IF;
    SELECT * INTO bound FROM aldeem_pos_private.counter_bindings WHERE cafe_id = p_cafe AND counter_id = row_id;
    IF p_action = 'delete' THEN
      IF old.id IS NULL THEN RAISE EXCEPTION 'تعريف الكاونتر غير موجود' USING ERRCODE = '40001'; END IF;
      IF bound.point_id IS NOT NULL THEN RAISE EXCEPTION 'الكاونتر مرتبط بنقطة بيع أزل ربطه من صفحة ربط الكاونترات بالبائعين أولًا' USING ERRCODE = '23503'; END IF;
      DELETE FROM aldeem_pos_private.counter_definitions WHERE cafe_id = p_cafe AND id = row_id;
    ELSE
      num := btrim(coalesce(p_data->>'number', '')); nm := btrim(coalesce(p_data->>'name', ''));
      typ := p_data->>'type'; sale := coalesce(p_data->>'defaultSale', '');
      BEGIN br := (p_data->>'center')::uuid; EXCEPTION WHEN others THEN br := NULL; END;
      IF num !~ '^[0-9]{1,16}$' THEN RAISE EXCEPTION 'أدخل رقم كاونتر صالحًا' USING ERRCODE = '22023'; END IF;
      IF length(nm) NOT BETWEEN 1 AND 120 THEN RAISE EXCEPTION 'أدخل اسم الكاونتر' USING ERRCODE = '22023'; END IF;
      IF br IS NULL OR NOT EXISTS (SELECT 1 FROM public.branches WHERE cafe_id = p_cafe AND id = br) OR NOT erp_branch_private.branch_allowed(p_cafe, br) THEN RAISE EXCEPTION 'اختر مركز البيع' USING ERRCODE = '22023'; END IF;
      IF typ IS NULL OR typ NOT IN ('مبيعات', 'مرتجعات', 'مبيعات ومرتجعات') THEN RAISE EXCEPTION 'اختر نوع الكاونتر' USING ERRCODE = '22023'; END IF;
      IF sale NOT IN ('', 'نقدي', 'شبكة') THEN RAISE EXCEPTION 'اختر البيع الافتراضي' USING ERRCODE = '22023'; END IF;
      IF jsonb_typeof(p_data->'deliveryCompanies') IS DISTINCT FROM 'boolean' THEN RAISE EXCEPTION 'طلب غير صالح' USING ERRCODE = '22023'; END IF;
      delivery := (p_data->>'deliveryCompanies')::boolean;
      extra := aldeem_pos_private.counter_options(p_data, true);
      IF EXISTS (SELECT 1 FROM aldeem_pos_private.counter_definitions WHERE cafe_id = p_cafe AND number = num AND id <> row_id) THEN RAISE EXCEPTION 'رقم الكاونتر مستخدم في تعريف آخر' USING ERRCODE = '23505'; END IF;
      IF bound.point_id IS NOT NULL AND bound.branch_id IS DISTINCT FROM br THEN RAISE EXCEPTION 'الكاونتر مرتبط بنقطة بيع في فرع آخر أزل ربطه أولًا' USING ERRCODE = '22023'; END IF;
      IF old.id IS NULL THEN
        INSERT INTO aldeem_pos_private.counter_definitions (cafe_id, id, number, name, branch_id, body, revision, updated_by)
        VALUES (p_cafe, row_id, num, nm, br, jsonb_build_object('type', typ, 'deliveryCompanies', delivery, 'defaultSale', sale) || extra, 1, auth.uid());
      ELSE
        UPDATE aldeem_pos_private.counter_definitions SET number = num, name = nm, branch_id = br,
          body = jsonb_build_object('type', typ, 'deliveryCompanies', delivery, 'defaultSale', sale) || extra, revision = revision + 1, updated_by = auth.uid(), updated_at = now()
        WHERE cafe_id = p_cafe AND id = row_id;
      END IF;
      -- The till reads the bound counter's options with the point, so any change reopens the point's settings
      IF bound.point_id IS NOT NULL AND ((bound.number, bound.name, bound.delivery_enabled) IS DISTINCT FROM (num, nm, delivery) OR old.body IS DISTINCT FROM jsonb_build_object('type', typ, 'deliveryCompanies', delivery, 'defaultSale', sale) || extra) THEN
        UPDATE aldeem_pos_private.counter_bindings SET number = num, name = nm, delivery_enabled = delivery WHERE cafe_id = p_cafe AND point_id = bound.point_id;
        UPDATE aldeem_pos_private.points SET revision = revision + 1 WHERE cafe_id = p_cafe AND id = bound.point_id;
      END IF;
    END IF;
  END IF;

  can_edit := EXISTS (SELECT 1 FROM public.cafes WHERE id = p_cafe AND owner_user_id = auth.uid()) OR aldeem_pack_private.ticked(p_cafe, 'pos-main-settings', 'update');
  RETURN jsonb_build_object('canEdit', can_edit, 'userId', auth.uid(),
    'counters', coalesce((SELECT jsonb_agg(jsonb_build_object('id', d.id, 'revision', d.revision, 'number', d.number, 'name', d.name, 'center', d.branch_id,
        'type', coalesce(d.body->>'type', 'مبيعات ومرتجعات'), 'deliveryCompanies', coalesce((d.body->>'deliveryCompanies')::boolean, false), 'defaultSale', coalesce(d.body->>'defaultSale', ''),
        'pointId', b.point_id, 'pointName', p.name) || aldeem_pos_private.counter_options(d.body, false) ORDER BY d.number::numeric, d.id)
      FROM aldeem_pos_private.counter_definitions d
      LEFT JOIN aldeem_pos_private.counter_bindings b ON b.cafe_id = d.cafe_id AND b.counter_id = d.id
      LEFT JOIN aldeem_pos_private.points p ON p.cafe_id = b.cafe_id AND p.id = b.point_id
      WHERE d.cafe_id = p_cafe AND erp_branch_private.branch_allowed(p_cafe, d.branch_id)), '[]'::jsonb),
    'branches', coalesce((SELECT jsonb_agg(jsonb_build_object('id', b.id, 'name', b.name) ORDER BY b.name, b.id) FROM public.branches b
      WHERE b.cafe_id = p_cafe AND erp_branch_private.branch_allowed(p_cafe, b.id)), '[]'::jsonb),
    'points', coalesce((SELECT jsonb_agg(jsonb_build_object('id', x.id, 'name', x.name, 'branchId', x.branch_id, 'branch', b.name, 'enabled', x.enabled) ORDER BY b.name, x.name, x.id)
      FROM aldeem_pos_private.points x JOIN public.branches b ON b.cafe_id = x.cafe_id AND b.id = x.branch_id
      WHERE x.cafe_id = p_cafe AND erp_branch_private.branch_allowed(p_cafe, x.branch_id)), '[]'::jsonb));
END $$;

-- P8 The till reads the bound counter with the point
SELECT pg_temp.patch('aldeem_pos_private.options(uuid,aldeem_pos_private.points)'::regprocedure,
  $p$'networks',coalesce((SELECT jsonb_agg(jsonb_build_object('id',t.id,'name',t.name,'bank',t.bank) ORDER BY t.name)$p$,
  $p$'counter',(SELECT jsonb_build_object('number',d.number,'name',d.name)||aldeem_pos_private.counter_options(d.body,false) FROM aldeem_pos_private.counter_bindings b JOIN aldeem_pos_private.counter_definitions d ON d.cafe_id=b.cafe_id AND d.id=b.counter_id WHERE b.cafe_id=c AND b.point_id=p.id),
 'networks',coalesce((SELECT jsonb_agg(jsonb_build_object('id',t.id,'name',t.name,'bank',t.bank) ORDER BY t.name)$p$);

-- P9 Cash vouchers at the till
SELECT pg_temp.patch('aldeem_pos_private.cash_move(uuid,aldeem_pos_private.points,jsonb)'::regprocedure,
  $p$'تسجيل المصروفات غير مسموح لك في تعريف البائع' USING ERRCODE = '42501'; END IF;$p$,
  $p$'تسجيل المصروفات غير مسموح لك في تعريف البائع' USING ERRCODE = '42501'; END IF;
  IF k = 'receipt' AND NOT aldeem_pos_private.counter_allows(c, p.id, 'receipts') THEN RAISE EXCEPTION 'هذا الكاونتر لا يقبل سندات القبض في تعريفه' USING ERRCODE = '42501'; END IF;
  IF k = 'expense' AND NOT aldeem_pos_private.counter_allows(c, p.id, 'payments') THEN RAISE EXCEPTION 'هذا الكاونتر لا يقبل سندات الصرف في تعريفه' USING ERRCODE = '42501'; END IF;$p$);

-- P9 and P10 Exchange
SELECT pg_temp.patch('aldeem_pos_private.exchange(uuid,aldeem_pos_private.points,jsonb,uuid)'::regprocedure,
  $p$  IF payout > 0 AND p_payload->>'method' = 'cash' THEN$p$,
  $p$  IF payout > 0 AND NOT aldeem_pos_private.counter_allows(c, p.id, 'exchangeVoucher') THEN
    RAISE EXCEPTION 'هذا الكاونتر لا يصرف فرق الاستبدال للعميل في تعريفه اختر أصنافًا بقيمة المرتجع أو أكثر' USING ERRCODE = '42501';
  END IF;
  IF payout > 0 AND p_payload->>'method' = 'cash' AND NOT aldeem_pos_private.counter_allows(c, p.id, 'cashReturns') THEN
    RAISE EXCEPTION 'هذا الكاونتر لا يرد المبالغ نقدًا في تعريفه اختر تسوية الفرق بالشبكة' USING ERRCODE = '42501';
  END IF;
  IF payout > 0 AND p_payload->>'method' = 'cash' THEN$p$);
SELECT pg_temp.patch('aldeem_pos_private.exchange(uuid,aldeem_pos_private.points,jsonb,uuid)'::regprocedure,
  $p$  sold := public.aldeem_pos_execute(c, 'sale',$p$,
  $p$  PERFORM set_config('aldeem.pos_exchange', sale.id::text, true);
  sold := public.aldeem_pos_execute(c, 'sale',$p$);
SELECT pg_temp.patch('aldeem_pos_private.exchange(uuid,aldeem_pos_private.points,jsonb,uuid)'::regprocedure,
  $p$  SELECT total INTO sale_total FROM public.bf_documents WHERE cafe_id = c AND id = (sold->>'id')::uuid;$p$,
  $p$  PERFORM set_config('aldeem.pos_exchange', '', true);
  SELECT total INTO sale_total FROM public.bf_documents WHERE cafe_id = c AND id = (sold->>'id')::uuid;$p$);
SELECT pg_temp.patch('public.aldeem_pos_execute(uuid,text,jsonb,uuid)'::regprocedure,
  $p$IF aldeem_pos_private.counter_type(c,p.id)='مرتجعات' THEN$p$,
  $p$IF aldeem_pos_private.counter_type(c,p.id)='مرتجعات' AND coalesce(current_setting('aldeem.pos_exchange',true),'')='' THEN$p$);

-- P11 Lost sales
CREATE OR REPLACE FUNCTION aldeem_pos_private.lost_sale(c uuid, p aldeem_pos_private.points, p_payload jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE item text := btrim(coalesce(p_payload->>'item', '')); qty numeric; prod uuid;
BEGIN
  IF NOT coalesce((aldeem_pos_private.counter_body(c, p.id)->>'lostSales')::boolean, false) THEN
    RAISE EXCEPTION 'تسجيل المبيعات المفقودة غير مفعل في تعريف الكاونتر' USING ERRCODE = '42501';
  END IF;
  IF NOT p.enabled THEN RAISE EXCEPTION 'نقطة البيع متوقفة'; END IF;
  IF length(item) NOT BETWEEN 2 AND 120 THEN RAISE EXCEPTION 'اكتب الصنف المطلوب في حرفين على الأقل' USING ERRCODE = '22023'; END IF;
  BEGIN qty := coalesce(nullif(p_payload->>'quantity', '')::numeric, 1); prod := nullif(p_payload->>'productId', '')::uuid;
  EXCEPTION WHEN others THEN RAISE EXCEPTION 'طلب غير صالح' USING ERRCODE = '22023'; END;
  IF qty <= 0 OR qty > 1000 OR qty <> round(qty, 3) THEN RAISE EXCEPTION 'راجع الكمية المطلوبة' USING ERRCODE = '22023'; END IF;
  IF prod IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.bf_items WHERE cafe_id = c AND id = prod) THEN prod := NULL; END IF;
  RETURN jsonb_build_object('id', gen_random_uuid(), 'item', item, 'quantity', qty, 'productId', prod);
END $$;
SELECT pg_temp.patch('public.aldeem_pos_execute(uuid,text,jsonb,uuid)'::regprocedure,
  $p$p_action NOT IN('point','prices','sale','shift_open','shift_close','cash_move','exchange')$p$,
  $p$p_action NOT IN('point','prices','sale','shift_open','shift_close','cash_move','exchange','lost_sale')$p$);
SELECT pg_temp.patch('public.aldeem_pos_execute(uuid,text,jsonb,uuid)'::regprocedure,
  $p$  ELSIF p_action='cash_move' THEN result:=aldeem_pos_private.cash_move(c,p,p_payload);$p$,
  $p$  ELSIF p_action='lost_sale' THEN result:=aldeem_pos_private.lost_sale(c,p,p_payload);
  ELSIF p_action='cash_move' THEN result:=aldeem_pos_private.cash_move(c,p,p_payload);$p$);
SELECT pg_temp.patch('public.aldeem_pos_activity(uuid,uuid,boolean,integer)'::regprocedure,
  $p$r.result->'directory' AS directory$p$,
  $p$r.result->'directory' AS directory,CASE WHEN r.action='lost_sale' THEN concat_ws(' × ',r.result->>'item',CASE WHEN (r.result->>'quantity')::numeric<>1 THEN r.result->>'quantity' END) END AS item$p$);
SELECT pg_temp.patch('public.aldeem_pos_activity(uuid,uuid,boolean,integer)'::regprocedure,
  $p$acc.name,r.result->'directory'$p$, $p$acc.name,r.result->'directory',NULL::text$p$);

-- P12 Counter messages on the receipt and the credit note
SELECT pg_temp.patch('public.aldeem_cashier_receipt(uuid,uuid,uuid)'::regprocedure,
  $p$RETURN receipt||jsonb_build_object('cafeId',p_cafe,'documentId',sale.document_id);$p$,
  $p$RETURN receipt||jsonb_strip_nulls(jsonb_build_object('footerMessage',nullif(aldeem_pos_private.counter_body(p_cafe,p_point)->>'salesMessage','')))||jsonb_build_object('cafeId',p_cafe,'documentId',sale.document_id);$p$);
CREATE OR REPLACE FUNCTION public.aldeem_pos_counter_message(p_cafe uuid, p_document uuid, p_kind text)
RETURNS text LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO '' AS $$
DECLARE origin uuid;
BEGIN
  IF p_kind IS NULL OR p_kind NOT IN ('sale', 'return') THEN RAISE EXCEPTION 'طلب غير صالح' USING ERRCODE = '22023'; END IF;
  SELECT r.point_id INTO origin FROM aldeem_pos_private.requests r WHERE r.cafe_id = p_cafe AND r.document_id = p_document AND r.action = 'sale' LIMIT 1;
  IF origin IS NULL THEN RETURN NULL; END IF;
  PERFORM aldeem_pos_private.point(p_cafe, origin);
  RETURN nullif(aldeem_pos_private.counter_body(p_cafe, origin)->>CASE WHEN p_kind = 'sale' THEN 'salesMessage' ELSE 'returnMessage' END, '');
END $$;

REVOKE ALL ON FUNCTION aldeem_pos_private.counter_options(jsonb, boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION aldeem_pos_private.counter_body(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION aldeem_pos_private.counter_allows(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION aldeem_pos_private.lost_sale(uuid, aldeem_pos_private.points, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.aldeem_pos_counters(uuid, text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.aldeem_pos_counters(uuid, text, jsonb) TO authenticated;
REVOKE ALL ON FUNCTION public.aldeem_pos_counter_message(uuid, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.aldeem_pos_counter_message(uuid, uuid, text) TO authenticated;


-- Numbering of returns, payments and credit notes («الترقيم المتسلسل»), Khayal Aldeem:
-- N1 Sales returns, refund payments, invoice payments, purchase returns, supplier invoice payments, purchase refund payments and the
--    cashier credit notes, and sales quotes (QT-), take an account sequence from the first record (each starts at 1 with its own prefix, editable in the
--    numbering page), instead of showing only the platform wide document identity
-- N2 Every Aldeem list, record and statement that shows those documents shows the account number, and searching by it finds them
-- N3 The cashier tax correction takes its credit note number from «الإشعار الدائن» and its replacement tax invoice number from the sales
--    invoice sequence, so neither comes from a hidden series

CREATE OR REPLACE FUNCTION aldeem_sales_private.document_number(c uuid, d uuid)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO '' AS $$
  SELECT coalesce(
    (SELECT nullif(e.display_number, '') FROM public.bf_invoice_extensions e WHERE e.cafe_id = c AND e.document_id = d),
    (SELECT nullif(r.number, '') FROM public.erp_purchase_documents r WHERE r.cafe_id = c AND r.finance_id = d AND r.kind = 'invoice' ORDER BY r.created_at LIMIT 1),
    (SELECT n.value FROM erp_settings_private.numbers n WHERE n.cafe_id = c AND n.record_id = d
       AND n.context IN ('sales_return', 'purchase_return', 'invoice_payment', 'purchase_payment', 'refund_payment', 'purchase_return_payment', 'automatic_journal')
     ORDER BY array_position(ARRAY['sales_return', 'purchase_return', 'invoice_payment', 'purchase_payment', 'refund_payment', 'purchase_return_payment', 'automatic_journal'], n.context) LIMIT 1))
$$;
REVOKE ALL ON FUNCTION aldeem_sales_private.document_number(uuid, uuid) FROM PUBLIC, anon, authenticated;

-- N1 The sequences Aldeem documents take, created once; an existing setting of the owner is kept
INSERT INTO public.erp_system_numbering (cafe_id, context, payload)
SELECT c.id, v.context, jsonb_build_object('mode', 'numeric', 'next', 1, 'reset', 'continue', 'prefix', v.prefix, 'unique', true, 'padding', 6)
FROM public.cafes c CROSS JOIN (VALUES ('sales_return', 'SR-'), ('refund_payment', 'SRP-'), ('invoice_payment', 'CP-'), ('purchase_return', 'PR-'),
  ('purchase_payment', 'SP-'), ('purchase_return_payment', 'PRP-'), ('sales_credit_note', 'CN-'), ('sales_quote', 'QT-')) v(context, prefix)
WHERE c.slug = 'khayal-aldeem'
ON CONFLICT (cafe_id, context) DO NOTHING;

-- N2 Sales returns: the return, its refund payment and the source invoice carry their account numbers; search finds them
SELECT pg_temp.patch('brand_finance_private.sales_return_summary(public.bf_documents)'::regprocedure,
  $p$'sourceNumber',source.number,$p$,
  $p$'sourceNumber',source.number,'displayNumber',aldeem_sales_private.document_number(d.cafe_id,d.id),'paymentNumber',(SELECT n.value FROM erp_settings_private.numbers n WHERE n.cafe_id=d.cafe_id AND n.record_id=d.id AND n.context='refund_payment'),'sourceDisplayNumber',aldeem_sales_private.document_number(d.cafe_id,source.id),$p$);
SELECT pg_temp.patch('employee_access_private.original_brand_finance_sales_returns(uuid,uuid,jsonb)'::regprocedure,
  $p$||' '||r.number::text||' '||src.number::text))>0)$p$,
  $p$||' '||r.number::text||' '||src.number::text||' '||coalesce(lower(aldeem_sales_private.document_number(r.cafe_id,r.id)),'')||' '||coalesce(lower(aldeem_sales_private.document_number(src.cafe_id,src.id)),'')))>0)$p$);

-- N2 Invoice payments: a payment recorded after the invoice shows its payment number
SELECT pg_temp.patch('brand_finance_private.invoice_payment_record(public.bf_documents,public.bf_documents)'::regprocedure,
  $p$'number',source.number,'revision'$p$,
  $p$'number',source.number,'displayNumber',CASE WHEN source.id<>invoice.id THEN aldeem_sales_private.document_number(source.cafe_id,source.id) END,'revision'$p$);

-- N2 Purchase returns: the register, the search, the record and its source invoice show the account numbers
SELECT pg_temp.patch('public.aldeem_purchases_lookup(uuid,text,text,text,integer,uuid,uuid[])'::regprocedure,
  $p$SELECT d.id,CASE WHEN d.kind='purchase' THEN 'invoice' ELSE 'return' END,d.number::text,d.number::text,$p$,
  $p$SELECT d.id,CASE WHEN d.kind='purchase' THEN 'invoice' ELSE 'return' END,d.number::text,coalesce(aldeem_sales_private.document_number(c,d.id),d.number::text),$p$);
SELECT pg_temp.patch('public.aldeem_purchases_lookup(uuid,text,text,text,integer,uuid,uuid[])'::regprocedure,
  $p$AND (q='' OR position(q IN d.number::text)>0 OR$p$,
  $p$AND (q='' OR position(q IN d.number::text)>0 OR position(lower(q) IN lower(coalesce(aldeem_sales_private.document_number(c,d.id),'')))>0 OR$p$);
SELECT pg_temp.patch('public.aldeem_purchases_lookup(uuid,text,text,text,integer,uuid,uuid[])'::regprocedure,
  $p$'reference_number',(SELECT src.number FROM public.bf_documents src WHERE src.cafe_id=c AND src.id=d.reference_id)),d.party_id$p$,
  $p$'reference_number',(SELECT src.number FROM public.bf_documents src WHERE src.cafe_id=c AND src.id=d.reference_id),'reference_display',aldeem_sales_private.document_number(c,d.reference_id),'display_number',aldeem_sales_private.document_number(c,d.id),'payment_display_number',(SELECT n.value FROM erp_settings_private.numbers n WHERE n.cafe_id=c AND n.record_id=d.id AND n.context='purchase_return_payment')),d.party_id$p$);

-- N2 Supplier statement and documents, customer account documents
SELECT pg_temp.patch('public.aldeem_suppliers_read(text,uuid,jsonb)'::regprocedure,
  $p$'document', d.id, 'number', d.number, 'kind', d.kind,$p$,
  $p$'document', d.id, 'number', d.number, 'displayNumber', aldeem_sales_private.document_number(c, d.id), 'kind', d.kind,$p$);
SELECT pg_temp.patch('public.aldeem_suppliers_read(text,uuid,jsonb)'::regprocedure,
  $p$jsonb_build_object('id', d.id, 'kind', d.kind, 'number', d.number, 'at', d.created_at,$p$,
  $p$jsonb_build_object('id', d.id, 'kind', d.kind, 'number', d.number, 'displayNumber', aldeem_sales_private.document_number(c, d.id), 'at', d.created_at,$p$);
SELECT pg_temp.patch('public.aldeem_pos_customer_account(uuid,uuid,uuid)'::regprocedure,
  $p$SELECT d.*,coalesce((SELECT jsonb_agg(l ORDER BY l.id)$p$,
  $p$SELECT d.*,aldeem_sales_private.document_number(c,d.id) display_number,coalesce((SELECT jsonb_agg(l ORDER BY l.id)$p$);

-- N3 Cashier tax correction numbers
ALTER TABLE aldeem_pos_private.tax_change ADD COLUMN IF NOT EXISTS credit_display text, ADD COLUMN IF NOT EXISTS replacement_display text;
SELECT pg_temp.patch('public.aldeem_cashier_tax(uuid,text,jsonb)'::regprocedure,
  $p$IF NOT FOUND THEN RAISE EXCEPTION 'الطلب غير متاح للاعتماد';END IF;$p$,
  $p$IF NOT FOUND THEN RAISE EXCEPTION 'الطلب غير متاح للاعتماد';END IF;
  UPDATE aldeem_pos_private.tax_change SET credit_display=coalesce(erp_settings_private.allocate_number(p_cafe,'sales_credit_note',md5(did::text||':credit')::uuid,issued),'CN-'||credit_no),
    replacement_display=brand_finance_private.invoice_number_allocate(p_cafe,'invoice',brand_finance_private.invoice_settings(p_cafe)#>'{advanced,numbering}',NULL)
   WHERE cafe_id=p_cafe AND doc=did;$p$);
SELECT pg_temp.patch('public.aldeem_cashier_tax(uuid,text,jsonb)'::regprocedure,
  $p$'credit','CN-'||req.credit_no,'replacement','TX-'||req.replacement_no,$p$,
  $p$'credit',coalesce(req.credit_display,'CN-'||req.credit_no),'replacement',coalesce(req.replacement_display,'TX-'||req.replacement_no),$p$);
SELECT pg_temp.patch('public.aldeem_cashier_tax(uuid,text,jsonb)'::regprocedure,
  $p$'correctionKind',p_input->>'kind');$p$,
  $p$'correctionKind',p_input->>'kind','displayNumber',CASE WHEN p_input->>'kind'='credit' THEN coalesce(req.credit_display,'CN-'||req.credit_no) ELSE coalesce(req.replacement_display,'TX-'||req.replacement_no) END);$p$);


-- F4 Aldeem's central VAT rate is the Saudi 15 rate and cannot be changed: the invoice is fixed at 15 (F1), so the cashier, which
--    reads the central rate, and the invoice can never differ. Every write of Aldeem's finance settings keeps 15, and an Aldeem sale
--    with any other rate is refused
CREATE OR REPLACE FUNCTION aldeem_tax_private.force_vat_rate()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.cafes WHERE id = NEW.cafe_id AND slug = 'khayal-aldeem') THEN NEW.vat_rate := 15; END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION aldeem_tax_private.force_vat_rate() FROM PUBLIC, anon, authenticated, service_role;
DROP TRIGGER IF EXISTS aldeem_force_vat_rate ON public.bf_settings;
CREATE TRIGGER aldeem_force_vat_rate BEFORE INSERT OR UPDATE ON public.bf_settings FOR EACH ROW EXECUTE FUNCTION aldeem_tax_private.force_vat_rate();

SELECT pg_temp.patch('aldeem_tax_private.guard_sale()'::regprocedure,
  $p$IF coalesce(NEW.vat_rate, 0) <= 0 THEN RAISE EXCEPTION 'الفاتورة بلا ضريبة قيمة مضافة راجع إعدادات الحساب' USING ERRCODE = '22023'; END IF;$p$,
  $p$IF coalesce(NEW.vat_rate, 0) <= 0 THEN RAISE EXCEPTION 'الفاتورة بلا ضريبة قيمة مضافة راجع إعدادات الحساب' USING ERRCODE = '22023'; END IF;
  IF NEW.vat_rate <> 15 THEN RAISE EXCEPTION 'ضريبة فواتير الديم 15%% ولا تصدر فاتورة بنسبة أخرى' USING ERRCODE = '22023'; END IF;$p$);

-- Apply F4 to Aldeem's stored finance settings now
UPDATE public.bf_settings SET vat_rate = vat_rate WHERE cafe_id IN (SELECT id FROM public.cafes WHERE slug = 'khayal-aldeem');

-- F5 Online card collection is for Branda's own subscriptions only, never a brand's payments: Khayal Aldeem cannot add or enable a
--    payment gateway connection, and no online payment proof (the first step of every gateway collection) can be recorded for it
CREATE OR REPLACE FUNCTION aldeem_sales_private.no_payment_gateway()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.cafes WHERE id = NEW.cafe_id AND slug = 'khayal-aldeem') THEN RETURN NEW; END IF;
  -- Two statements: a payment proof row has no channel column
  IF TG_TABLE_NAME = 'payment_proofs' THEN RAISE EXCEPTION 'الدفع الإلكتروني عبر بوابات الدفع غير متاح لحساب الديم' USING ERRCODE = '42501'; END IF;
  IF NEW.channel = 'payment' AND (TG_OP = 'INSERT' OR NEW.enabled) THEN RAISE EXCEPTION 'الدفع الإلكتروني عبر بوابات الدفع غير متاح لحساب الديم' USING ERRCODE = '42501'; END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION aldeem_sales_private.no_payment_gateway() FROM PUBLIC, anon, authenticated, service_role;
DROP TRIGGER IF EXISTS aldeem_no_payment_gateway ON public.erp_system_integrations;
CREATE TRIGGER aldeem_no_payment_gateway BEFORE INSERT OR UPDATE ON public.erp_system_integrations FOR EACH ROW EXECUTE FUNCTION aldeem_sales_private.no_payment_gateway();
DROP TRIGGER IF EXISTS aldeem_no_payment_gateway ON erp_settings_private.payment_proofs;
CREATE TRIGGER aldeem_no_payment_gateway BEFORE INSERT ON erp_settings_private.payment_proofs FOR EACH ROW EXECUTE FUNCTION aldeem_sales_private.no_payment_gateway();

-- F6 Every brand: a settings save sends a numbering «next» the user did not touch as null and the stored next number is kept, so a
--    save made after invoices were issued since the page opened (price lists, payment method, any switch) no longer fails as a
--    backwards move. A number typed lower than the real next number is still refused
SELECT pg_temp.patch('public.brand_finance_invoice_settings(uuid,text,jsonb,integer)'::regprocedure,
  $p$p_settings:=p_settings||jsonb_build_object('advanced',coalesce(p_settings->'advanced',advanced));$p$,
  $p$p_settings:=p_settings||jsonb_build_object('advanced',coalesce(p_settings->'advanced',advanced));
  IF jsonb_typeof(p_settings#>'{advanced,numbering}')='object' AND jsonb_typeof(p_settings#>'{advanced,numbering,next}')='null' THEN p_settings:=jsonb_set(p_settings,'{advanced,numbering,next}',to_jsonb(next_number));END IF;
  IF jsonb_typeof(p_settings#>'{advanced,debitNumbering}')='object' AND jsonb_typeof(p_settings#>'{advanced,debitNumbering,next}')='null' THEN p_settings:=jsonb_set(p_settings,'{advanced,debitNumbering,next}',to_jsonb(debit_next));END IF;$p$);


-- F7 One gap-free tax invoice sequence for Khayal Aldeem: every cashier sale (an exchange's replacement sale included) takes the next
--    number of the account's sales invoice sequence, the same counter sales invoices and the cashier tax correction use, in the
--    transaction that creates it (a sale that fails takes no number). The number is printed on the receipt, shown in the counter
--    activity and the cashier result, and found by the cashier invoice search. A manual invoice number can no longer repeat a
--    correction's replacement number. The returned part of an exchange shows its return number («مرتجع المبيعات») in the cashier result
CREATE OR REPLACE FUNCTION aldeem_sales_private.pos_invoice_number()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE display text; config jsonb; tries int := 0;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.cafes WHERE id = NEW.cafe_id AND slug = 'khayal-aldeem')
    OR EXISTS (SELECT 1 FROM public.bf_invoice_extensions WHERE document_id = NEW.id) THEN RETURN NULL; END IF;
  -- The extension goes in first under a placeholder, so the number check never mistakes this sale's own document number for a used one
  INSERT INTO public.bf_invoice_extensions (cafe_id, document_id, display_number, metadata, created_by)
  VALUES (NEW.cafe_id, NEW.id, 'pos-' || NEW.id::text, jsonb_build_object('channel', 'pos', 'currency', 'SAR', 'exchangeRate', 1),
    coalesce(auth.uid(), (SELECT owner_user_id FROM public.cafes WHERE id = NEW.cafe_id)));
  config := brand_finance_private.invoice_settings(NEW.cafe_id)#>'{advanced,numbering}';
  -- One counter at a time takes a number, until its sale commits or fails
  PERFORM pg_advisory_xact_lock(hashtextextended('bf_invoice_number:' || NEW.cafe_id::text || ':invoice', 0));
  LOOP
    BEGIN
      display := brand_finance_private.invoice_number_allocate(NEW.cafe_id, 'invoice', config, NULL);
      EXIT;
    EXCEPTION WHEN unique_violation THEN
      -- A number typed by hand on a sales invoice already holds this place: the counter moves past it, so no number repeats
      tries := tries + 1;
      IF tries >= 500 THEN RAISE; END IF;
      INSERT INTO public.bf_invoice_number_counters (cafe_id, kind, next_value)
      VALUES (NEW.cafe_id, 'invoice', brand_finance_private.invoice_number_next(NEW.cafe_id, 'invoice', config) + 1)
      ON CONFLICT (cafe_id, kind) DO UPDATE SET next_value = excluded.next_value;
    END;
  END LOOP;
  UPDATE public.bf_invoice_extensions SET display_number = display WHERE document_id = NEW.id;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION aldeem_sales_private.pos_invoice_number() FROM PUBLIC, anon, authenticated, service_role;
DROP TRIGGER IF EXISTS aldeem_pos_invoice_number ON public.bf_documents;
CREATE TRIGGER aldeem_pos_invoice_number AFTER INSERT ON public.bf_documents FOR EACH ROW
  WHEN (NEW.kind = 'sale' AND NEW.shift_id IS NOT NULL) EXECUTE FUNCTION aldeem_sales_private.pos_invoice_number();

SELECT pg_temp.patch('brand_finance_private.invoice_number_allocate(uuid,text,jsonb,text)'::regprocedure,
  $p$ THEN RAISE EXCEPTION 'رقم الفاتورة مستخدم اختر رقمًا آخر' USING ERRCODE='23505';END IF;$p$,
  $p$ OR EXISTS(SELECT 1 FROM aldeem_pos_private.tax_change t WHERE t.cafe_id=cafe AND lower(CASE WHEN t.replacement_display~'^[0-9]+$' THEN coalesce(nullif(ltrim(t.replacement_display,'0'),''),'0') ELSE t.replacement_display END)=lower(CASE WHEN display~'^[0-9]+$' THEN coalesce(nullif(ltrim(display,'0'),''),'0') ELSE display END)) THEN RAISE EXCEPTION 'رقم الفاتورة مستخدم اختر رقمًا آخر' USING ERRCODE='23505';END IF;$p$);

SELECT pg_temp.patch('public.aldeem_pos_execute(uuid,text,jsonb,uuid)'::regprocedure,
  $p$PERFORM aldeem_pos_private.split_card(c,p,sh,p_payload,(result->>'id')::uuid);$p$,
  $p$PERFORM aldeem_pos_private.split_card(c,p,sh,p_payload,(result->>'id')::uuid);
   result:=result||jsonb_strip_nulls(jsonb_build_object('displayNumber',aldeem_sales_private.document_number(c,(result->>'id')::uuid)));$p$);
SELECT pg_temp.patch('aldeem_pos_private.exchange(uuid,aldeem_pos_private.points,jsonb,uuid)'::regprocedure,
  $p$'refundNumber', refund.number,$p$,
  $p$'refundNumber', refund.number, 'refundDisplayNumber', coalesce(erp_settings_private.allocate_number(c, 'sales_return', refund.id, refund.created_at), aldeem_sales_private.document_number(c, refund.id)),$p$);
SELECT pg_temp.patch('public.aldeem_cashier_receipt(uuid,uuid,uuid)'::regprocedure,
  $p$jsonb_build_object('cafeId',p_cafe,'documentId',sale.document_id)$p$,
  $p$jsonb_build_object('cafeId',p_cafe,'documentId',sale.document_id)||jsonb_strip_nulls(jsonb_build_object('displayNumber',aldeem_sales_private.document_number(p_cafe,sale.document_id)))$p$);
SELECT pg_temp.patch('public.aldeem_pos_activity(uuid,uuid,boolean,integer)'::regprocedure,
  $p$r.action,d.number,d.total$p$,
  $p$r.action,d.number,aldeem_sales_private.document_number(r.cafe_id,d.id) AS display_number,d.total$p$);
SELECT pg_temp.patch('public.aldeem_pos_activity(uuid,uuid,boolean,integer)'::regprocedure,
  $p$'refund',d.number,d.total$p$,
  $p$'refund',d.number,aldeem_sales_private.document_number(d.cafe_id,d.id),d.total$p$);
SELECT pg_temp.patch('public.aldeem_pos_exchange_lookup(uuid,uuid,text)'::regprocedure,
  $p$AND (d.number::text = numeric_query OR lower(coalesce(e.display_number, ci.snapshot->>'displayNumber', '')) = lower(q)$p$,
  $p$AND (d.number::text = numeric_query OR lower(coalesce(e.display_number, ci.snapshot->>'displayNumber', '')) = lower(q)
        OR (numeric_query IS NOT NULL AND e.display_number ~ '^[0-9]+$' AND coalesce(nullif(ltrim(e.display_number, '0'), ''), '0') = numeric_query)$p$);
-- The cashier tax correction names the original sale by the number printed on it
SELECT pg_temp.patch('public.aldeem_cashier_tax(uuid,text,jsonb)'::regprocedure,
  $p$'number',invoice_no,$p$,
  $p$'number',coalesce(t.source_receipt->>'displayNumber',invoice_no::text),$p$);
SELECT pg_temp.patch('public.aldeem_cashier_tax(uuid,text,jsonb)'::regprocedure,
  $p$الأصلية '||req.invoice_no$p$,
  $p$الأصلية '||coalesce(req.source_receipt->>'displayNumber',req.invoice_no::text)$p$);
-- A sales invoice of Khayal Aldeem waits for a cashier sale taking a number at the same moment, so both never read the same next number
SELECT pg_temp.patch('brand_finance_private.invoice_number_allocate(uuid,text,jsonb,text)'::regprocedure,
  $p$n:=brand_finance_private.invoice_number_next(cafe,document_kind,config);$p$,
  $p$IF EXISTS(SELECT 1 FROM public.cafes WHERE id=cafe AND slug='khayal-aldeem') THEN PERFORM pg_advisory_xact_lock(hashtextextended('bf_invoice_number:'||cafe::text||':'||document_kind,0));END IF;
  n:=brand_finance_private.invoice_number_next(cafe,document_kind,config);$p$);

-- F8 A purchase invoice of Khayal Aldeem recorded outside the purchases page (the standalone finance workspace at /finance/khayal-aldeem,
--    reached by its management sign-in and by «العودة للمالية» in the approvals page) takes the next Aldeem purchase number (PUR-),
--    from the same counter the purchases page uses, when the transaction commits. A purchase posted from the purchases page keeps its own
--    number, and a number typed by hand on the purchases page can no longer repeat one of these
CREATE OR REPLACE FUNCTION aldeem_sales_private.purchase_number()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE cfg jsonb; n text; tries int := 0;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.cafes WHERE id = NEW.cafe_id AND slug = 'khayal-aldeem')
    OR NOT EXISTS (SELECT 1 FROM public.bf_documents WHERE cafe_id = NEW.cafe_id AND id = NEW.id AND kind = 'purchase')
    OR EXISTS (SELECT 1 FROM public.erp_purchase_documents WHERE cafe_id = NEW.cafe_id AND finance_id = NEW.id)
    OR EXISTS (SELECT 1 FROM erp_settings_private.numbers WHERE cafe_id = NEW.cafe_id AND context = 'aldeem_purchase_invoice' AND record_id = NEW.id)
  THEN RETURN NULL; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('erp_purchase_number:' || NEW.cafe_id::text, 0));
  PERFORM 1 FROM public.erp_purchase_settings WHERE cafe_id = NEW.cafe_id FOR UPDATE;
  cfg := erp_purchase_private.settings(NEW.cafe_id);
  LOOP
    n := coalesce(cfg->>'prefix', 'PUR-') || (cfg->>'nextNumber');
    cfg := cfg || jsonb_build_object('nextNumber', (cfg->>'nextNumber')::integer + 1);
    EXIT WHEN NOT EXISTS (SELECT 1 FROM public.erp_purchase_documents WHERE cafe_id = NEW.cafe_id AND number = n)
      AND NOT EXISTS (SELECT 1 FROM erp_settings_private.numbers WHERE cafe_id = NEW.cafe_id AND context = 'aldeem_purchase_invoice' AND value = n);
    tries := tries + 1;
    IF tries >= 1000 THEN RAISE EXCEPTION 'تعذر إعطاء فاتورة الشراء رقمًا من تسلسل المشتريات'; END IF;
  END LOOP;
  INSERT INTO public.erp_purchase_settings (cafe_id, payload) VALUES (NEW.cafe_id, cfg)
  ON CONFLICT (cafe_id) DO UPDATE SET payload = excluded.payload, revision = erp_purchase_settings.revision + 1;
  INSERT INTO erp_settings_private.numbers (cafe_id, context, record_id, value) VALUES (NEW.cafe_id, 'aldeem_purchase_invoice', NEW.id, n);
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION aldeem_sales_private.purchase_number() FROM PUBLIC, anon, authenticated, service_role;
DROP TRIGGER IF EXISTS aldeem_purchase_number ON public.bf_documents;
CREATE CONSTRAINT TRIGGER aldeem_purchase_number AFTER INSERT ON public.bf_documents DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
  WHEN (NEW.kind = 'purchase') EXECUTE FUNCTION aldeem_sales_private.purchase_number();

CREATE OR REPLACE FUNCTION aldeem_sales_private.purchase_number_free()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
BEGIN
  IF NEW.number IS DISTINCT FROM (CASE WHEN TG_OP = 'UPDATE' THEN OLD.number END)
    AND EXISTS (SELECT 1 FROM erp_settings_private.numbers WHERE cafe_id = NEW.cafe_id AND context = 'aldeem_purchase_invoice' AND value = NEW.number)
  THEN RAISE EXCEPTION 'رقم المستند مستخدم لفاتورة شراء أخرى اختر رقمًا آخر' USING ERRCODE = '23505'; END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION aldeem_sales_private.purchase_number_free() FROM PUBLIC, anon, authenticated, service_role;
DROP TRIGGER IF EXISTS aldeem_purchase_number_free ON public.erp_purchase_documents;
CREATE TRIGGER aldeem_purchase_number_free BEFORE INSERT OR UPDATE OF number ON public.erp_purchase_documents FOR EACH ROW
  EXECUTE FUNCTION aldeem_sales_private.purchase_number_free();

SELECT pg_temp.patch('aldeem_sales_private.document_number(uuid,uuid)'::regprocedure,
  $p$WHERE r.cafe_id = c AND r.finance_id = d AND r.kind = 'invoice' ORDER BY r.created_at LIMIT 1),$p$,
  $p$WHERE r.cafe_id = c AND r.finance_id = d AND r.kind = 'invoice' ORDER BY r.created_at LIMIT 1),
    (SELECT n.value FROM erp_settings_private.numbers n WHERE n.cafe_id = c AND n.record_id = d AND n.context = 'aldeem_purchase_invoice'),$p$);

-- F9 An Aldeem price quote is priced at the 15 rate its invoice will charge (the invoice prices every line at the fixed 15 rate): the
--    quote and each of its lines are saved at 15 whatever rate reaches the server
SELECT pg_temp.patch('public.brand_finance_save_quote(uuid,uuid,integer,jsonb)'::regprocedure,
  $p$inv:=p_payload#>'{document,invoice}';$p$,
  $p$IF EXISTS(SELECT 1 FROM public.cafes WHERE id=p_cafe_id AND slug='khayal-aldeem') AND jsonb_typeof(p_payload#>'{document,invoice}')='object' THEN
    p_payload:=jsonb_set(p_payload,'{document,invoice,vatRate}','15'::jsonb);
    IF jsonb_typeof(p_payload#>'{document,invoice,lines}')='array' THEN
      p_payload:=jsonb_set(p_payload,'{document,invoice,lines}',(SELECT coalesce(jsonb_agg(CASE WHEN jsonb_typeof(l)='object' AND l ? 'vatRate' THEN l||'{"vatRate":15}'::jsonb ELSE l END ORDER BY o),'[]'::jsonb) FROM jsonb_array_elements(p_payload#>'{document,invoice,lines}') WITH ORDINALITY x(l,o)));
    END IF;
  END IF;
  inv:=p_payload#>'{document,invoice}';$p$);

COMMIT;
