-- Khayal Aldeem report exports: the disposal orders, the transfer orders, one account's ledger and the customer search can be
-- read page by page, so their Excel and print exports hold every row the screen's filters match instead of the first page only.
-- Functions only: no table, trigger or index changes. Every gate stays inside the original readers: the page tick, the
-- warehouse right and the owner path are unchanged. A call without an offset reads exactly what it read before.
-- Each patch must find its anchor exactly once, or the whole migration stops and nothing changes.

BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

CREATE FUNCTION pg_temp.patch(p_fn regprocedure, p_anchor text, p_replacement text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE d text := pg_get_functiondef(p_fn); n int := (length(d) - length(replace(d, p_anchor, ''))) / length(p_anchor);
BEGIN
  IF n <> 1 THEN RAISE EXCEPTION 'anchor in % found % times: %', p_fn, n, left(p_anchor, 90); END IF;
  EXECUTE replace(d, p_anchor, p_replacement);
END $$;

-- 1. The offset of the page readers below comes from a transaction-local setting that only they write; empty means 0
CREATE FUNCTION aldeem_people_private.page_offset() RETURNS integer LANGUAGE sql STABLE SET search_path TO '' AS $$
  SELECT CASE WHEN coalesce(current_setting('aldeem.page_offset', true), '') ~ '^[0-9]{1,7}$'
    THEN least(current_setting('aldeem.page_offset', true)::integer, 1000000) ELSE 0 END
$$;
REVOKE ALL ON FUNCTION aldeem_people_private.page_offset() FROM PUBLIC, anon, authenticated, service_role;
-- The page size, for the customer search only: the given default unless the page reader asked for up to 500 rows
CREATE FUNCTION aldeem_people_private.page_size(p_default integer) RETURNS integer LANGUAGE sql STABLE SET search_path TO '' AS $$
  SELECT CASE WHEN coalesce(current_setting('aldeem.page_size', true), '') ~ '^[0-9]{1,3}$'
    THEN least(greatest(current_setting('aldeem.page_size', true)::integer, 1), 500) ELSE p_default END
$$;
REVOKE ALL ON FUNCTION aldeem_people_private.page_size(integer) FROM PUBLIC, anon, authenticated, service_role;

-- Disposal orders

SELECT pg_temp.patch($p$public.aldeem_pack_read(uuid,text,uuid)$p$::regprocedure,
  $p$order by doc.created_at desc limit 200) q),'[]');$p$,
  $p$order by doc.created_at desc, doc.id desc, l.id desc limit 200 offset aldeem_people_private.page_offset()) q),'[]');$p$);

-- The page reader: same arguments plus the offset, for the disposal list only; aldeem_pack_read keeps every check
CREATE FUNCTION public.aldeem_pack_read_page(p_cafe uuid, p_mode text, p_warehouse uuid, p_offset integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path TO '' AS $$
DECLARE answer jsonb;
BEGIN
  IF p_mode IS DISTINCT FROM 'disposals' THEN RAISE EXCEPTION 'هذه القراءة غير متاحة' USING ERRCODE = '22023'; END IF;
  IF p_offset IS NULL OR p_offset < 0 OR p_offset > 1000000 THEN RAISE EXCEPTION 'صفحة غير صالحة' USING ERRCODE = '22023'; END IF;
  PERFORM set_config('aldeem.page_offset', p_offset::text, true);
  answer := public.aldeem_pack_read(p_cafe, p_mode, p_warehouse);
  PERFORM set_config('aldeem.page_offset', '', true);
  RETURN answer;
END $$;
REVOKE ALL ON FUNCTION public.aldeem_pack_read_page(uuid, text, uuid, integer) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.aldeem_pack_read_page(uuid, text, uuid, integer) TO authenticated;

-- 2. Transfer orders: an optional numeric "offset" in the filter skips the orders already read; anything else reads from the start
SELECT pg_temp.patch($p$public.aldeem_transfer_read(uuid,text,uuid,jsonb)$p$::regprocedure,
  $p$ORDER BY x.created_at DESC LIMIT 300 /* the latest 300 orders: the page says so and the status filter reaches older ones */) q)$p$,
  $p$ORDER BY x.created_at DESC, x.id DESC LIMIT 300 OFFSET CASE WHEN coalesce(p_filter->>'offset', '') ~ '^[0-9]{1,7}$' THEN least((p_filter->>'offset')::integer, 1000000) ELSE 0 END
        /* the latest 300 orders: the page says so and the status filter reaches older ones; report exports page with the offset */) q)$p$);

-- 3. One account's ledger: the running balance is computed over every line before the page is cut, so each page keeps it
SELECT pg_temp.patch($p$public.aldeem_chart_read(text,uuid)$p$::regprocedure,
  $p$ORDER BY l.at DESC, l.id DESC LIMIT 300) q)$p$,
  $p$ORDER BY l.at DESC, l.id DESC LIMIT 300 OFFSET aldeem_people_private.page_offset()) q)$p$);

-- The page reader for the ledger only; aldeem_chart_read keeps the accounting read check
CREATE FUNCTION public.aldeem_chart_read_page(p_account uuid, p_offset integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path TO '' AS $$
DECLARE answer jsonb;
BEGIN
  IF p_offset IS NULL OR p_offset < 0 OR p_offset > 1000000 THEN RAISE EXCEPTION 'صفحة غير صالحة' USING ERRCODE = '22023'; END IF;
  PERFORM set_config('aldeem.page_offset', p_offset::text, true);
  answer := public.aldeem_chart_read('ledger', p_account);
  PERFORM set_config('aldeem.page_offset', '', true);
  RETURN answer;
END $$;
REVOKE ALL ON FUNCTION public.aldeem_chart_read_page(uuid, integer) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.aldeem_chart_read_page(uuid, integer) TO authenticated;

-- 4. The customer search: same matching and order; a lookup by ids is never paged
SELECT pg_temp.patch($p$public.aldeem_customer_lookup(uuid,text,uuid[])$p$::regprocedure,
  $p$ORDER BY p.name,p.id LIMIT CASE WHEN coalesce(cardinality(p_ids),0)>0 THEN cardinality(p_ids) ELSE 20 END$p$,
  $p$ORDER BY p.name,p.id LIMIT CASE WHEN coalesce(cardinality(p_ids),0)>0 THEN cardinality(p_ids) ELSE aldeem_people_private.page_size(20) END
 OFFSET CASE WHEN coalesce(cardinality(p_ids),0)>0 THEN 0 ELSE aldeem_people_private.page_offset() END$p$);

-- The page reader for the customer search: 500 customers a page; aldeem_customer_lookup keeps the section check
CREATE FUNCTION public.aldeem_customer_lookup_page(p_cafe_id uuid, p_query text, p_offset integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path TO '' AS $$
DECLARE answer jsonb;
BEGIN
  IF p_offset IS NULL OR p_offset < 0 OR p_offset > 1000000 THEN RAISE EXCEPTION 'صفحة غير صالحة' USING ERRCODE = '22023'; END IF;
  PERFORM set_config('aldeem.page_offset', p_offset::text, true), set_config('aldeem.page_size', '500', true);
  answer := public.aldeem_customer_lookup(p_cafe_id, coalesce(p_query, ''), '{}'::uuid[]);
  PERFORM set_config('aldeem.page_offset', '', true), set_config('aldeem.page_size', '', true);
  RETURN answer;
END $$;
REVOKE ALL ON FUNCTION public.aldeem_customer_lookup_page(uuid, text, integer) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.aldeem_customer_lookup_page(uuid, text, integer) TO authenticated;

NOTIFY pgrst, 'reload schema';

COMMIT;
