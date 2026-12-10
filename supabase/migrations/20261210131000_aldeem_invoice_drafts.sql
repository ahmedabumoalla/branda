-- Aldeem saved invoice drafts: the drafts window lists only drafts that were not issued yet (an issued draft used to stay in the
-- list), each with its customer, author and quote, and a draft can be deleted with «حذف» on «فواتير المبيعات»
-- an employee with «إضافة» sees his own drafts, «تعديل» or «حذف» shows every open draft; an issued invoice is never deleted here
-- deleting a draft converted from a quote returns the quote to its saved status so it can be converted again
BEGIN;
SET LOCAL lock_timeout='2s';
SET LOCAL statement_timeout='30s';

CREATE OR REPLACE FUNCTION public.aldeem_invoice_drafts(p_action text, p_id uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE c uuid := aldeem_people_private.cafe(); everyone boolean; d public.bf_invoice_drafts; quote uuid;
BEGIN
  IF auth.uid() IS NULL OR p_action IS NULL OR p_action NOT IN ('list', 'delete') THEN RAISE EXCEPTION 'طلب غير صالح' USING ERRCODE = '22023'; END IF;
  IF p_action = 'list' THEN
    IF NOT (aldeem_pack_private.ticked(c, 'sales-invoices', 'create') OR aldeem_pack_private.ticked(c, 'sales-invoices', 'update') OR aldeem_pack_private.ticked(c, 'sales-invoices', 'delete')) THEN
      RAISE EXCEPTION 'لا تملك صلاحية مسودات الفواتير' USING ERRCODE = '42501';
    END IF;
    everyone := aldeem_pack_private.ticked(c, 'sales-invoices', 'update') OR aldeem_pack_private.ticked(c, 'sales-invoices', 'delete');
    RETURN coalesce((SELECT jsonb_agg(x ORDER BY x->>'updatedAt' DESC, x->>'id') FROM (
      SELECT jsonb_build_object('id', d.id, 'revision', d.revision, 'updatedAt', d.updated_at, 'createdAt', d.created_at,
        'partyId', d.payload#>>'{invoice,partyId}', 'customerName', p.name, 'note', left(d.payload#>>'{invoice,note}', 100),
        'lines', CASE WHEN jsonb_typeof(d.payload#>'{invoice,lines}') = 'array' THEN jsonb_array_length(d.payload#>'{invoice,lines}') ELSE 0 END,
        'author', coalesce(nullif(btrim(coalesce(e.first_name, '') || ' ' || coalesce(e.last_name, '')), ''), CASE WHEN d.created_by = (SELECT owner_user_id FROM public.cafes WHERE id = c) THEN 'مالك الحساب' END, ''),
        'mine', d.created_by = auth.uid(), 'quote', (SELECT q.number FROM public.bf_quotes q WHERE q.cafe_id = c AND q.invoice_draft_id = d.id LIMIT 1)) x
      FROM public.bf_invoice_drafts d
      LEFT JOIN public.bf_parties p ON p.cafe_id = d.cafe_id AND p.id::text = d.payload#>>'{invoice,partyId}'
      LEFT JOIN public.erp_hr_employees e ON e.cafe_id = d.cafe_id AND e.user_id = d.created_by
      WHERE d.cafe_id = c AND NOT EXISTS (SELECT 1 FROM public.bf_company_invoices i WHERE i.cafe_id = d.cafe_id AND i.draft_id = d.id)
        AND (everyone OR d.created_by = auth.uid())
      ORDER BY d.updated_at DESC, d.id LIMIT 200) y), '[]'::jsonb);
  END IF;
  IF NOT aldeem_pack_private.ticked(c, 'sales-invoices', 'delete') THEN RAISE EXCEPTION 'لا تملك صلاحية حذف مسودات الفواتير' USING ERRCODE = '42501'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(c::text, 60413));
  SELECT * INTO d FROM public.bf_invoice_drafts WHERE cafe_id = c AND id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'المسودة غير موجودة أو حُذفت' USING ERRCODE = '22023'; END IF;
  IF EXISTS (SELECT 1 FROM public.bf_company_invoices i WHERE i.cafe_id = c AND i.draft_id = d.id) THEN
    RAISE EXCEPTION 'صدرت فاتورة من هذه المسودة فلا تحذف ويُعالج أثرها بمرتجع المبيعات' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM public.erp_workflow_drafts x WHERE x.draft_id = d.id) OR EXISTS (SELECT 1 FROM public.erp_work_order_drafts x WHERE x.draft_id = d.id)
    OR EXISTS (SELECT 1 FROM public.erp_time_batches x WHERE x.draft_id = d.id) OR EXISTS (SELECT 1 FROM public.erp_insurance_invoices x WHERE x.cafe_id = c AND x.draft_id = d.id)
    OR EXISTS (SELECT 1 FROM public.erp_membership_renewals x WHERE x.cafe_id = c AND x.draft_id = d.id) THEN
    RAISE EXCEPTION 'المسودة مرتبطة بعملية أخرى في النظام فلا تحذف' USING ERRCODE = '22023';
  END IF;
  UPDATE public.bf_quotes SET invoice_draft_id = NULL, updated_by = auth.uid(), updated_at = clock_timestamp() WHERE cafe_id = c AND invoice_draft_id = d.id RETURNING id INTO quote;
  DELETE FROM public.bf_invoice_drafts WHERE cafe_id = c AND id = d.id;
  INSERT INTO public.audit_logs (actor_id, cafe_id, action, entity_table, entity_id, old_data, new_data)
    VALUES (auth.uid(), c, 'aldeem_invoice_draft_delete', 'bf_invoice_drafts', d.id, jsonb_build_object('partyId', d.payload#>>'{invoice,partyId}', 'createdBy', d.created_by, 'revision', d.revision), jsonb_build_object('quote', quote));
  RETURN jsonb_build_object('id', d.id, 'quote', quote);
END $$;
REVOKE ALL ON FUNCTION public.aldeem_invoice_drafts(text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.aldeem_invoice_drafts(text, uuid) TO authenticated;

COMMIT;
