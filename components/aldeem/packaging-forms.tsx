'use client';

import {useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode} from 'react';
import dynamic from 'next/dynamic';
import {PackagePlus, UserPlus} from 'lucide-react';
import {AldeemDialog} from '@/components/aldeem/people/dialog';
import {usePageCan} from '@/components/aldeem/people/page-capability';
import {ErpEmbeddedNavigationProvider, ErpNavigationProvider} from '@/components/erp/navigation';
import {readAldeemOperationalPage, type AldeemOperationalPage} from '@/app/actions/aldeem-operations';
import ops from './operational-workspace.module.css';
import { stockRights, operationNames, type Choice, type PackData, type PackSite, type Right, type EntryOperation, type EntryField, type EntryOption } from '@/lib/aldeem/packaging';
import {WAREHOUSE_KIND} from '@/lib/aldeem/transfers';
import {loadMovementOptions,savePackAction} from '@/app/actions/aldeem-packaging';
import {useAldeemInventoryPreferences} from './use-inventory-preferences';
import s from './packaging.module.css';

export type Store = (action:string, payload:Record<string,unknown>)=>Promise<void>;
type Props={data:PackData; save:Store};
function values(event:FormEvent<HTMLFormElement>){event.preventDefault();return Object.fromEntries(new FormData(event.currentTarget)) as Record<string,string>;}
function Field({label,children}:{label:string;children:ReactNode}){return <label className={s.field}><span>{label}</span>{children}</label>;}
function Options({rows}:{rows:Choice[]}){return <>{rows.map(x=><option key={x.id} value={x.id}>{x.code ? x.code+' · ' : ''}{x.name}</option>)}</>;}
function SupplierFields(){
  return <><Field label="اسم المورد"><input name="name" required maxLength={150}/></Field>
    <Field label="رقم التواصل"><input name="phone" type="tel" maxLength={30}/></Field>
    <Field label="البريد الإلكتروني"><input name="email" type="email" maxLength={254}/></Field></>;
}
function ItemIdentityFields({barcode=''}:{barcode?:string}){
  return <><Field label="اسم الصنف"><input name="name" required maxLength={150}/></Field>
    <Field label="رمز الصنف"><input name="sku" maxLength={60}/></Field>
    <Field label="الباركود"><input name="barcode" dir="ltr" required maxLength={64} defaultValue={barcode}/></Field></>;
}
function ItemStockFields({minimum=0,notes=''}:{minimum?:number;notes?:string}){
  return <><Field label="الحد الأدنى لإعادة الطلب"><input name="minimum" type="number" required min="0" max="1000000" defaultValue={minimum}/></Field>
    <Field label="الملاحظات"><input name="notes" maxLength={1000} defaultValue={notes}/></Field></>;
}
export function WarehouseSettings({data,save,create=false}:Props & {create?:boolean}){
  const formRef=useRef<HTMLFormElement>(null);
  const [locationMessage,setLocationMessage]=useState('');
  function locate(){
    const form=formRef.current;
    if(!form||!navigator.geolocation){setLocationMessage('تحديد الموقع غير متاح أدخل الإحداثيات يدويًا');return;}
    setLocationMessage('جار تحديد الموقع');
    navigator.geolocation.getCurrentPosition(({coords})=>{
      if(form!==formRef.current)return;
      (form.elements.namedItem('lat') as HTMLInputElement).value=coords.latitude.toFixed(6);
      (form.elements.namedItem('lng') as HTMLInputElement).value=coords.longitude.toFixed(6);
      setLocationMessage('تم تحديد الإحداثيات احفظ الإعدادات لتثبيتها');
    },()=>{if(form===formRef.current)setLocationMessage('تعذر تحديد الموقع أدخل الإحداثيات يدويًا');},{timeout:12000});
  }
  const row=data.site;
  return <>
    <form ref={formRef} key={String(create)} className={s.form} onSubmit={e=>{const f=values(e);void save('warehouse',{...f,warehouse:create?'':row.id,revision:row.revision});}}>
      <Field label="اسم المستودع"><input name="name" required maxLength={100} defaultValue={create?'':row.name}/></Field>
      <Field label="نوع المستودع"><select name="kind" defaultValue={create?'main':row.kind??'main'}>{Object.entries(WAREHOUSE_KIND).map(([id,name])=><option key={id} value={id}>{name}</option>)}</select></Field>
      <Field label="الفرع الذي يخدمه"><select name="branch" defaultValue={create?'':row.branch??''}><option value="">غير مرتبط بفرع</option><Options rows={data.branches??[]}/></select></Field>
      <Field label="مركز التكلفة"><select name="center" defaultValue={create?'':row.center??''}><option value="">حدد مركز التكلفة قبل أول ترحيل</option><Options rows={data.centers}/></select></Field>
      <Field label="العنوان"><input name="address" maxLength={300} defaultValue={create?'':row.address}/></Field>
      <Field label="خط العرض"><input name="lat" type="number" min="-90" max="90" step="any" defaultValue={create?'':row.lat??''}/></Field>
      <Field label="خط الطول"><input name="lng" type="number" min="-180" max="180" step="any" defaultValue={create?'':row.lng??''}/></Field>
      <button type="button" onClick={locate}>استخدام موقعي الحالي</button>{locationMessage&&<span role="status">{locationMessage}</span>}
      {!create&&row.lat!=null&&row.lng!=null&&<a href={'https://www.google.com/maps?q='+row.lat+','+row.lng} target="_blank" rel="noreferrer">فتح الموقع على الخريطة</a>}
      <button className={s.main}>{create?'إضافة المستودع':'حفظ الإعدادات'}</button>
    </form></>;
}
export function PackagingStaff({data,save}:Props){
  const [id,setId]=useState('');const emp=data.staff.find(x=>x.id===id);
  if(!data.staff.length)return <p>لا يوجد موظف نشط مرتبط بحساب دخول مالي في الديم</p>;
  return <><Field label="الموظف"><select value={id} onChange={e=>setId(e.target.value)}><option value="">اختر الموظف</option><Options rows={data.staff}/></select></Field>
    {emp&&<form key={id} onSubmit={e=>{e.preventDefault();const rights=new FormData(e.currentTarget).getAll('rights');void save('permissions',{warehouse:data.site.id,employee:id,rights,previous:emp.rights});}}>
      <fieldset className={s.checks}><legend>صلاحيات الموظف في {data.site.name}</legend>{(Object.keys(stockRights) as Right[]).map(k=><label key={k}><input type="checkbox" name="rights" value={k} defaultChecked={emp.rights.includes(k)}/>{stockRights[k]}</label>)}</fieldset>
      <button className={s.main}>حفظ الصلاحيات</button></form>}</>;
}
export function PackagingItems({data,save}:Props){
  const [mode,setMode]=useState('item'); const [item,setItem]=useState('');const found=data.items.find(x=>x.id===item);
  const suppliersPage=usePageCan('suppliers-directory');const supplierTab=suppliersPage.owner||suppliersPage.can('create');
  return <><div className={s.tabs}>{[['item',`أصناف ${data.site.name}`],...(supplierTab?[['supplier','مورد جديد']]:[])].map(([id,name])=><button key={id} type="button" aria-pressed={mode===id} onClick={()=>setMode(id)}>{name}</button>)}</div>
    {mode==='supplier'?<form className={s.form} onSubmit={e=>void save('supplier',{...values(e),warehouse:data.site.id})}>
      <SupplierFields/><button className={s.main}>حفظ المورد</button>
    </form>:<><Field label="الصنف من دليل المخزون"><select value={item} onChange={e=>setItem(e.target.value)}><option value="">إنشاء صنف جديد</option><Options rows={data.catalog}/></select></Field>
    <form key={item} className={s.form} onSubmit={e=>void save('item',{...values(e),warehouse:data.site.id,item,revision:found?.revision??0})}>
      {!item&&<ItemIdentityFields/>}
      <Field label="المورد المعتاد"><select name="supplier" defaultValue={found?.supplierId??''}><option value="">اختر المورد</option><Options rows={data.suppliers}/></select></Field>
      <ItemStockFields minimum={found?.minimum} notes={found?.notes}/>
      <button className={s.main}>حفظ صنف المستودع</button>
    </form></>}</>;
}
const todayInRiyadh=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Riyadh',year:'numeric',month:'2-digit',day:'2-digit'});

export function CountForm({data,save}:Props){
  if(!data.items.length)return <p>أضف أصناف المستودع من «الأصناف والموردون» قبل تسجيل الحركة</p>;
  return <MovementFields site={data.site} operation="count" data={data} save={save}/>;
}

export function MovementEntry({site,operation,setOperation,save}:{site:PackSite;operation:EntryOperation;setOperation:(operation:EntryOperation)=>void;save:Store}){
  const available=(['receipt','issue','opening'] as const).filter(op=>site.rights.includes(op==='opening'?'owner':op));
  return <><Field label="نوع الحركة"><select value={operation} onChange={e=>setOperation(e.target.value as EntryOperation)}>
    {available.map(op=><option key={op} value={op}>{operationNames[op]}</option>)}</select></Field>
    <MovementFields key={operation} site={site} operation={operation} save={save}/></>;
}

const ProductEditor=dynamic(()=>import('@/components/erp/inventory/workspace').then(m=>m.InventoryWorkspace));
const NEW_PRODUCT_ROUTE='/dashboard/system/inventory/items/new';
const SAVED_PRODUCT=/^\/dashboard\/system\/inventory\/items\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:[/?#]|$)/i;

/**
 * User's word of 2026-12-05: «إضافة صنف» inside a warehouse opens the same product editor as the Products page.
 * The saved product joins the catalogue, is then stocked in this warehouse and chosen for the movement.
 */
function ProductDialog({site,operation,supplier,onClose,onSaved}:{site:PackSite;operation:EntryOperation;supplier?:Choice;onClose:()=>void;onSaved:(option:Choice)=>void}){
  const [page,setPage]=useState<AldeemOperationalPage|null>(null);
  const [error,setError]=useState(''),[linking,setLinking]=useState(false),[created,setCreated]=useState('');
  const request=useRef<{item:string;id:string}|null>(null);
  const open=useCallback(async()=>{
    setError('');
    try{const result=await readAldeemOperationalPage(NEW_PRODUCT_ROUTE);if(!result.ok)throw new Error(result.message);setPage(result.data);}
    catch(e){setError(e instanceof Error?e.message:'تعذر فتح محرر المنتجات');}
  },[]);
  useEffect(()=>{void open();},[open]);
  async function stock(item:string){
    setCreated(item);setLinking(true);setError('');
    if(request.current?.item!==item)request.current={item,id:crypto.randomUUID()};
    try{
      const response=await savePackAction(request.current.id,'item',{warehouse:site.id,item,supplier:supplier?.id??'',minimum:'0',notes:'',revision:0});
      if(!response.ok)throw new Error(response.message);
      const found=await loadMovementOptions(site.id,operation,'item',item);
      const row=found.ok?found.data[0]:undefined;
      onSaved({id:item,name:row?.name??'الصنف الجديد',code:row?.code});
    }catch(e){setError((e instanceof Error?e.message:'تعذر إضافة الصنف إلى المستودع')+' والصنف محفوظ في المنتجات');}
    finally{setLinking(false);}
  }
  const inventory=page?.kind==='inventory'?page:null;
  return <AldeemDialog open size="xl" title="إضافة صنف" subtitle={'يحفظ في المنتجات ويضاف إلى '+site.name} icon={<PackagePlus size={20}/>} onClose={()=>{if(!linking)onClose();}}>
    {error&&<p role="alert" className={s.error}>{error} {created?<button type="button" onClick={()=>void stock(created)}>إعادة إضافته للمستودع</button>:!inventory&&<button type="button" onClick={()=>void open()}>إعادة المحاولة</button>}</p>}
    {linking&&<p role="status">جار إضافة الصنف إلى {site.name}</p>}
    {!inventory&&!error&&<p role="status">جار فتح محرر المنتجات</p>}
    {inventory&&!created&&<ErpNavigationProvider slug="khayal-aldeem"><ErpEmbeddedNavigationProvider navigation={{
      navigate:href=>{const saved=SAVED_PRODUCT.exec(href);if(saved)void stock(saved[1]);else onClose();},
      refresh:()=>undefined,
    }}><div className={ops.surface}><ProductEditor {...inventory.props}/></div></ErpEmbeddedNavigationProvider></ErpNavigationProvider>}
  </AldeemDialog>;
}

type FieldResult={rows?:EntryOption[];error?:string};
type DefinitionKind='item'|'supplier';
function DefinitionDialog({kind,site,barcode,supplier,onClose,onSaved}:{
  kind:DefinitionKind;site:PackSite;barcode:string;supplier?:Choice;
  onClose:()=>void;onSaved:(kind:DefinitionKind,option:Choice)=>void;
}){
  const dialog=useRef<HTMLDialogElement>(null);
  const lock=useRef(false),retry=useRef<{body:string;id:string}|null>(null);
  const [busy,setBusy]=useState(false),[error,setError]=useState('');
  useEffect(()=>{
    const element=dialog.current;
    element?.showModal();
    return ()=>element?.close();
  },[]);
  async function submit(e:FormEvent<HTMLFormElement>){
    const fields=values(e);
    if(lock.current)return;
    const payload={...fields,warehouse:site.id};
    const body=JSON.stringify(payload);
    if(body!==retry.current?.body)retry.current={body,id:crypto.randomUUID()};
    lock.current=true;setBusy(true);setError('');
    try{
      const response=await savePackAction(retry.current.id,kind,payload);
      if(!response.ok)throw new Error(response.message);
      onSaved(kind,{id:response.data,name:fields.name,code:fields.barcode});
    }catch(e){setError(e instanceof Error?e.message:'تعذر الحفظ أعد المحاولة');}
    finally{lock.current=false;setBusy(false);}
  }
  return <dialog ref={dialog} dir="rtl" aria-labelledby="pack-definition-heading" className={s.definitionDialog}
    onCancel={e=>{e.preventDefault();if(!lock.current)onClose();}}>
    <h3 id="pack-definition-heading">{kind==='item'?'إضافة صنف':'إضافة مورد'}</h3>
    <form onSubmit={submit}><fieldset disabled={busy} className={s.definitionFields}>
      {kind==='supplier'?<SupplierFields/>:<><ItemIdentityFields barcode={barcode}/>
        {supplier&&<Field label="المورد المعتاد"><select name="supplier" defaultValue={supplier.id}><option value={supplier.id}>{supplier.name}</option><option value="">بدون مورد معتاد</option></select></Field>}
        <ItemStockFields/></>}
      {error&&<p role="alert" className={s.error}>{error}</p>}
      <div className={s.definitionActions}><button className={s.main}>{busy?'جار الحفظ':kind==='item'?'حفظ الصنف':'حفظ المورد'}</button><button type="button" onClick={onClose}>إلغاء</button></div>
    </fieldset></form></dialog>;
}
function MovementFields({site,operation,data,save}:{site:PackSite;operation:EntryOperation|'count';data?:PackData;save:Store}){
  const [results,setResults]=useState<Record<string,FieldResult>>({});
  const pending=useRef(new Set<string>());
  const [selection,setSelection]=useState<{field:'item'|'barcode';value:string}|null>(null);
  const [barcode,setBarcode]=useState('');
  const [typedPrice,setTypedPrice]=useState<string|null>(null);
  const [definition,setDefinition]=useState<DefinitionKind|null>(null);
  const [createdItems,setCreatedItems]=useState<Choice[]>([]),[createdSuppliers,setCreatedSuppliers]=useState<Choice[]>([]);
  const [chosenSupplier,setChosenSupplier]=useState<string|null>(null),[notice,setNotice]=useState('');
  const count=operation==='count';
  const today=todayInRiyadh.format(new Date());
  // «حساب الجرد حتى تاريخ ورقة الجرد» opens past count dates; «حساب تسوية المخزون الافتراضي» stands in for an unchosen account
  const preferences=useAldeemInventoryPreferences();
  const countByDate=count&&preferences?.countByDate===true;
  const defaultAccount=(count||operation==='issue')?preferences?.defaultAdjustmentAccount:undefined;
  async function load(field:EntryField,value=''){
    const key=field+':'+value;
    if(operation==='count'||results[key]?.rows||pending.current.has(key))return;
    pending.current.add(key);setResults(old=>({...old,[key]:{}}));
    try{
      const result=await loadMovementOptions(site.id,operation,field,value||undefined);
      if(!result.ok)throw Error(result.message);
      setResults(old=>({...old,[key]:{rows:result.data}}));
    }catch(e){setResults(old=>({...old,[key]:{error:e instanceof Error?e.message:'تعذر تحميل الحقل'}}));}
    finally{pending.current.delete(key);}
  }
  function hint(field:EntryField,value=''){
    const result=results[field+':'+value];
    if(!result||result.rows)return null;
    return result.error?<span role="alert">{result.error} <button type="button" onClick={()=>void load(field,value)}>إعادة المحاولة</button></span>:<span role="status">جار قراءة الحقل</span>;
  }
  function select(field:'item'|'barcode',value:string){
    setSelection(value?{field,value}:null);
    setTypedPrice(null);
    if(value)void load(field,value);
  }
  const detail=selection?results[selection.field+':'+selection.value]:undefined;
  const row=selection?(data?.items.find(i=>selection.field==='item'?i.id===selection.value:i.barcode===selection.value)??detail?.rows?.[0]):undefined;
  const items:Choice[]=data?.items.map(i=>({id:i.id,name:i.name,code:i.barcode??i.sku}))??results['items:']?.rows??[];
  const loadedSuppliers=results['suppliers:']?.rows??[];
  const suppliers=[...createdSuppliers.filter(s=>!loadedSuppliers.some(v=>v.id===s.id)),...loadedSuppliers];
  const supplierId=chosenSupplier??row?.supplierId??'';
  const selectedSupplier=suppliers.find(s=>s.id===supplierId)??(row?.supplierId===supplierId&&row.supplier?{id:supplierId,name:row.supplier}:undefined);
  const accounts=data?.accounts.filter(a=>a.kind==='expense')??results['accounts:']?.rows??[];
  const selectedId=row?.id??(selection?.field==='item'?selection.value:'');
  // The item's own unit labels the quantity, so a kilo or a piece is entered as such and not as cartons
  const unit=row?.unit??'';
  const scan=()=>{
    const value=barcode.trim();
    if(!value||row?.barcode===value)return;
    const created=createdItems.find(i=>i.code===value);
    if(created)select('item',created.id);
    else select('barcode',value);
  };
  const listedItems=[...createdItems.filter(i=>!items.some(v=>v.id===i.id)),...items];
  const itemOptions=row&&!listedItems.some(i=>i.id===row.id)?[row,...listedItems]:listedItems;
  function added(kind:DefinitionKind,option:Choice){
    if(kind==='item'){
      setCreatedItems(old=>[option,...old]);setSelection({field:'item',value:option.id});setBarcode('');
      void load('item',option.id);
    }else{
      setCreatedSuppliers(old=>[option,...old]);if(operation==='receipt')setChosenSupplier(option.id);
    }
    setNotice(kind==='item'?'تمت إضافة الصنف واختياره للحركة':operation==='receipt'?'تمت إضافة المورد واختياره للوارد':'تمت إضافة المورد إلى دليل الموردين');
    setDefinition(null);
  }
  const itemsPage=usePageCan('inventory-products'),suppliersPage=usePageCan('suppliers-directory');
  const canItem=!count&&site.rights.includes('items')&&(itemsPage.owner||itemsPage.can('create'));
  const canSupplier=!count&&site.rights.includes('items')&&(suppliersPage.owner||suppliersPage.can('create'));
  const canDefine=canItem||canSupplier;
  return <>{canDefine&&<div className={s.definitionBar} role="group" aria-label="الأصناف والموردون">
    {canItem&&<button type="button" aria-haspopup="dialog" onClick={()=>setDefinition('item')}><PackagePlus/>إضافة صنف</button>}
    {canSupplier&&<button type="button" aria-haspopup="dialog" onClick={()=>setDefinition('supplier')}><UserPlus/>إضافة مورد</button>}
  </div>}
  {definition==='item'&&canItem&&<ProductDialog site={site} operation={operation as EntryOperation} supplier={operation==='receipt'?selectedSupplier:undefined}
    onSaved={option=>added('item',option)} onClose={()=>setDefinition(null)}/>}
  {definition==='supplier'&&canSupplier&&<DefinitionDialog kind="supplier" site={site} barcode="" onSaved={added} onClose={()=>setDefinition(null)}/>}
  {notice&&<p role="status">{notice}</p>}
  <form className={`${s.form} ${s.movementForm}`} onSubmit={e=>{const fields=values(e);if(row)void save(operation,{...fields,item:row.id,warehouse:site.id});}}>
    <Field label="باركود الصنف"><input dir="ltr" maxLength={64} value={selection?.field==='item'?(row?.barcode??''):barcode}
      placeholder="امسح الباركود أو أدخله ثم اضغط إدخال" onChange={e=>{setBarcode(e.target.value);setSelection(null);setTypedPrice(null);if(count)select('barcode',e.target.value.trim());}}
      onBlur={()=>{if(!count&&selection?.field!=='item')scan();}} onKeyDown={e=>{if(e.key==='Enter'){e.preventDefault();scan();}}}/></Field>
    {selection&&hint(selection.field,selection.value)}
    {selection&&!row&&(count||detail?.rows?.length===0)&&<span role="status">لم يطابق الصنف سجلاً في هذا المستودع</span>}
    <Field label="اسم الصنف"><select required value={selectedId} onFocus={()=>void load('items')} onClick={()=>void load('items')}
      onChange={e=>{setBarcode('');select('item',e.target.value);}}><option value="">اختر الصنف</option><Options rows={itemOptions}/></select>{hint('items')}
      {results['items:']?.rows?.length===0&&!itemOptions.length&&<span>{canItem?'أضف أول صنف من زر «إضافة صنف»':'لا توجد أصناف مسجلة في هذا المستودع'}</span>}</Field>
    <Field label={(count?'العدد الفعلي':'الكمية')+(unit?' ب'+unit:'')}><input name="quantity" type="number" min={count?0:0.001} max="1000000" step="0.001" required/></Field>
    {operation!=='issue'&&<Field label={count?'سعر الوحدة لفائض الجرد':'سعر الوحدة بالريال'}><input name="price" type="number" step="0.000001" min={count?0:0.000001} required value={typedPrice??row?.price??''} onChange={e=>setTypedPrice(e.target.value)}/></Field>}
    <Field label={countByDate?'تاريخ ورقة الجرد':'تاريخ الحركة'}><input type="date" name="date" required min={count&&!countByDate?today:undefined} max={today} defaultValue={today}/>{countByDate&&<small>يُقارن العد برصيد الصنف في نهاية هذا اليوم</small>}</Field>
    {operation==='receipt'&&<Field label="المورد"><select required name="supplier" value={supplierId} onChange={e=>setChosenSupplier(e.target.value)}
      onFocus={()=>void load('suppliers')} onClick={()=>void load('suppliers')}><option value="">اختر المورد</option>
      {row?.supplierId&&!suppliers.some(s=>s.id===row.supplierId)&&<option value={row.supplierId}>{row.supplier}</option>}<Options rows={suppliers}/></select>{hint('suppliers')}</Field>}
    <Field label="الحساب المقابل لحساب المخزون"><select required={!defaultAccount} name="account" defaultValue="" onFocus={()=>void load('accounts')} onClick={()=>void load('accounts')}><option value="">{defaultAccount?`الحساب الافتراضي · ${defaultAccount.code?defaultAccount.code+' · ':''}${defaultAccount.name}`:'اختر من شجرة الحسابات'}</option><Options rows={accounts.filter(a=>a.id!==defaultAccount?.id)}/></select>{hint('accounts')}</Field>
    <Field label="ملاحظات الحركة"><input name="notes" maxLength={1000}/></Field>
    {row&&<p>الرصيد الحالي {row.quantity??0} {unit}</p>}
    <button className={s.main} disabled={!row}>{count?'إرسال الجرد للاعتماد':'ترحيل الحركة'}</button>
  </form></>;
}
