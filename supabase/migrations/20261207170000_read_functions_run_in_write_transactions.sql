-- User report 2026-12-07 (خيال الديم): staff screens failed with «تعذر تأكيد بيانات الأصل» because read functions marked STABLE
-- take row locks or write audit rows, and the API runs STABLE functions in a read-only transaction
-- («cannot execute SELECT FOR SHARE in a read-only transaction»). Every public read function that fails that way for an
-- Aldeem employee is marked VOLATILE, so the API runs it in a normal transaction. Bodies and permissions are unchanged.
-- Functions referenced by row security policies are left as they are
DO $t$
DECLARE uid uuid; sid uuid; f record; args text; a text; i int; failed text[] := '{}'; fn text;
  cafe constant text := '''d027657c-c109-4b4f-9c89-53f8f652c28c''::uuid';
BEGIN
  SELECT id INTO uid FROM auth.users WHERE lower(email) = 'ragda2026@gmail.com';
  SELECT id INTO sid FROM auth.sessions WHERE user_id = uid ORDER BY coalesce(refreshed_at, updated_at, created_at) DESC LIMIT 1;
  FOR f IN
    SELECT p.oid, p.proname, p.pronargs, p.proargtypes, coalesce(p.proargnames, '{}') argnames
    FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace
    WHERE ns.nspname = 'public' AND p.prokind = 'f' AND p.provolatile = 's'
      AND has_function_privilege('authenticated', p.oid, 'EXECUTE') AND p.prorettype <> 'trigger'::regtype
      AND NOT EXISTS (SELECT 1 FROM pg_policies pol WHERE coalesce(pol.qual, '') || coalesce(pol.with_check, '') LIKE '%' || p.proname || '(%')
  LOOP
    args := '';
    FOR i IN 0 .. f.pronargs - 1 LOOP
      a := CASE format_type(f.proargtypes[i], NULL)
        WHEN 'uuid' THEN CASE WHEN coalesce(f.argnames[i + 1], '') ~ 'cafe' THEN cafe ELSE 'NULL::uuid' END
        WHEN 'text' THEN CASE WHEN coalesce(f.argnames[i + 1], '') ~ 'slug' THEN '''khayal-aldeem''' WHEN coalesce(f.argnames[i + 1], '') ~ '(mode|kind|module|section)' THEN 'NULL::text' ELSE '''''' END
        WHEN 'integer' THEN '0' WHEN 'bigint' THEN '0' WHEN 'numeric' THEN '0' WHEN 'boolean' THEN 'false'
        WHEN 'jsonb' THEN '''{}''::jsonb' WHEN 'json' THEN '''{}''::json' WHEN 'uuid[]' THEN '''{}''::uuid[]' WHEN 'text[]' THEN '''{}''::text[]'
        WHEN 'date' THEN 'current_date' ELSE 'NULL::' || format_type(f.proargtypes[i], NULL) END;
      args := args || CASE WHEN i > 0 THEN ', ' ELSE '' END || a;
    END LOOP;
    BEGIN
      PERFORM set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated', 'session_id', sid)::text, true);
      PERFORM set_config('role', 'authenticated', true);
      PERFORM set_config('transaction_read_only', 'on', true);
      EXECUTE format('SELECT public.%I(%s)', f.proname, args);
      RAISE EXCEPTION USING ERRCODE = 'P0099';
    EXCEPTION WHEN read_only_sql_transaction THEN failed := failed || f.oid::regprocedure::text;
      WHEN others THEN NULL;
    END;
  END LOOP;
  FOREACH fn IN ARRAY failed LOOP EXECUTE format('ALTER FUNCTION %s VOLATILE', fn); END LOOP;
  RAISE NOTICE 'marked % functions volatile', coalesce(array_length(failed, 1), 0);
END $t$;
