-- This module adds warehouse metadata and permissions; stock, valuation, inventory
-- documents and accounting entries remain in the original ERP tables.
create schema aldeem_pack_private;
revoke all on schema aldeem_pack_private from public, anon, authenticated, service_role;

create table aldeem_pack_private.sites (
  cafe_id uuid not null, warehouse_id uuid not null, primary_site boolean not null default false,
  address text not null default '' check(length(address)<=300),
  lat numeric check(lat between -90 and 90), lng numeric check(lng between -180 and 180),
  center_id uuid, revision int not null default 1, check ((lat is null)=(lng is null)),
  primary key(cafe_id,warehouse_id),
  foreign key(cafe_id,warehouse_id) references public.bf_warehouses(cafe_id,id),
  foreign key(cafe_id,center_id) references public.erp_cost_centers(cafe_id,id)
);
create unique index on aldeem_pack_private.sites(cafe_id) where primary_site;
create table aldeem_pack_private.access (
  cafe_id uuid not null, warehouse_id uuid not null, employee_id uuid not null,
  rights text[] not null check(rights <@ array['view','receipt','issue','count','approve','report','items']),
  primary key(cafe_id,warehouse_id,employee_id),
  foreign key(cafe_id,warehouse_id) references aldeem_pack_private.sites,
  foreign key(cafe_id,employee_id) references public.erp_hr_employees(cafe_id,id)
);
create table aldeem_pack_private.products (
  cafe_id uuid not null,warehouse_id uuid not null,item_id uuid not null,
  serial bigint generated always as identity, supplier_id uuid, minimum numeric(16,3) not null check(minimum between 0 and 1000000), low_since timestamptz, revision int not null default 1,
  notes text not null default '' check(length(notes)<=1000), primary key(cafe_id,warehouse_id,item_id),
  foreign key(cafe_id,warehouse_id) references aldeem_pack_private.sites,
  foreign key(cafe_id,item_id) references public.bf_items(cafe_id,id),
  foreign key(cafe_id,supplier_id) references public.bf_parties(cafe_id,id)
);
create table aldeem_pack_private.postings (
  cafe_id uuid not null, doc_id uuid not null, warehouse_id uuid not null, item_id uuid not null,
  operation text not null check(operation in ('opening','receipt','issue','count')),
  center_id uuid not null, offset_id uuid not null, expected_moves bigint, finance_id uuid, posting_transaction bigint,
  primary key(cafe_id,doc_id), unique(cafe_id,finance_id),
  foreign key(cafe_id,doc_id) references public.erp_inventory_documents(cafe_id,id),
  foreign key(cafe_id,warehouse_id,item_id) references aldeem_pack_private.products,
  foreign key(cafe_id,center_id) references public.erp_cost_centers(cafe_id,id),
  foreign key(cafe_id,offset_id) references public.bf_accounts(cafe_id,id),
  foreign key(cafe_id,finance_id) references public.bf_documents(cafe_id,id)
);
create unique index on aldeem_pack_private.postings(cafe_id,warehouse_id,item_id) where operation='opening';
create index on aldeem_pack_private.postings(cafe_id,warehouse_id,posting_transaction) where posting_transaction is not null;
create table aldeem_pack_private.requests(
  cafe_id uuid not null, request_id uuid not null, actor uuid not null, command jsonb not null, result uuid not null,
  primary key(cafe_id,request_id)
);

create function aldeem_pack_private.rights(c uuid,w uuid) returns text[] language plpgsql set search_path='' as $$
begin
  if auth.uid() is null or not exists(select from public.cafes where id=c and slug='khayal-aldeem' and deleted_at is null)
    then raise exception 'هذه المساحة خاصة بحساب الديم' using errcode='42501'; end if;
  if brand_finance_private.role_for(c)='owner' then return array['owner','view','receipt','issue','count','approve','report','items']; end if;
  return coalesce((select a.rights from aldeem_pack_private.access a join public.erp_hr_employees e
    on (e.cafe_id,e.id)=(a.cafe_id,a.employee_id) where a.cafe_id=c and a.warehouse_id=w and e.active and e.user_id=auth.uid()),'{}');
end $$;

-- Alternate stock posting routes cannot move this warehouse's stock outside
-- its permission and counting workflow. Legacy warehouses take the fast exit.
create function aldeem_pack_private.guard_movement() returns trigger language plpgsql security definer set search_path='' as $$
begin
  if exists(select from aldeem_pack_private.sites where (cafe_id,warehouse_id)=(new.cafe_id,new.warehouse_id))
    and not exists(select from aldeem_pack_private.postings where (cafe_id,warehouse_id,item_id,finance_id)=(new.cafe_id,new.warehouse_id,new.item_id,new.document_id) and posting_transaction=txid_current_if_assigned())
    then raise exception 'سجل حركة هذا المستودع من مستودعات الديم'; end if;
  return new;
end $$;
create trigger aldeem_pack_movement before insert on public.bf_movements for each row execute function aldeem_pack_private.guard_movement();

create function aldeem_pack_private.check_minimum(c uuid,w uuid,i uuid) returns void language plpgsql set search_path='' as $$
declare p aldeem_pack_private.products; qty numeric; label text;
begin
  select * into strict p from aldeem_pack_private.products where cafe_id=c and warehouse_id=w and item_id=i for update;
  select coalesce((select quantity from public.bf_stock where cafe_id=c and warehouse_id=w and item_id=i),0) into qty;
  if p.minimum>0 and qty<=p.minimum and p.low_since is null then
    update aldeem_pack_private.products set low_since=now() where cafe_id=c and warehouse_id=w and item_id=i;
    select b.name||' · '||a.name into label from public.bf_warehouses b join public.bf_items a on a.cafe_id=b.cafe_id where b.cafe_id=c and b.id=w and a.id=i;
    perform public.internal_notify_cafe(c,'تنبيه إعادة طلب الكرتون',label||' · المتوفر '||qty||' · الحد الأدنى '||p.minimum,'warehouse_reorder',jsonb_build_object('warehouse',w,'item',i));
  elsif (p.minimum=0 or qty>p.minimum) and p.low_since is not null then
    update aldeem_pack_private.products set low_since=null where cafe_id=c and warehouse_id=w and item_id=i;
  end if;
end $$;

create function aldeem_pack_private.apply_post(c uuid,d uuid) returns void language plpgsql set search_path='' as $$
declare
  p aldeem_pack_private.postings; doc public.erp_inventory_documents; line public.erp_inventory_lines;
  fid uuid:=gen_random_uuid(); inventory uuid; qty numeric; delta numeric; valuation numeric; cost numeric;
begin
  select * into strict p from aldeem_pack_private.postings where cafe_id=c and doc_id=d for update;
  select * into strict doc from public.erp_inventory_documents where cafe_id=c and id=d for update;
  if doc.status not in ('draft','counted') or p.finance_id is not null then raise exception 'تمت معالجة المستند'; end if;
  perform erp_inventory_private.assert_open(c,doc.effective_on);
  perform erp_inventory_private.assert_open(c,current_date);
  select * into strict line from public.erp_inventory_lines where cafe_id=c and document_id=d;
  select id into strict inventory from public.bf_accounts where cafe_id=c and code='010203002' and kind='inventory' and active and not frozen and not is_group and deleted_at is null;
  if not exists(select from public.bf_accounts where cafe_id=c and id=p.offset_id and active and not frozen and not is_group and deleted_at is null)
    or not exists(select from public.erp_cost_centers where cafe_id=c and id=p.center_id and active and not is_group)
    then raise exception 'راجع الحساب ومركز التكلفة النشطين'; end if;
  select quantity,average_cost into qty,cost from public.bf_stock where cafe_id=c and warehouse_id=p.warehouse_id and item_id=p.item_id for update;
  qty:=coalesce(qty,0); cost:=coalesce(cost,0);
  if exists(select from public.erp_inventory_documents x join aldeem_pack_private.postings y on y.cafe_id=x.cafe_id and y.doc_id=x.id
    where y.cafe_id=c and y.warehouse_id=p.warehouse_id and y.item_id=p.item_id and x.status='posted' and x.effective_on>doc.effective_on)
    then raise exception 'يوجد ترحيل أحدث لهذا الصنف اختر تاريخًا لاحقًا'; end if;
  if p.operation='opening' and exists(select from public.bf_movements where cafe_id=c and warehouse_id=p.warehouse_id and item_id=p.item_id)
    then raise exception 'الرصيد الافتتاحي يسبق أول حركة'; end if;
  if p.operation='count' then
    if qty<>line.expected_quantity or p.expected_moves<>(select count(*) from public.bf_movements where cafe_id=c and warehouse_id=p.warehouse_id and item_id=p.item_id)
      then raise exception 'تغير المخزون بعد العد أعد تسجيل الجرد'; end if;
    delta:=line.counted_quantity-qty;
  else delta:=line.quantity*case when p.operation='issue' then -1 else 1 end;
  end if;
  if delta+qty<0 then raise exception 'الكمية المطلوبة تتجاوز المتوفر'; end if;
  if delta<>0 then
    insert into public.bf_documents(id,cafe_id,kind,warehouse_id,party_id,note,created_by,created_at)
    values(fid,c,'stock_adjust',p.warehouse_id,doc.party_id,coalesce(doc.payload->>'note',''),auth.uid(),
      case when doc.effective_on=(now() at time zone 'Asia/Riyadh')::date then now() else doc.effective_on::timestamp at time zone 'Asia/Riyadh' end);
    update aldeem_pack_private.postings set finance_id=fid,posting_transaction=txid_current() where cafe_id=c and doc_id=d;
    valuation:=brand_finance_private.stock_move(c,fid,p.item_id,p.warehouse_id,delta,case when delta>0 then line.unit_cost else cost end);
    update aldeem_pack_private.postings set posting_transaction=null where cafe_id=c and doc_id=d;
    if valuation>0 then
      perform brand_finance_private.line(c,fid,inventory,case when delta>0 then valuation else 0 end,case when delta<0 then valuation else 0 end);
      perform brand_finance_private.line(c,fid,p.offset_id,case when delta<0 then valuation else 0 end,case when delta>0 then valuation else 0 end,doc.party_id);
    end if;
  else fid:=null;
  end if;
  update public.erp_inventory_documents set status='posted',finance_document_id=fid,posted_at=now(),revision=revision+1 where cafe_id=c and id=d;
  perform aldeem_pack_private.check_minimum(c,p.warehouse_id,p.item_id);
end $$;


create function public.aldeem_pack_write(p_cafe uuid, p_request uuid, p_action text, p jsonb)
returns uuid language plpgsql security definer set search_path='' as $$
declare
  c uuid:=p_cafe; w uuid:=nullif(p->>'warehouse','')::uuid; i uuid:=nullif(p->>'item','')::uuid;
  perm text[]; need text; done aldeem_pack_private.requests; result uuid; site aldeem_pack_private.sites;
  emp uuid; grants text[]; existing text[]; supplier uuid:=nullif(p->>'supplier','')::uuid;
  qty numeric; price numeric; counted numeric; code text; edate date; offset_id uuid; center uuid;
  d uuid:=gen_random_uuid(); title text:=btrim(p->>'name'); note text:=coalesce(p->>'notes','');
begin
  if p_request is null or jsonb_typeof(p) is distinct from 'object' or octet_length(p::text)>10000 then raise exception 'طلب غير صالح'; end if;
  perform pg_advisory_xact_lock(hashtextextended(c::text,60412));
  perm:=aldeem_pack_private.rights(c,w);
  need:=case p_action when 'warehouse' then 'owner' when 'permissions' then 'owner' when 'opening' then 'owner'
    when 'item' then 'items' when 'supplier' then 'items' when 'receipt' then 'receipt' when 'issue' then 'issue' when 'count' then 'count' when 'approve' then 'approve' when 'cancel_count' then 'approve' end;
  if need is null or not (need=any(perm)) then raise exception 'لا تملك صلاحية هذا الإجراء' using errcode='42501'; end if;
  select * into done from aldeem_pack_private.requests where cafe_id=c and request_id=p_request;
  if found then
    if done.actor<>auth.uid() or done.command<>jsonb_build_array(p_action,p) then raise exception 'رقم الطلب مستخدم'; end if;
    return done.result;
  end if;
  if w is not null then select * into strict site from aldeem_pack_private.sites where cafe_id=c and warehouse_id=w; end if;
  if w is null and p_action<>'warehouse' then raise exception 'اختر المستودع'; end if;
  if p_action='warehouse' then
    center:=nullif(p->>'center','')::uuid;
    if title is null or length(title) not between 1 and 100 or (center is not null and not exists(select from public.erp_cost_centers where cafe_id=c and id=center and active and not is_group)) then raise exception 'راجع اسم المستودع ومركز التكلفة'; end if;
    if w is null then
      insert into public.bf_warehouses(cafe_id,name,inventory_payload) values(c,title,'{"permissions":{"read":{"mode":"employees","ids":[]},"write":{"mode":"employees","ids":[]},"edit":{"mode":"employees","ids":[]}}}') returning id into w;
      insert into aldeem_pack_private.sites(cafe_id,warehouse_id) values(c,w);
    elsif site.revision is distinct from (p->>'revision')::int then raise exception 'اختلفت بيانات المستودع أعد فتح الإعدادات';
    else update public.bf_warehouses set name=title,inventory_revision=inventory_revision+1 where cafe_id=c and id=w;
    end if;
    update aldeem_pack_private.sites set address=btrim(coalesce(p->>'address','')),lat=nullif(p->>'lat','')::numeric,lng=nullif(p->>'lng','')::numeric,center_id=center,revision=revision+1 where cafe_id=c and warehouse_id=w;
    result:=w;
  elsif p_action='permissions' then
    emp:=(p->>'employee')::uuid;
    if not exists(select from public.erp_hr_employees e join public.bf_staff s on (s.cafe_id,s.user_id)=(e.cafe_id,e.user_id)
      where e.cafe_id=c and e.id=emp and e.active and s.active) then raise exception 'اختر موظفًا نشطًا مرتبطًا بحساب دخول مالي'; end if;
    select coalesce(array_agg(x order by x),'{}') into grants from jsonb_array_elements_text(p->'rights') x;
    select rights into existing from aldeem_pack_private.access where cafe_id=c and warehouse_id=w and employee_id=emp;
    if to_jsonb(coalesce(existing,'{}')) is distinct from p->'previous' then raise exception 'تغيرت الصلاحيات أعد تحميلها'; end if;
    if cardinality(grants)>0 and not ('view'=any(grants)) then raise exception 'فعّل الاطلاع للمستخدم'; end if;
    insert into aldeem_pack_private.access values(c,w,emp,grants) on conflict(cafe_id,warehouse_id,employee_id) do update set rights=excluded.rights;
    result:=emp;
  elsif p_action='supplier' then
    insert into public.bf_parties(cafe_id,kind,name,phone,email) values(c,'supplier',title,coalesce(p->>'phone',''),coalesce(p->>'email','')) returning id into result;
  elsif p_action='item' then
    if supplier is not null and not exists(select from public.bf_parties where cafe_id=c and id=supplier and kind='supplier' and active) then raise exception 'المورد غير متاح'; end if;
    if i is null then
      if length(btrim(coalesce(p->>'barcode',''))) not between 1 and 64 then raise exception 'أدخل باركود الصنف'; end if;
      insert into public.bf_items(cafe_id,name,sku,unit,barcode,min_quantity) values(c,title,coalesce(nullif(btrim(p->>'sku'),''),'CT-'||d::text),'كرتون',btrim(p->>'barcode'),coalesce(nullif(p->>'minimum','')::numeric,0)) returning id into i;
      insert into public.erp_inventory_items(cafe_id,item_id,kind,status,payload) values(c,i,'product','active','{}') on conflict(cafe_id,item_id) do nothing;
    end if;
    if not exists(select from public.bf_items b left join public.erp_inventory_items e on (e.cafe_id,e.item_id)=(b.cafe_id,b.id) where b.cafe_id=c and b.id=i and b.active and coalesce(e.kind,'product')='product' and coalesce(e.tracking_mode,'quantity')='quantity') then raise exception 'اختر صنف مخزون نشطًا بلا تتبع دفعات'; end if;
    insert into aldeem_pack_private.products(cafe_id,warehouse_id,item_id,supplier_id,minimum,notes) values(c,w,i,supplier,coalesce(nullif(p->>'minimum','')::numeric,0),note)
      on conflict(cafe_id,warehouse_id,item_id) do update set supplier_id=excluded.supplier_id,minimum=excluded.minimum,notes=excluded.notes,revision=aldeem_pack_private.products.revision+1
      where aldeem_pack_private.products.revision=(p->>'revision')::int;
    if not found then raise exception 'تغيرت بيانات الصنف أعد تحميل الأصناف'; end if;
    perform aldeem_pack_private.check_minimum(c,w,i);
    result:=i;
  elsif p_action in ('approve','cancel_count') then
    d:=(p->>'document')::uuid;
    if not exists(select from aldeem_pack_private.postings where cafe_id=c and warehouse_id=w and doc_id=d and operation='count') then raise exception 'الجرد غير متاح'; end if;
    if p_action='approve' then perform aldeem_pack_private.apply_post(c,d);
    else
      update public.erp_inventory_documents set status='cancelled',revision=revision+1 where cafe_id=c and id=d and status='counted';
      if not found then raise exception 'ورقة الجرد معالجة مسبقًا'; end if;
    end if;
    result:=d;
  else
    qty:=(p->>'quantity')::numeric; price:=coalesce(nullif(p->>'price','')::numeric,0); edate:=(p->>'date')::date;
    if qty is null or qty not between 0 and 1000000 or trunc(qty)<>qty or (p_action<>'count' and qty=0) or price not between 0 and 1000000000 or edate is null or length(note)>1000 then raise exception 'راجع العدد والسعر والتاريخ'; end if;
    perform erp_inventory_private.assert_open(c,edate);
    if edate>(now() at time zone 'Asia/Riyadh')::date then raise exception 'اختر تاريخ اليوم أو تاريخًا سابقًا'; end if;
    if site.center_id is null then raise exception 'حدد مركز التكلفة في إعدادات المستودع'; end if;
    if not exists(select from aldeem_pack_private.products where cafe_id=c and warehouse_id=w and item_id=i) then raise exception 'الصنف غير مرتبط بالمستودع'; end if;
    if p_action in ('receipt','opening') and price<=0 then raise exception 'أدخل تكلفة الوحدة الموجبة'; end if;
    if supplier is not null and not exists(select from public.bf_parties where cafe_id=c and id=supplier and kind='supplier' and active) then raise exception 'المورد غير متاح'; end if;
    if p_action='receipt' and supplier is null then raise exception 'اختر مورد الوارد'; end if;
    offset_id:=nullif(p->>'account','')::uuid;
    if not exists(select from public.bf_accounts a where a.cafe_id=c and a.id=offset_id and a.active and not a.is_group and not a.frozen and a.deleted_at is null and
        ((p_action='opening' and a.kind='equity') or (p_action='receipt' and a.kind in ('payable','equity','expense')) or (p_action in ('count','issue') and a.kind='expense')))
      then raise exception 'اختر حساب الترحيل المناسب للحركة'; end if;
    select coalesce((select quantity from public.bf_stock where cafe_id=c and warehouse_id=w and item_id=i),0) into counted;
    if p_action='count' and qty>counted and price<=0 then raise exception 'أدخل تكلفة الوحدة لفائض الجرد'; end if;
    if p_action='count' and edate<>(now() at time zone 'Asia/Riyadh')::date then raise exception 'أدخل جرد اليوم للرصيد الحالي'; end if;
    code:='PK-'||d::text;
    insert into public.erp_inventory_documents(id,cafe_id,code,kind,status,warehouse_id,party_id,effective_on,payload,created_by)
      values(d,c,code,case p_action when 'issue' then 'issue' when 'count' then 'stocktake' else 'receipt' end,case p_action when 'count' then 'counted' else 'draft' end,w,supplier,edate,jsonb_build_object('note',note,'accountId',offset_id,'packaging',p_action,'costCenterId',site.center_id),auth.uid());
    insert into public.erp_inventory_lines(cafe_id,document_id,item_id,quantity,unit_name,unit_cost,expected_quantity,counted_quantity,position)
      select c,d,i,qty,unit,price,case when p_action='count' then counted end,case when p_action='count' then qty end,1 from public.bf_items where cafe_id=c and id=i and active;
    if not found then raise exception 'الصنف غير نشط'; end if;
    insert into aldeem_pack_private.postings(cafe_id,doc_id,warehouse_id,item_id,operation,center_id,offset_id,expected_moves)
      values(c,d,w,i,p_action,site.center_id,offset_id,(select count(*) from public.bf_movements where cafe_id=c and warehouse_id=w and item_id=i));
    if p_action<>'count' then perform aldeem_pack_private.apply_post(c,d); end if;
    result:=d;
  end if;
  insert into aldeem_pack_private.requests values(c,p_request,auth.uid(),jsonb_build_array(p_action,p),result);
  return result;
end $$;


create function public.aldeem_pack_read(p_cafe uuid, p_mode text, p_warehouse uuid default null) returns jsonb
language plpgsql security definer set search_path='' as $$
declare c uuid:=p_cafe; w uuid:=p_warehouse; perm text[]; owner_access boolean; result jsonb;
begin
  perm:=aldeem_pack_private.rights(c,w); owner_access:='owner'=any(perm);
  if p_mode='sites' then
    return coalesce((select jsonb_agg(jsonb_build_object('id',s.warehouse_id,'name',b.name,'address',s.address,'lat',s.lat,'lng',s.lng,'center',s.center_id,'revision',s.revision,'rights',r.rights) order by s.primary_site desc,b.name)
      from aldeem_pack_private.sites s join public.bf_warehouses b on (b.cafe_id,b.id)=(s.cafe_id,s.warehouse_id)
      cross join lateral (select aldeem_pack_private.rights(c,s.warehouse_id) rights) r
      where s.cafe_id=c and b.active and 'view'=any(r.rights)),'[]');
  end if;
  if p_mode='settings' and owner_access then
    return coalesce((select jsonb_agg(jsonb_build_object('id',id,'name',name,'code',code) order by code) from public.erp_cost_centers where cafe_id=c and active and not is_group),'[]');
  end if;
  if not exists(select from aldeem_pack_private.sites where cafe_id=c and warehouse_id=w) or not ('view'=any(perm)) then raise exception 'المستودع غير متاح' using errcode='42501'; end if;
  if p_mode='staff' and owner_access then
    return coalesce((select jsonb_agg(jsonb_build_object('id',e.id,'name',concat_ws(' ',e.first_name,e.last_name),'code',e.code,'rights',coalesce(a.rights,'{}')) order by e.code)
      from public.erp_hr_employees e join public.bf_staff b on (b.cafe_id,b.user_id)=(e.cafe_id,e.user_id)
      left join aldeem_pack_private.access a on a.cafe_id=e.cafe_id and a.employee_id=e.id and a.warehouse_id=w
      where e.cafe_id=c and e.active and b.active),'[]');
  elsif p_mode='lookups' and perm && array['items','receipt','issue','count','owner'] then
    return jsonb_build_object('accounts',coalesce((select jsonb_agg(jsonb_build_object('id',id,'name',name,'code',code,'kind',kind) order by code) from public.bf_accounts where cafe_id=c and active and not frozen and not is_group and deleted_at is null and kind in ('expense','equity','payable')),'[]'),
      'suppliers',coalesce((select jsonb_agg(jsonb_build_object('id',id,'name',name) order by name) from public.bf_parties where cafe_id=c and active and kind='supplier'),'[]'),
      'catalog',case when 'items'=any(perm) then coalesce((select jsonb_agg(jsonb_build_object('id',b.id,'name',b.name,'code',b.sku) order by b.name) from public.bf_items b left join public.erp_inventory_items m on (m.cafe_id,m.item_id)=(b.cafe_id,b.id) where b.cafe_id=c and b.active and coalesce(m.kind,'product')='product' and coalesce(m.tracking_mode,'quantity')='quantity'),'[]') else '[]'::jsonb end);
  elsif p_mode in ('stock','report') and (p_mode='stock' or 'report'=any(perm)) then
    return coalesce((select jsonb_agg(jsonb_build_object('id',i.id,'name',i.name,'serial',p.serial,'revision',p.revision,'sku',i.sku,'barcode',i.barcode,'minimum',p.minimum,'notes',p.notes,
      'supplier',v.name,'supplierId',v.id,'phone',v.phone,'email',v.email,'unit',i.unit,'quantity',coalesce(st.quantity,0),'price',coalesce(st.average_cost,0),'value',coalesce(st.value,0),
      'opening',coalesce(t.opening,0),'incoming',coalesce(t.incoming,0),'outgoing',coalesce(t.outgoing,0),'lastIn',t.last_in,'lastOut',t.last_out) order by p.serial)
      from aldeem_pack_private.products p join public.bf_items i on (i.cafe_id,i.id)=(p.cafe_id,p.item_id)
      left join public.bf_stock st on (st.cafe_id,st.warehouse_id,st.item_id)=(c,w,i.id)
      left join public.bf_parties v on (v.cafe_id,v.id)=(c,p.supplier_id)
      left join lateral (select sum(m.quantity) filter(where a.operation='opening') opening,
        sum(m.quantity) filter(where m.quantity>0 and a.operation is distinct from 'opening') incoming,
        sum(-m.quantity) filter(where m.quantity<0) outgoing,
        max(d.effective_on) filter(where m.quantity>0 and a.operation is distinct from 'opening') last_in,
        max(d.effective_on) filter(where m.quantity<0) last_out
        from public.bf_movements m left join aldeem_pack_private.postings a on a.cafe_id=c and a.finance_id=m.document_id
        left join public.erp_inventory_documents d on (d.cafe_id,d.id)=(a.cafe_id,a.doc_id)
        where m.cafe_id=c and m.warehouse_id=w and m.item_id=i.id) t on true
      where p.cafe_id=c and p.warehouse_id=w),'[]');
  elsif p_mode='history' and 'report'=any(perm) or p_mode='pending' and 'approve'=any(perm) then
    return coalesce((select jsonb_agg(jsonb_build_object('id',doc.id,'name',i.name,'item',i.id,'operation',p.operation,'date',doc.effective_on,'status',doc.status,'quantity',l.quantity,'expected',l.expected_quantity,'price',l.unit_cost,
      'value',coalesce((select sum(debit) from public.bf_journal j where j.cafe_id=c and j.document_id=p.finance_id),0),
      'account',ac.code||' · '||ac.name,'center',cc.code||' · '||cc.name,'supplier',v.name,'notes',doc.payload->>'note','voucher',f.number) order by doc.effective_on desc, doc.created_at desc)
      from aldeem_pack_private.postings p join public.erp_inventory_documents doc on (doc.cafe_id,doc.id)=(p.cafe_id,p.doc_id)
      join public.erp_inventory_lines l on (l.cafe_id,l.document_id)=(c,p.doc_id) join public.bf_items i on (i.cafe_id,i.id)=(c,l.item_id)
      join public.bf_accounts ac on (ac.cafe_id,ac.id)=(c,p.offset_id) join public.erp_cost_centers cc on (cc.cafe_id,cc.id)=(c,p.center_id)
      left join public.bf_parties v on (v.cafe_id,v.id)=(c,doc.party_id) left join public.bf_documents f on (f.cafe_id,f.id)=(c,p.finance_id)
      where p.cafe_id=c and p.warehouse_id=w and (p_mode='history' or doc.status='counted')),'[]');
  end if;
  raise exception 'لا تملك صلاحية هذا العرض' using errcode='42501';
end $$;

-- Apply the additional restriction to ERP inventory selectors as well.
do $$ begin
  execute replace(pg_get_functiondef('erp_inventory_private.warehouse_allowed(uuid,uuid,text)'::regprocedure),'erp_inventory_private.warehouse_allowed(', 'erp_inventory_private.warehouse_allowed_before_pack(');
end $$;
revoke all on function erp_inventory_private.warehouse_allowed_before_pack(uuid,uuid,text) from public,anon,authenticated,service_role;
create or replace function erp_inventory_private.warehouse_allowed(p_cafe uuid,p_warehouse uuid,p_action text default 'read') returns boolean
language plpgsql stable set search_path='' as $$
begin
  if exists(select from aldeem_pack_private.sites where cafe_id=p_cafe and warehouse_id=p_warehouse) then
    if p_action='read' then return 'view'=any(aldeem_pack_private.rights(p_cafe,p_warehouse)); end if;
    if p_action='write' and exists(select from aldeem_pack_private.postings where cafe_id=p_cafe and warehouse_id=p_warehouse and posting_transaction=txid_current_if_assigned()) then return true; end if;
    return 'owner'=any(aldeem_pack_private.rights(p_cafe,p_warehouse));
  end if;
  return erp_inventory_private.warehouse_allowed_before_pack(p_cafe,p_warehouse,p_action);
end $$;
revoke all on function erp_inventory_private.warehouse_allowed(uuid,uuid,text) from public,anon,authenticated,service_role;
revoke all on all functions in schema aldeem_pack_private from public,anon,authenticated,service_role;
revoke all on all tables in schema aldeem_pack_private from public,anon,authenticated,service_role;
revoke all on function public.aldeem_pack_read(uuid,text,uuid),public.aldeem_pack_write(uuid,uuid,text,jsonb) from public,anon,service_role;
grant execute on function public.aldeem_pack_read(uuid,text,uuid),public.aldeem_pack_write(uuid,uuid,text,jsonb) to authenticated;


-- Initialize only the requested tenant; retain historical warehouse identities.
do $setup$
declare c uuid; w uuid; rec record; parent uuid;
begin
  select id into c from public.cafes where slug='khayal-aldeem' and deleted_at is null;
  if c is null then return; end if;
  perform pg_advisory_xact_lock(hashtextextended(c::text,60412));
  insert into public.bf_warehouses(cafe_id,name,inventory_payload) values(c,'مستودع الكرتون','{"permissions":{"read":{"mode":"employees","ids":[]},"write":{"mode":"employees","ids":[]},"edit":{"mode":"employees","ids":[]}}}') returning id into w;
  insert into aldeem_pack_private.sites(cafe_id,warehouse_id,primary_site) values(c,w,true);
  for rec in select * from (values
    ('01','الأصول','inventory',true,''),('0102','الأصول المتداولة','inventory',true,'01'),
    ('010203','المخزون','inventory',true,'0102'),('010203002','قيمة المخزون','inventory',false,'010203'),
    ('02','الالتزامات وحقوق الملكية','equity',true,''),('0201','حقوق الملكية','equity',true,'02'),('020101','رأس المال','equity',false,'0201'),
    ('0202','الخصوم المتداولة','payable',true,'02'),('020201','الموردين','payable',true,'0202'),('020201001','موردو الفرع الرئيسي','payable',false,'020201'),
    ('05','المصروفات','expense',true,''),('0502','المصاريف التشغيلية','expense',true,'05'),('05020011','مصروفات متنوعة','expense',false,'0502')
  ) t(code,name,kind,is_group,parent_code) loop
    select id into parent from public.bf_accounts where cafe_id=c and code=rec.parent_code;
    insert into public.bf_accounts(cafe_id,code,name,kind,is_group,parent_id) values(c,rec.code,rec.name,rec.kind,rec.is_group,parent) on conflict(cafe_id,code) do nothing;
  end loop;
  insert into public.erp_cost_centers(cafe_id,code,name)
    select c,code,name from (values
      ('1','فرع مكة - الشرائع'),
      ('2','فرع'),
      ('7','فرع خميس ط الرياض'),
      ('8','فرع النور - الدمام'),
      ('10','فرع العزيزية - الرياض'),
      ('11','فرع العسكرية'),
      ('12','فرع أبها المنسك'),
      ('15','فرع الشفا - الرياض'),
      ('16','فرع ديراب - الرياض'),
      ('17','فرع أبها - المحالة'),
      ('18','أحد رفيدة'),
      ('19','فرع الصفا - جدة'),
      ('21','فرع الراقي'),
      ('22','فرع الحزم المشتل - الرياض'),
      ('23','فرع الحزم - الجديد'),
      ('26','فرع ظهرة لبن - الرياض'),
      ('27','فرع عكاظ - الرياض'),
      ('28','معمل الرياض'),
      ('29','فرع الستين - الرياض'),
      ('30','فرع إسكان الخرج - الرياض'),
      ('31','فرع المزيني - الرياض'),
      ('32','فرع السلي - الرياض'),
      ('96','مخبز سلسلة خيال'),
      ('98','مستودع رئيسي فروع الجنوب'),
      ('99','المستودع الرئيسي'),
      ('100','مصنع خيال'),
      ('101','فرع البلاستيك')
    ) t(code,name) on conflict(cafe_id,code) do nothing;
end $setup$;

