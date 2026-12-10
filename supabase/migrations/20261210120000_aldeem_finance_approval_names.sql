BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '30s';

-- Names of the records an approval request points to (accounts, parties, items, warehouses, branches, categories, employees)
-- The reviewer reads the request through brand_finance_approvals but may not read these tables directly: this returns names only
-- for identifiers that appear in requests the caller can already see (the owner, the requester or the assigned approver)
CREATE OR REPLACE FUNCTION public.brand_finance_approval_names(p_cafe_id uuid, p_ids uuid[])
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE viewer_role text; wanted uuid[]; result jsonb;
BEGIN
  viewer_role := brand_finance_private.role_for(p_cafe_id);
  IF p_ids IS NULL OR cardinality(p_ids) = 0 THEN RETURN '{}'::jsonb; END IF;
  IF cardinality(p_ids) > 200 THEN RAISE EXCEPTION 'عدد السجلات المطلوبة كبير' USING ERRCODE = '22023'; END IF;
  SELECT coalesce(array_agg(DISTINCT i), '{}') INTO wanted
  FROM unnest(p_ids) i
  WHERE EXISTS (
    SELECT 1 FROM employee_access_private.approvals a
    WHERE a.cafe_id = p_cafe_id
      AND (viewer_role = 'owner' OR a.requester_id = auth.uid() OR a.approver_id = auth.uid())
      AND a.payload::text LIKE '%' || i::text || '%'
  );
  IF cardinality(wanted) = 0 THEN RETURN '{}'::jsonb; END IF;
  SELECT coalesce(jsonb_object_agg(x.id, x.name), '{}'::jsonb) INTO result FROM (
    SELECT id, nullif(trim(coalesce(code || ' — ', '') || name), '') AS name FROM public.bf_accounts WHERE cafe_id = p_cafe_id AND id = ANY (wanted)
    UNION ALL SELECT id, name FROM public.bf_parties WHERE cafe_id = p_cafe_id AND id = ANY (wanted)
    UNION ALL SELECT id, name FROM public.bf_items WHERE cafe_id = p_cafe_id AND id = ANY (wanted)
    UNION ALL SELECT id, name FROM public.bf_warehouses WHERE cafe_id = p_cafe_id AND id = ANY (wanted)
    UNION ALL SELECT id, name FROM public.branches WHERE cafe_id = p_cafe_id AND id = ANY (wanted)
    UNION ALL SELECT id, name FROM public.erp_finance_categories WHERE cafe_id = p_cafe_id AND id = ANY (wanted)
    UNION ALL SELECT id, nullif(concat_ws(' ', payload->>'firstName', payload->>'middleName', payload->>'lastName'), '') FROM public.erp_hr_employees WHERE cafe_id = p_cafe_id AND id = ANY (wanted)
  ) x WHERE x.name IS NOT NULL;
  RETURN result;
END
$function$;

REVOKE ALL ON FUNCTION public.brand_finance_approval_names(uuid, uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.brand_finance_approval_names(uuid, uuid[]) TO authenticated;

COMMIT;
