'use client';

import {useEffect,useRef,useState} from 'react';
import {ArrowDownToLine,ArrowUpFromLine,ArrowLeft,ArrowRight,Boxes,ChartColumn,ClipboardCheck,ClipboardList,Gift,MapPin,Package,Plus,RefreshCw,Search,Settings2,TriangleAlert,Warehouse} from 'lucide-react';
import {loadPackDirectory,loadPackView,savePackAction} from '@/app/actions/aldeem-packaging';
import {usePreviewWarehouseRights} from './people/preview-warehouse-rights';
import {type EntryOperation,type PackData,type PackSite,type PackView} from '@/lib/aldeem/packaging';
import {WarehouseSettings,PackagingStaff,PackagingItems,CountForm,MovementEntry} from './packaging-forms';
import {PackReport} from './packaging-report';
import {BundleWorkspace,SalesRequisitions} from './packaging-bundles';
import {useAldeemInventoryPreferences} from './use-inventory-preferences';
import s from './packaging.module.css';
import { AldeemSkeleton } from '@/components/aldeem/skeleton';
import { AldeemReportExport } from '@/components/aldeem/report-export';
import { useAldeemAutoLoad } from './use-auto-load';
import { useAldeemConfirm } from './use-confirm';

type ReadView=Exclude<PackView,'entry'>;
const tabs: [ReadView,string][]=[['stock','رصيد المخزون'],['items','الأصناف والموردون'],['count','الجرد'],['bundles','التجميع والتفكيك'],['sales','أذون صرف المبيعات'],['alerts','إعادة الطلب'],['report','التقارير'],['settings','إعدادات المستودع']];
const icons={stock:Boxes,items:Package,count:ClipboardList,bundles:Gift,sales:ClipboardCheck,alerts:TriangleAlert,report:ChartColumn,settings:Settings2,staff:Settings2,entry:ArrowDownToLine};
export type DirectoryResponse = ReturnType<typeof loadPackDirectory>;
type DirectoryResult = Awaited<DirectoryResponse>;

// Owned by one mounted dashboard. Nothing is persisted or shared between sessions.
export function createDirectoryReader(initial?: DirectoryResponse) {
  let cached: DirectoryResponse | undefined;
  let expiresAt = 0;
  function remember(response: DirectoryResponse) {
    cached = response;
    expiresAt = Infinity;
    const settle = (result?: DirectoryResult) => {
      if (cached !== response) return;
      expiresAt = result?.ok ? Date.now() + 30_000 : 0;
    };
    void response.then(settle, () => settle());
    return response;
  }
  // React's streamed thenable does not return a chainable promise from .then().
  if (initial) remember(Promise.resolve(initial));
  return {
    read(force = false) {
      return !force && cached && Date.now() < expiresAt ? cached : remember(loadPackDirectory());
    },
    update(sites: PackSite[]) {
      remember(Promise.resolve({ok:true, data:sites}));
    },
  };
}

type DirectoryProps = {directory?:ReturnType<typeof createDirectoryReader>; initialResult?:DirectoryResult};
export function PackagingWorkspace({section='inventory-warehouses',directory,initialResult}:DirectoryProps & {section?:string}){
  if(section==='inventory-warehouses')return <WarehouseDirectory directory={directory} initialResult={initialResult}/>;
  return <WarehouseDetail section={section}/>;
}

function WarehouseDirectory({directory,initialResult}:DirectoryProps){
  const [rawSites,setSites]=useState<PackSite[]>(initialResult?.ok ? initialResult.data : []);
  // «الدخول بالنيابة»: the owner sees only the warehouses and rights given to the employee being previewed
  const asEmployee=usePreviewWarehouseRights();
  const sites=asEmployee?asEmployee(rawSites):rawSites;
  const [selected,setSelected]=useState<PackSite|null>(null);
  const [search,setSearch]=useState(''),[error,setError]=useState(initialResult?.ok===false ? initialResult.message : ''),[notice,setNotice]=useState('');
  const [version,setVersion]=useState(0),[loading,setLoading]=useState(!initialResult);
  const [creation,setCreation]=useState<PackData|null>(null),[busy,setBusy]=useState(false);
  const lock=useRef(false),request=useRef<{body:string;id:string}|null>(null);
  const directoryRead=useRef<{version:number;directory:DirectoryProps['directory'];response:DirectoryResponse}|null>(null);
  useEffect(()=>{
    if(version===0 && initialResult)return;
    let current=true;
    setLoading(true);setError('');
    if(directoryRead.current?.version!==version || directoryRead.current.directory!==directory){
      directoryRead.current={version,directory,response:directory ? directory.read(version>0) : loadPackDirectory()};
    }
    directoryRead.current.response.then(result=>{
      if(!current)return;
      if(result.ok)setSites(result.data);
      else {setSites([]);setError(result.message);}
    }).catch(()=>{if(current){setSites([]);setError('تعذر الاتصال بدليل المستودعات');}})
      .finally(()=>{if(current)setLoading(false);});
    return ()=>{current=false;};
  },[version,directory,initialResult]);
  const owner=sites.find(site=>site.rights.includes('owner'));
  async function add(){
    if(!owner||lock.current)return;
    lock.current=true;setBusy(true);setError('');setNotice('');
    try{
      const result=await loadPackView('settings',owner.id);
      if(!result.ok)throw Error(result.message);
      setCreation(result.data);
    }catch(e){setError(e instanceof Error?e.message:'تعذر فتح نموذج المستودع');}
    finally{lock.current=false;setBusy(false);}
  }
  async function create(_action:string,payload:Record<string,unknown>){
    if(lock.current)return;
    lock.current=true;setBusy(true);setError('');
    const body=JSON.stringify(payload);
    if(request.current?.body!==body)request.current={body,id:crypto.randomUUID()};
    try{
      const result=await savePackAction(request.current.id,'warehouse',payload);
      if(!result.ok)throw Error(result.message);
      request.current=null;setSearch('');setCreation(null);setLoading(true);
      setNotice('تمت إضافة المستودع');setVersion(n=>n+1);
    }catch(e){setError(e instanceof Error?e.message:'تعذر حفظ المستودع');}
    finally{lock.current=false;setBusy(false);}
  }
  if(selected)return <WarehouseDetail key={selected.id} site={selected} section="inventory-warehouses" back={()=>{
    setSelected(null);setNotice('');
  }} updatedSites={next=>{setSites(next);directory?.update(next);}}/>;
  const visible=sites.filter(site=>(site.name+' '+site.address).includes(search.trim()));
  return <section dir="rtl" className={s.page} aria-label="دليل المستودعات">
    {creation?<><button type="button" className={s.back} disabled={busy} onClick={()=>{setCreation(null);setError('');}}><ArrowRight/> دليل المستودعات</button>
      <h2>إضافة مستودع</h2><fieldset className={s.content} disabled={busy}><WarehouseSettings data={creation} save={create} create/></fieldset></>:
      <><div className={s.directoryHeading}><div className={s.titleGroup}><span className={s.mark}><Warehouse/></span><div><h2>دليل المستودعات</h2><p>اختر المستودع لإدارة مخزونه وحركاته</p></div></div>
        {owner&&<button type="button" className={s.main} disabled={busy||loading} onClick={()=>void add()}><Plus/> إضافة مستودع</button>}</div>
      <div className={s.directoryTools}><label className={s.search}><Search/><input aria-label="بحث في المستودعات" type="search" placeholder="بحث بالاسم أو الموقع" value={search} onChange={e=>setSearch(e.target.value)}/></label>
        <button type="button" disabled={loading||busy} onClick={()=>setVersion(n=>n+1)}><RefreshCw/> {error?'إعادة المحاولة':'تحديث الدليل'}</button>
        <AldeemReportExport disabled={loading||!visible.length} build={()=>({title:'دليل المستودعات',filters:[search.trim()?`البحث: ${search.trim()}`:null],
          columns:['المستودع','الفرع','الموقع'],rows:visible.map(site=>[site.name,site.branchName||null,site.address||(site.lat!=null?'الموقع محدد على الخريطة':null)])})}/></div>
      <div className={s.cards} aria-busy={loading}>
        {visible.map(site=><button type="button" key={site.id} className={s.siteCard} disabled={busy||loading} onClick={()=>{setError('');setSelected(site);}}>
          <span className={s.siteIcon}><Warehouse/></span><strong>{site.name}</strong><span className={s.location}><MapPin/>{site.address||(site.lat!=null?'الموقع محدد على الخريطة':'لم يُحدد الموقع')}</span><span className={s.cardLink}>فتح المستودع <ArrowLeft/></span></button>)}</div>
      {loading&&<AldeemSkeleton label="جار قراءة دليل المستودعات" rows={3} />}
      {!loading&&!error&&!visible.length&&<div className={s.empty}><span><Warehouse/></span><h3>{sites.length?'لا توجد مستودعات مطابقة للبحث':'لا توجد مستودعات مسندة لهذا الحساب'}</h3><p>{sites.length?'غيّر كلمة البحث':owner?'أضف أول مستودع من زر إضافة مستودع':'تظهر هنا المستودعات التي أُعطيت لك صلاحية عليها'}</p></div>}</>}
    {error&&<p role="alert" className={s.error}>{error}</p>}{notice&&<p role="status" className={s.notice}>{notice}</p>}
  </section>;
}

function WarehouseDetail({section,site,back,updatedSites}:{section:string;site?:PackSite;back?:()=>void;updatedSites?:(sites:PackSite[])=>void}){
  const staff=section==='employee-warehouse-access',finance=section==='finance-warehouse-report';
  const initial:PackView=staff?'staff':finance?'report':'stock';
  const [view,setView]=useState<PackView>(initial),[data,setData]=useState<PackData|null>(null),[busy,setBusy]=useState(false);
  const [operation,setOperation]=useState<EntryOperation>('receipt');
  const [error,setError]=useState(''),[notice,setNotice]=useState(''),[refresh,setRefresh]=useState(0);
  const guard=useRef(false),retry=useRef<{body:string;request:string}|null>(null);
  const [ask,confirmation]=useAldeemConfirm();
  // «تجميع المنتجات وتفكيكها», «اعتماد إذن المبيعات الآجلة» and «إظهار الكمية المحجوزة والمتاحة» from the inventory settings
  const preferences=useAldeemInventoryPreferences(!staff&&!finance);
  const choices=staff?[['staff','عرض الموظفين'] as const]:finance?[['report','عرض التقرير'] as const,['alerts','تنبيهات إعادة الطلب'] as const]:tabs;
  async function read(next:ReadView,warehouse?:string){
    const response=await loadPackView(next,warehouse);
    if(!response.ok)throw Error(response.message);
    setData(response.data);updatedSites?.(response.data.sites);setView(next);setRefresh(n=>n+1);
  }
  async function open(next:ReadView,warehouse=data?.site.id??site?.id){
    if(guard.current)return;
    guard.current=true;setBusy(true);setError('');setNotice('');
    try{await read(next,warehouse);}catch(e){setError(e instanceof Error?e.message:'تعذر الاتصال');}
    finally{guard.current=false;setBusy(false);}
  }
  async function save(action:string,payload:Record<string,unknown>){
    if(guard.current)return;
    guard.current=true;setBusy(true);setError('');setNotice('');
    const body=JSON.stringify([action,payload]);
    if(retry.current?.body!==body)retry.current={body,request:crypto.randomUUID()};
    try{
      const res=await savePackAction(retry.current.request,action,payload);
      if(!res.ok)throw Error(res.message);
      setNotice(action==='count'?'تم تسجيل العد وبانتظار الاعتماد':action==='deliver_sale'?'تم صرف الإذن من المستودع':action==='reject_sale'?'تم رفض الإذن وإلغاء الحجز':'تم حفظ العملية');
      // Retain the request ID until the new state is on screen, including after a lost response.
      if(view==='entry')setRefresh(n=>n+1);
      else await read(view,action==='warehouse'?res.data:data?.site.id);
      retry.current=null;
    }catch(e){setError(e instanceof Error?e.message:'تعذر الاتصال');}
    finally{guard.current=false;setBusy(false);}
  }
  // The page opens with its first view; the other tabs read when chosen
  useAldeemAutoLoad(()=>open(initial as ReadView),true);
  async function cancelCount(document:string,name:string){
    if(!data||!await ask(`إلغاء ورقة جرد ${name}؟ لا يتغير الرصيد وتحتاج عدًا جديدًا`,'إلغاء ورقة الجرد'))return;
    await save('cancel_count',{warehouse:data.site.id,document});
  }
  const asEmployee=usePreviewWarehouseRights();
  const shownSite=data?.site??site;
  const rights=shownSite&&asEmployee?asEmployee([shownSite])[0]?.rights??[]:shownSite?.rights;
  function allowed(v:PackView){
    if(v==='bundles'&&preferences?.bundlesEnabled!==true||v==='sales'&&preferences?.salesRequisitions!==true)return false;
    if(!rights)return true;
    switch(v){
      case 'settings': case 'staff': return rights.includes('owner');
      case 'entry': return rights.some(k=>['owner','issue','receipt'].includes(k));
      case 'count': return rights.includes('count')||rights.includes('approve');
      case 'items': case 'report': return rights.includes(v);
      case 'bundles': return rights.includes('owner')||rights.includes('issue')&&rights.includes('receipt');
      case 'sales': return rights.includes('owner')||rights.includes('approve');
      default: return true;
    }
  }
  const low=data?.items.filter(item=>item.minimum>0 && item.quantity<=item.minimum).length??0;
  return <section dir="rtl" className={s.page} aria-label={staff?'صلاحيات المستودعات':finance?'التقرير المالي للمستودعات':'مستودعات الديم'}>
    {site?<><button type="button" className={s.back} disabled={busy} onClick={back}><ArrowRight/> دليل المستودعات</button>
      <div className={s.hero}><div className={s.titleGroup}><span className={s.heroIcon}><Warehouse/></span><div><h2>{data?.site.name??site.name}</h2><p><MapPin/>{(data?.site??site).address||((data?.site??site).lat!=null?'الموقع محدد على الخريطة':'لم يُحدد الموقع')}</p></div></div>
      <div className={s.heroActions}>{(['receipt','issue'] as const).filter(kind=>rights?.includes(kind)).map(kind=><button key={kind} disabled={busy} onClick={()=>{setOperation(kind);setView('entry');setError('');setNotice('');}}>{kind==='receipt'?<ArrowDownToLine/>:<ArrowUpFromLine/>}{kind==='receipt'?'تسجيل وارد':'تسجيل صادر'}</button>)}</div></div>
      {view==='stock'&&<dl className={s.metrics}>{[['الأصناف المسجلة',data?.items.length],['قيمة المخزون',data&&new Intl.NumberFormat('ar-SA',{style:'currency',currency:'SAR'}).format(data.items.reduce((sum,item)=>sum+Number(item.value),0))],['أصناف عند حد الطلب',data&&low]].map(([label,value])=><div key={label}><dt>{label}</dt><dd>{value??'—'}</dd></div>)}</dl>}</>:
    <><div className={s.hero} data-aldeem-report><div className={s.titleGroup}><span className={s.heroIcon}><Warehouse/></span><div><h2>{staff?'صلاحيات المستودعات':'تقرير مخزون المستودعات'}</h2>{data&&<p>{data.site.name}</p>}</div></div>
      {data&&<label className={s.heroSelect}>المستودع<select disabled={busy} value={data.site.id} onChange={e=>void open(initial,e.target.value)}>{data.sites.filter(w=>view!=='report'||w.id===data.site.id||w.rights.some(r=>r==='report'||r==='owner')).map(w=><option key={w.id} value={w.id}>{w.name}</option>)}</select></label>}</div>
      {data&&!staff&&<dl className={s.metrics}>{[['الأصناف المسجلة',data.items.length.toLocaleString('ar-SA')],['قيمة المخزون',new Intl.NumberFormat('ar-SA',{style:'currency',currency:'SAR'}).format(data.items.reduce((sum,item)=>sum+Number(item.value),0))],['أصناف عند حد الطلب',low.toLocaleString('ar-SA')]].map(([label,value])=><div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>}</>}
    <nav className={s.operations} aria-label="عمليات المستودع">{choices.filter(([id])=>allowed(id)).map(([id,name])=>{const Icon=icons[id];return <button type="button" key={id} disabled={busy} aria-pressed={!!data&&view===id} onClick={()=>void open(id)}><Icon/>{name}</button>;})}</nav>
    {busy&&!data&&<AldeemSkeleton label="جار تحميل بيانات المستودع" rows={4} />}{busy&&data&&<p role="status" className={s.muted}>جار تنفيذ الطلب</p>}{error&&<p role="alert" className={s.error}>{error}</p>}{notice&&<p role="status" className={s.notice}>{notice}</p>}
    {!busy&&!data&&error&&<button type="button" onClick={()=>void open(initial as ReadView)}>إعادة المحاولة</button>}
    {low>0 && view!=='alerts'&&view!=='entry'&&<p role="status"><button type="button" disabled={busy} onClick={()=>void open('alerts')}>تنبيه إعادة الطلب · {low} أصناف عند الحد الأدنى أو دونه</button></p>}
    {view==='entry'&&site&&<fieldset className={s.content} disabled={busy} key={refresh}><h3>إدخال حركة مخزون</h3><MovementEntry site={data?.site??site} operation={operation} setOperation={setOperation} save={save}/></fieldset>}
    {data&&view!=='entry'&&<fieldset className={s.content} disabled={busy} key={refresh}>
      {['stock','report','alerts'].includes(view)&&<PackReport data={data} history={view==='report'} alerts={view==='alerts'} reserved={preferences?.showAvailableStock===true}/>}
      {view==='bundles'&&<BundleWorkspace data={data} save={save}/>}
      {view==='sales'&&<SalesRequisitions data={data} save={save}/>}
      {view==='settings'&&<WarehouseSettings data={data} save={save}/>}
      {view==='staff'&&<PackagingStaff data={data} save={save}/>}
      {view==='items'&&<PackagingItems data={data} save={save}/>}
      {view==='count'&&<>{data.site.rights.includes('count')&&<CountForm data={data} save={save}/>}
        {data.site.rights.includes('approve')&&<><h3>الجرد بانتظار الاعتماد</h3>{data.pending.length?data.pending.map(r=><div key={r.id} className={s.count}><strong>{r.name}</strong><span>{r.date} · المسجل {r.expected} · الفعلي {r.quantity}</span><div className={s.countActions}><button type="button" className={s.main} onClick={()=>void save('approve',{warehouse:data.site.id,document:r.id})}>اعتماد الجرد</button><button type="button" className={s.danger} onClick={()=>void cancelCount(r.id,r.name)}>إلغاء ورقة الجرد</button></div></div>):<p>لا توجد أوراق جرد بانتظار الاعتماد</p>}</>}</>}
    </fieldset>}
    {confirmation}
  </section>;
}
