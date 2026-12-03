-- Project only the active form field, using the same tenant and staff checks as posting.
create function public.aldeem_movement_options(p_cafe uuid, p_warehouse uuid, p_operation text, p_field text, p_value text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  rights text[] := aldeem_pack_private.rights(p_cafe,p_warehouse);
  required_right text;
  result jsonb;
begin
  required_right := case p_operation when 'receipt' then 'receipt' when 'issue' then 'issue' when 'opening' then 'owner' end;
  if required_right is null or not(required_right=any(rights) and 'view'=any(rights)) or not exists(
    select from aldeem_pack_private.sites s join public.bf_warehouses w on (w.cafe_id,w.id)=(s.cafe_id,s.warehouse_id)
    where s.cafe_id=p_cafe and s.warehouse_id=p_warehouse and w.active
  ) then raise exception 'لا تملك صلاحية هذه الحركة في المستودع' using errcode='42501'; end if;

  if p_field='items' then
    select jsonb_agg(jsonb_build_object('id',i.id,'name',i.name,'code',coalesce(i.barcode,i.sku)) order by i.name,i.id) into result
    from aldeem_pack_private.products p join public.bf_items i on (i.cafe_id,i.id)=(p.cafe_id,p.item_id)
    where p.cafe_id=p_cafe and p.warehouse_id=p_warehouse and i.active;
  elsif p_field in ('item','barcode') then
    if p_value is null or length(p_value) not between 1 and 64 then raise exception 'حدد الصنف أو الباركود'; end if;
    select jsonb_agg(jsonb_strip_nulls(jsonb_build_object('id',i.id,'name',i.name,'barcode',i.barcode,'code',coalesce(i.barcode,i.sku),
      'quantity',coalesce(b.quantity,0),'price',case when p_operation<>'issue' then coalesce(b.average_cost,0) end,
      'supplierId',v.id,'supplier',v.name))) into result
    from aldeem_pack_private.products p join public.bf_items i on (i.cafe_id,i.id)=(p.cafe_id,p.item_id)
    left join public.bf_stock b on (b.cafe_id,b.warehouse_id,b.item_id)=(p.cafe_id,p.warehouse_id,p.item_id)
    left join public.bf_parties v on p_operation='receipt' and (v.cafe_id,v.id)=(p.cafe_id,p.supplier_id) and v.active and v.kind='supplier'
    where p.cafe_id=p_cafe and p.warehouse_id=p_warehouse and i.active and
      case when p_field='item' then p.item_id=p_value::uuid else i.barcode=p_value end;
  elsif p_field='suppliers' and p_operation='receipt' then
    select jsonb_agg(jsonb_build_object('id',id,'name',name) order by name,id) into result
    from public.bf_parties where cafe_id=p_cafe and active and kind='supplier';
  elsif p_field='accounts' then
    select jsonb_agg(jsonb_build_object('id',id,'name',name,'code',code) order by code) into result
    from public.bf_accounts where cafe_id=p_cafe and active and not frozen and not is_group and deleted_at is null and
      case p_operation when 'receipt' then kind in ('expense','payable','equity') when 'issue' then kind='expense' else kind='equity' end;
  else raise exception 'الحقل غير متاح لهذه الحركة' using errcode='42501'; end if;
  return coalesce(result,'[]'::jsonb);
end $$;
revoke all on function public.aldeem_movement_options(uuid,uuid,text,text,text) from public,anon,authenticated,service_role;
grant execute on function public.aldeem_movement_options(uuid,uuid,text,text,text) to authenticated;
