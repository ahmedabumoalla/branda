BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '30s';

-- Aldeem productive families: each register reads only for the page it belongs to. A family's national ID and IBAN are read
-- only by the owner and by holders of «حسابات الأسر المنتجة», and someone who holds only «استلام منتجات الأسر» sees the receipts
-- of the warehouses where they hold view or receipt in the receipts register
CREATE FUNCTION pg_temp.patch(p_fn regprocedure, p_anchor text, p_replacement text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE d text := pg_get_functiondef(p_fn); n int := (length(d) - length(replace(d, p_anchor, ''))) / length(p_anchor);
BEGIN
  IF n <> 1 THEN RAISE EXCEPTION 'anchor in % found % times: %', p_fn, n, left(p_anchor, 90); END IF;
  EXECUTE replace(d, p_anchor, p_replacement);
END $$;

SELECT pg_temp.patch('public.aldeem_family_read(uuid, text, uuid, jsonb)'::regprocedure,
  $p$  IF p_mode = 'list' THEN
$p$,
  $p$  IF p_mode = 'list' THEN
    IF NOT aldeem_family_private.ticked(c, 'producer-accounts', 'view') THEN RAISE EXCEPTION 'هذه الصفحة ليست ضمن صلاحياتك' USING ERRCODE = '42501'; END IF;
$p$);

SELECT pg_temp.patch('public.aldeem_family_read(uuid, text, uuid, jsonb)'::regprocedure,
  $p$family_json(c, p_id, true)$p$,
  $p$family_json(c, p_id, aldeem_family_private.ticked(c, 'producer-accounts', 'view'))$p$);

SELECT pg_temp.patch('public.aldeem_family_read(uuid, text, uuid, jsonb)'::regprocedure,
  $p$  ELSIF p_mode = 'receipts' THEN
$p$,
  $p$  ELSIF p_mode = 'receipts' THEN
    IF NOT (aldeem_family_private.ticked(c, 'producer-receiving', 'view') OR aldeem_family_private.ticked(c, 'producer-accounts', 'view'))
      THEN RAISE EXCEPTION 'هذه الصفحة ليست ضمن صلاحياتك' USING ERRCODE = '42501'; END IF;
$p$);

SELECT pg_temp.patch('public.aldeem_family_read(uuid, text, uuid, jsonb)'::regprocedure,
  $p$FROM (SELECT * FROM aldeem_family_private.receipts WHERE cafe_id = c ORDER BY created_at DESC LIMIT 300) r$p$,
  $p$FROM (SELECT * FROM aldeem_family_private.receipts WHERE cafe_id = c AND (aldeem_family_private.ticked(c, 'producer-accounts', 'view')
          OR warehouse_id IN (SELECT a.warehouse_id FROM aldeem_pack_private.access a JOIN public.erp_hr_employees e ON (e.cafe_id, e.id) = (a.cafe_id, a.employee_id)
            WHERE a.cafe_id = c AND e.user_id = auth.uid() AND e.active AND a.rights && ARRAY['view', 'receipt']))
        ORDER BY created_at DESC LIMIT 300) r$p$);

SELECT pg_temp.patch('public.aldeem_family_read(uuid, text, uuid, jsonb)'::regprocedure,
  $p$  ELSIF p_mode = 'returns' THEN
$p$,
  $p$  ELSIF p_mode = 'returns' THEN
    IF NOT (aldeem_family_private.ticked(c, 'producer-returns', 'view') OR aldeem_family_private.ticked(c, 'producer-accounts', 'view'))
      THEN RAISE EXCEPTION 'هذه الصفحة ليست ضمن صلاحياتك' USING ERRCODE = '42501'; END IF;
$p$);

SELECT pg_temp.patch('public.aldeem_family_read(uuid, text, uuid, jsonb)'::regprocedure,
  $p$  ELSIF p_mode = 'sales' THEN
$p$,
  $p$  ELSIF p_mode = 'sales' THEN
    IF NOT (aldeem_family_private.ticked(c, 'producer-sales', 'view') OR aldeem_family_private.ticked(c, 'producer-accounts', 'view'))
      THEN RAISE EXCEPTION 'هذه الصفحة ليست ضمن صلاحياتك' USING ERRCODE = '42501'; END IF;
$p$);

SELECT pg_temp.patch('public.aldeem_family_read(uuid, text, uuid, jsonb)'::regprocedure,
  $p$  ELSIF p_mode = 'settlements' THEN
$p$,
  $p$  ELSIF p_mode = 'settlements' THEN
    IF NOT (aldeem_family_private.ticked(c, 'producer-settlements', 'view') OR aldeem_family_private.ticked(c, 'producer-accounts', 'view'))
      THEN RAISE EXCEPTION 'هذه الصفحة ليست ضمن صلاحياتك' USING ERRCODE = '42501'; END IF;
$p$);

COMMIT;
