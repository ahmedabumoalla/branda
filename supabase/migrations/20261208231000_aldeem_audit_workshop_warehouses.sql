-- Khayal Aldeem workshop and warehouse audit fixes (2026-12-08, the owner's integrity audit of the Aldeem account)
-- 1. A transfer or workshop request needs a cost center on both warehouses before it is created, and on the receiving one before
--    it is sent: a receiving warehouse without one refused the receipt and left the goods in transit with no way to close the order.
-- 2. The requester always sees the orders they created; a warehouse catalog opens only for someone who may build an order from it
--    (the inventory-transfers create tick, or a workshop order tick on a workshop source, with a send or request right). The list
--    stays capped at the latest 300 orders and the page says so. A small «pending» read counts the workshop orders waiting for the viewer.
-- 3. The owner overview counts the workshop requests that now run through the warehouse transfers.
-- 4. Disposal orders run through the warehouse module: a draft issue with its reason created by someone with the warehouse issue
--    right and the disposal create tick, posted only when another person with the approve right and the disposal approve tick
--    approves it (the owner may approve his own), or rejects it with a reason. The disposal page tick opens the warehouse rights.
--    Defining a warehouse item needs the inventory-products create tick.
-- 5. Item rows carry their unit so the entry forms can label quantities, and the disposal page reads only the fields it shows.
BEGIN;

CREATE FUNCTION pg_temp.patch(p_fn regprocedure, p_anchor text, p_replacement text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE d text := pg_get_functiondef(p_fn); n int := (length(d) - length(replace(d, p_anchor, ''))) / length(p_anchor);
BEGIN
  IF n <> 1 THEN RAISE EXCEPTION 'anchor in % found % times: %', p_fn, n, left(p_anchor, 90); END IF;
  EXECUTE replace(d, p_anchor, p_replacement);
END $$;

-- 1. Cost centers before an order is created and before it is sent
SELECT pg_temp.patch($p$public.aldeem_transfer_write(uuid,uuid,text,jsonb)$p$::regprocedure,
  $p$IF jsonb_typeof(p->'lines') IS DISTINCT FROM 'array'$p$,
  $p$IF EXISTS (SELECT FROM aldeem_pack_private.sites WHERE cafe_id = c AND warehouse_id IN (src, dst) AND center_id IS NULL)
      THEN RAISE EXCEPTION 'حدد مركز التكلفة للمستودعين من إعداداتهما قبل الطلب'; END IF;
    IF jsonb_typeof(p->'lines') IS DISTINCT FROM 'array'$p$);
SELECT pg_temp.patch($p$public.aldeem_transfer_write(uuid,uuid,text,jsonb)$p$::regprocedure,
  $p$THEN RAISE EXCEPTION 'لا تملك صلاحية الإرسال من هذا المستودع' USING ERRCODE = '42501'; END IF;$p$,
  $p$THEN RAISE EXCEPTION 'لا تملك صلاحية الإرسال من هذا المستودع' USING ERRCODE = '42501'; END IF;
      IF EXISTS (SELECT FROM aldeem_pack_private.sites WHERE cafe_id = c AND warehouse_id = t.target_id AND center_id IS NULL)
        THEN RAISE EXCEPTION 'حدد مركز التكلفة لمستودع الاستلام من إعداداته قبل الإرسال'; END IF;$p$);

-- 2. Own orders, the catalog for order builders only, the clear 300 cap and the pending count
SELECT pg_temp.patch($p$public.aldeem_transfer_read(uuid,text,uuid,jsonb)$p$::regprocedure,
  $p$IF NOT (owner OR 'view' = ANY (aldeem_pack_private.rights(c, p_id)) OR EXISTS (SELECT FROM aldeem_pack_private.access a$p$,
  $p$IF NOT (owner OR aldeem_pack_private.may(c, 'create', p_id) AND 'transfer' = ANY (aldeem_pack_private.rights(c, p_id)) OR aldeem_pack_private.may(c, 'create', p_id) AND EXISTS (SELECT FROM aldeem_pack_private.access a$p$);
SELECT pg_temp.patch($p$public.aldeem_transfer_read(uuid,text,uuid,jsonb)$p$::regprocedure,
  $p$AND aldeem_pack_private.may(c, 'view', x.source_id)$p$,
  $p$AND (x.created_by = auth.uid() OR aldeem_pack_private.may(c, 'view', x.source_id))$p$);
SELECT pg_temp.patch($p$public.aldeem_transfer_read(uuid,text,uuid,jsonb)$p$::regprocedure,
  $p$AND (owner OR 'view' = ANY (aldeem_pack_private.rights(c, x.source_id)) OR 'view' = ANY (aldeem_pack_private.rights(c, x.target_id)))$p$,
  $p$AND (x.created_by = auth.uid() OR owner OR 'view' = ANY (aldeem_pack_private.rights(c, x.source_id)) OR 'view' = ANY (aldeem_pack_private.rights(c, x.target_id)))$p$);
SELECT pg_temp.patch($p$public.aldeem_transfer_read(uuid,text,uuid,jsonb)$p$::regprocedure,
  $p$ORDER BY x.created_at DESC LIMIT 300) q)$p$,
  $p$ORDER BY x.created_at DESC LIMIT 300 /* the latest 300 orders: the page says so and the status filter reaches older ones */) q)$p$);
SELECT pg_temp.patch($p$public.aldeem_transfer_read(uuid,text,uuid,jsonb)$p$::regprocedure,
  $p$IF NOT FOUND OR NOT aldeem_pack_private.may(c, 'view', t.source_id) OR NOT (owner OR 'view' = ANY (aldeem_pack_private.rights(c, t.source_id)) OR 'view' = ANY (aldeem_pack_private.rights(c, t.target_id)))$p$,
  $p$IF NOT FOUND OR t.created_by IS DISTINCT FROM auth.uid() AND (NOT aldeem_pack_private.may(c, 'view', t.source_id) OR NOT (owner OR 'view' = ANY (aldeem_pack_private.rights(c, t.source_id)) OR 'view' = ANY (aldeem_pack_private.rights(c, t.target_id))))$p$);
SELECT pg_temp.patch($p$public.aldeem_transfer_read(uuid,text,uuid,jsonb)$p$::regprocedure,
  $p$ELSIF p_mode = 'alerts' THEN$p$,
  $p$ELSIF p_mode = 'pending' THEN
    -- Workshop orders waiting for this viewer: to accept, to prepare and send, or to confirm receipt at the branch
    RETURN (SELECT jsonb_build_object('prepare', count(*) FILTER (WHERE x.status IN ('requested', 'approved')), 'receive', count(*) FILTER (WHERE x.status = 'dispatched'))
      FROM aldeem_pack_private.transfers x JOIN aldeem_pack_private.sites ss ON ss.cafe_id = x.cafe_id AND ss.warehouse_id = x.source_id AND ss.kind = 'workshop'
      WHERE x.cafe_id = c AND x.status IN ('requested', 'approved', 'dispatched') AND CASE x.status
        WHEN 'requested' THEN aldeem_pack_private.may(c, 'approve', x.source_id) AND 'approve' = ANY (aldeem_pack_private.rights(c, x.source_id)) AND (owner OR x.created_by <> auth.uid())
        WHEN 'approved' THEN aldeem_pack_private.may(c, 'update', x.source_id) AND 'transfer' = ANY (aldeem_pack_private.rights(c, x.source_id))
        ELSE aldeem_pack_private.may(c, 'update', x.source_id) AND 'receipt' = ANY (aldeem_pack_private.rights(c, x.target_id)) AND (owner OR x.dispatched_by <> auth.uid()) END);

  ELSIF p_mode = 'alerts' THEN$p$);

-- 3. The owner overview counts workshop requests made through the warehouse transfers
SELECT pg_temp.patch($p$public.aldeem_overview_read(uuid,date,date,uuid,text)$p$::regprocedure,
  $p$FROM aldeem_workflow_private.workshop_orders WHERE cafe_id=c AND created_at>=d0 AND created_at<d1 AND (b IS NULL OR branch_id=b))$p$,
  $p$FROM aldeem_workflow_private.workshop_orders WHERE cafe_id=c AND created_at>=d0 AND created_at<d1 AND (b IS NULL OR branch_id=b)
   UNION ALL SELECT x.id,x.number,x.status,ts.branch_id,x.created_at,NULL::timestamptz FROM aldeem_pack_private.transfers x
    JOIN aldeem_pack_private.sites ss ON ss.cafe_id=x.cafe_id AND ss.warehouse_id=x.source_id AND ss.kind='workshop'
    LEFT JOIN aldeem_pack_private.sites ts ON ts.cafe_id=x.cafe_id AND ts.warehouse_id=x.target_id
    WHERE x.cafe_id=c AND x.created_at>=d0 AND x.created_at<d1 AND (b IS NULL OR ts.branch_id=b))$p$);
SELECT pg_temp.patch($p$public.aldeem_overview_read(uuid,date,date,uuid,text)$p$::regprocedure,
  $p$AND status IN('requested','preparing','prepared','out_for_delivery') AND (b IS NULL OR branch_id=b)),$p$,
  $p$AND status IN('requested','preparing','prepared','out_for_delivery') AND (b IS NULL OR branch_id=b))
    +(SELECT count(*) FROM aldeem_pack_private.transfers x JOIN aldeem_pack_private.sites ss ON ss.cafe_id=x.cafe_id AND ss.warehouse_id=x.source_id AND ss.kind='workshop'
      LEFT JOIN aldeem_pack_private.sites ts ON ts.cafe_id=x.cafe_id AND ts.warehouse_id=x.target_id
      WHERE x.cafe_id=c AND x.status IN('requested','approved','dispatched') AND (b IS NULL OR ts.branch_id=b)),$p$);

-- 4. Disposal orders and the item definition tick
SELECT pg_temp.patch($p$public.aldeem_pack_write(uuid,uuid,text,jsonb)$p$::regprocedure,
  $p$when 'approve' then 'approve' when 'cancel_count' then 'approve' end;$p$,
  $p$when 'approve' then 'approve' when 'cancel_count' then 'approve' when 'disposal' then 'issue' when 'approve_disposal' then 'approve' when 'reject_disposal' then 'approve' end;$p$);
SELECT pg_temp.patch($p$public.aldeem_pack_write(uuid,uuid,text,jsonb)$p$::regprocedure,
  $p$elsif p_action='item' then$p$,
  $p$elsif p_action='item' then
    if not ('owner'=any(perm)) and not aldeem_people_private.section_allowed(c,array['inventory-products'],array['create']) then raise exception 'تعريف الأصناف ليس ضمن صلاحياتك' using errcode='42501'; end if;$p$);
SELECT pg_temp.patch($p$public.aldeem_pack_write(uuid,uuid,text,jsonb)$p$::regprocedure,
  $p$elsif p_action in ('approve','cancel_count') then$p$,
  $p$elsif p_action='disposal' then
    -- A draft issue with its reason: the stock leaves only when another person approves it
    if not aldeem_people_private.section_allowed(c,array['inventory-disposal-orders'],array['create']) then raise exception 'إنشاء أوامر الإتلاف ليس ضمن صلاحياتك' using errcode='42501'; end if;
    qty:=(p->>'quantity')::numeric; edate:=(p->>'date')::date; note:=btrim(coalesce(p->>'reason',''));
    if qty is null or qty<=0 or qty>1000000 or round(qty,3)<>qty or edate is null then raise exception 'راجع الكمية والتاريخ'; end if;
    if length(note) not between 5 and 1000 then raise exception 'اكتب سبب الإتلاف بخمسة أحرف على الأقل'; end if;
    perform erp_inventory_private.assert_open(c,edate);
    if edate>(now() at time zone 'Asia/Riyadh')::date then raise exception 'اختر تاريخ اليوم أو تاريخًا سابقًا'; end if;
    if site.center_id is null then raise exception 'حدد مركز التكلفة في إعدادات المستودع'; end if;
    if not exists(select from aldeem_pack_private.products where cafe_id=c and warehouse_id=w and item_id=i) then raise exception 'الصنف غير مرتبط بالمستودع'; end if;
    offset_id:=nullif(p->>'account','')::uuid;
    if not exists(select from public.bf_accounts a where a.cafe_id=c and a.id=offset_id and a.active and not a.is_group and not a.frozen and a.deleted_at is null and a.kind='expense')
      then raise exception 'اختر حساب مصروف الإتلاف'; end if;
    select coalesce((select quantity from public.bf_stock where cafe_id=c and warehouse_id=w and item_id=i),0) into counted;
    if qty>counted then raise exception 'الكمية المطلوبة تتجاوز المتوفر'; end if;
    insert into public.erp_inventory_documents(id,cafe_id,code,kind,status,warehouse_id,effective_on,payload,created_by)
      values(d,c,'DS-'||d::text,'issue','draft',w,edate,jsonb_build_object('note',note,'accountId',offset_id,'packaging','disposal','purpose','disposal','costCenterId',site.center_id),auth.uid());
    insert into public.erp_inventory_lines(cafe_id,document_id,item_id,quantity,unit_name,unit_cost,position)
      select c,d,i,qty,unit,coalesce((select average_cost from public.bf_stock where cafe_id=c and warehouse_id=w and item_id=i),0),1 from public.bf_items where cafe_id=c and id=i and active;
    if not found then raise exception 'الصنف غير نشط'; end if;
    insert into aldeem_pack_private.postings(cafe_id,doc_id,warehouse_id,item_id,operation,center_id,offset_id,expected_moves)
      values(c,d,w,i,'issue',site.center_id,offset_id,(select count(*) from public.bf_movements where cafe_id=c and warehouse_id=w and item_id=i));
    result:=d;
  elsif p_action in ('approve_disposal','reject_disposal') then
    if not aldeem_people_private.section_allowed(c,array['inventory-disposal-orders'],array['approve']) then raise exception 'اعتماد أوامر الإتلاف ليس ضمن صلاحياتك' using errcode='42501'; end if;
    d:=nullif(p->>'document','')::uuid;
    if not exists(select from aldeem_pack_private.postings x join public.erp_inventory_documents doc on (doc.cafe_id,doc.id)=(x.cafe_id,x.doc_id)
        where x.cafe_id=c and x.warehouse_id=w and x.doc_id=d and x.operation='issue' and x.finance_id is null and doc.status='draft' and doc.payload->>'purpose'='disposal')
      then raise exception 'أمر الإتلاف غير متاح أو معالج مسبقًا'; end if;
    if p_action='approve_disposal' then
      if not ('owner'=any(perm)) and exists(select from public.erp_inventory_documents where cafe_id=c and id=d and created_by=auth.uid()) then raise exception 'يعتمد الإتلاف موظف غير الذي سجله' using errcode='42501'; end if;
      perform aldeem_pack_private.apply_post(c,d);
    else
      if length(btrim(coalesce(p->>'reason',''))) not between 3 and 500 then raise exception 'اكتب سبب رفض الإتلاف'; end if;
      update public.erp_inventory_documents set status='cancelled',payload=payload||jsonb_build_object('rejectReason',btrim(p->>'reason'),'rejectedBy',auth.uid()),revision=revision+1
        where cafe_id=c and id=d and status='draft';
    end if;
    result:=d;
  elsif p_action in ('approve','cancel_count') then$p$);

-- A disposal employee sees the warehouses given to him: the disposal page tick opens the warehouse rights like the other stock pages
SELECT pg_temp.patch($p$aldeem_pack_private.rights(uuid,uuid)$p$::regprocedure,
  $p$'producer-receiving', 'producer-returns')) THEN RETURN '{}'; END IF;$p$,
  $p$'producer-receiving', 'producer-returns', 'inventory-disposal-orders')) THEN RETURN '{}'; END IF;$p$);

-- 5. Units on item rows and the lean disposal list
SELECT pg_temp.patch($p$public.aldeem_pack_read(uuid,text,uuid)$p$::regprocedure,
  $p$'unit',i.unit,'quantity',coalesce(st.quantity,0)$p$,
  $p$'unit',coalesce(nullif(btrim(i.unit),''),(select u.name from public.bf_item_units u where u.cafe_id=c and u.id=i.unit_id),'وحدة'),'quantity',coalesce(st.quantity,0)$p$);
SELECT pg_temp.patch($p$public.aldeem_pack_read(uuid,text,uuid)$p$::regprocedure,
  $p$elsif p_mode in ('stock','report') and (p_mode='stock' or 'report'=any(perm)) then$p$,
  $p$elsif p_mode='disposals' and aldeem_people_private.section_allowed(c,array['inventory-disposal-orders'],array['view','create','approve']) then
    -- The disposal page reads only what its table shows, newest first, at most 200 orders of the warehouse
    return coalesce((select jsonb_agg(q.obj order by q.created_at desc) from (
      select jsonb_build_object('id',doc.id,'number',doc.number,'date',doc.effective_on,'status',doc.status,'item',i.name,'unit',coalesce(nullif(btrim(l.unit_name),''),i.unit),
        'quantity',l.quantity,'value',case when doc.status='posted' then coalesce((select sum(j.debit) from public.bf_journal j where j.cafe_id=c and j.document_id=p.finance_id),0) else round(l.quantity*l.unit_cost,2) end,
        'reason',doc.payload->>'note','rejectReason',doc.payload->>'rejectReason','createdBy',aldeem_pack_private.person(c,doc.created_by),'mine',doc.created_by=auth.uid(),
        'decidedBy',case when doc.status='posted' then aldeem_pack_private.person(c,f.created_by) when doc.status='cancelled' then aldeem_pack_private.person(c,nullif(doc.payload->>'rejectedBy','')::uuid) end) obj,doc.created_at
      from aldeem_pack_private.postings p join public.erp_inventory_documents doc on (doc.cafe_id,doc.id)=(p.cafe_id,p.doc_id)
      join public.erp_inventory_lines l on (l.cafe_id,l.document_id)=(c,p.doc_id) join public.bf_items i on (i.cafe_id,i.id)=(c,l.item_id)
      left join public.bf_documents f on (f.cafe_id,f.id)=(c,p.finance_id)
      where p.cafe_id=c and p.warehouse_id=w and p.operation='issue' and doc.payload->>'purpose'='disposal'
      order by doc.created_at desc limit 200) q),'[]');
  elsif p_mode in ('stock','report') and (p_mode='stock' or 'report'=any(perm)) then$p$);
SELECT pg_temp.patch($p$public.aldeem_movement_options(uuid,uuid,text,text,text)$p$::regprocedure,
  $p$'quantity',coalesce(b.quantity,0),'price',case$p$,
  $p$'unit',coalesce(nullif(btrim(i.unit),''),(select u.name from public.bf_item_units u where u.cafe_id=i.cafe_id and u.id=i.unit_id)),'quantity',coalesce(b.quantity,0),'price',case$p$);

COMMIT;
