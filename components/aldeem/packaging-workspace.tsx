'use client';

import {useEffect,useRef,useState} from 'react';
import {ArrowDownToLine,ArrowUpFromLine,ArrowLeft,ArrowRight,Boxes,ChartColumn,ClipboardList,MapPin,Package,Plus,RefreshCw,Search,Settings2,TriangleAlert,Warehouse} from 'lucide-react';
import {loadPackDirectory,loadPackView,savePackAction} from '@/app/actions/aldeem-packaging';
import {usePreviewWarehouseRights} from './people/preview-warehouse-rights';
import {type EntryOperation,type PackData,type PackSite,type PackView} from '@/lib/aldeem/packaging';
import {WarehouseSettings,PackagingStaff,PackagingItems,CountForm,MovementEntry} from './packaging-forms';
import {PackReport} from './packaging-report';
import s from './packaging.module.css';
import { AldeemSkeleton } from '@/components/aldeem/skeleton';

type ReadView=Exclude<PackView,'entry'>;
const tabs: [ReadView,string][]=[['stock','رصيد المخزون'],['items','الأصناف والموردون'],['count','الجرد'],['alerts','إعادة الطلب'],['report','التقارير'],['settings','إعدادات المستودع']];
const icons={stock:Boxes,items:Package,count:ClipboardList,alerts:TriangleAlert,report:ChartColumn,settings:Settings2,staff:Settings2,entry:ArrowDownToLine};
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

type DirectoryProps = {openAccount?:()=>void; directory?:ReturnType<typeof createDirectoryReader>; initialResult?:DirectoryResult};
export function PackagingWorkspace({section='inventory-warehouses',openAccount,directory,initialResult}:DirectoryProps & {section?:string}){
  if(section==='inventory-warehouses')return <WarehouseDirectory openAccount={openAccount} directory={directory} initialResult={initialResult}/>;
  return <WarehouseDetail section={section} openAccount={openAccount}/>;
}

function WarehouseDirectory({openAccount,directory,initialResult}:DirectoryProps){
  const [rawSites,setSites]=useState<PackSite[]>(initialResult?.ok ? initialResult.data : []);
  // «الدخول بالنيابة»: the owner sees only the warehouses and rights given to the employee being previewed
  const asEmployee=usePreviewWarehouseRights();
  const sites=asEmployee?asEmployee(rawSites):rawSites;
  const [selected,setSelected]=useState<PackSite|null>(null);
  const [preview,setPreview]=useState(false);
  const [search,setSearch]=useState(''),[error,setError]=useState(initialResult?.ok===false ? initialResult.message : ''),[notice,setNotice]=useState('');
  const [version,setVersion]=useState(0),[loading,setLoading]=useState(!openAccount && !initialResult);
  const [creation,setCreation]=useState<PackData|null>(null),[busy,setBusy]=useState(false);
  const lock=useRef(false),request=useRef<{body:string;id:string}|null>(null);
  const directoryRead=useRef<{version:number;directory:DirectoryProps['directory'];response:DirectoryResponse}|null>(null);
  const demo=Boolean(openAccount);
  useEffect(()=>{
    if(demo || (version===0 && initialResult))return;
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
  },[demo,version,directory,initialResult]);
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
  if(demo&&preview)return <section className={s.page} dir="rtl"><button className={s.back} onClick={()=>setPreview(false)}><ArrowRight/> دليل المستودعات</button>
    <div className={s.hero}><div className={s.titleGroup}><span className={s.heroIcon}><Warehouse/></span><div><h2>مستودع الكرتون</h2><p>العرض التجريبي</p></div></div></div>
    <button className={s.main} onClick={openAccount}>فتح مستودعات الحساب الفعلي</button></section>;
  return <section dir="rtl" className={s.page} aria-label="دليل المستودعات">
    {creation?<><button className={s.back} disabled={busy} onClick={()=>{setCreation(null);setError('');}}><ArrowRight/> دليل المستودعات</button>
      <h2>إضافة مستودع</h2><fieldset className={s.content} disabled={busy}><WarehouseSettings data={creation} save={create} create/></fieldset></>:
      <><div className={s.directoryHeading}><div className={s.titleGroup}><span className={s.mark}><Warehouse/></span><div><h2>دليل المستودعات</h2><p>اختر المستودع لإدارة مخزونه وحركاته</p></div></div>
        {owner&&<button className={s.main} disabled={busy||loading} onClick={()=>void add()}><Plus/> إضافة مستودع</button>}</div>
      <div className={s.directoryTools}><label className={s.search}><Search/><input aria-label="بحث في المستودعات" type="search" placeholder="بحث بالاسم أو الموقع" value={search} onChange={e=>setSearch(e.target.value)}/></label>
        {!demo&&<button disabled={loading||busy} onClick={()=>setVersion(n=>n+1)}><RefreshCw/> تحديث الدليل</button>}</div>
      <div className={s.cards} aria-busy={loading}>
        {demo&&'مستودع الكرتون'.includes(search.trim())&&<button className={s.siteCard} onClick={()=>setPreview(true)}><span className={s.siteIcon}><Warehouse/></span><strong>مستودع الكرتون</strong><span className={s.cardLink}>فتح المستودع <ArrowLeft/></span></button>}
        {!demo&&visible.map(site=><button key={site.id} className={s.siteCard} disabled={busy||loading} onClick={()=>{setError('');setSelected(site);}}>
          <span className={s.siteIcon}><Warehouse/></span><strong>{site.name}</strong><span className={s.location}><MapPin/>{site.address||(site.lat!=null?'الموقع محدد على الخريطة':'لم يُحدد الموقع')}</span><span className={s.cardLink}>فتح المستودع <ArrowLeft/></span></button>)}</div>
      {loading&&<AldeemSkeleton label="جار قراءة دليل المستودعات" rows={3} />}
      {demo&&<button onClick={openAccount}>فتح مستودعات الحساب الفعلي</button>}
      {!demo&&!loading&&!error&&!visible.length&&<p>{sites.length?'لا توجد مستودعات مطابقة للبحث':'لا توجد مستودعات مسندة لهذا الحساب'}</p>}</>}
    {error&&<p role="alert" className={s.error}>{error}</p>}{notice&&<p role="status">{notice}</p>}
  </section>;
}

function WarehouseDetail({section,openAccount,site,back,updatedSites}:{section:string;openAccount?:()=>void;site?:PackSite;back?:()=>void;updatedSites?:(sites:PackSite[])=>void}){
  const staff=section==='employee-warehouse-access',finance=section==='finance-warehouse-report';
  const initial:PackView=staff?'staff':finance?'report':'stock';
  const [view,setView]=useState<PackView>(initial),[data,setData]=useState<PackData|null>(null),[busy,setBusy]=useState(false);
  const [operation,setOperation]=useState<EntryOperation>('receipt');
  const [error,setError]=useState(''),[notice,setNotice]=useState(''),[refresh,setRefresh]=useState(0);
  const guard=useRef(false),retry=useRef<{body:string;request:string}|null>(null);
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
      setNotice(action==='count'?'تم تسجيل العد وبانتظار الاعتماد':'تم حفظ العملية');
      // Retain the request ID until the new state is on screen, including after a lost response.
      if(view==='entry')setRefresh(n=>n+1);
      else await read(view,action==='warehouse'?res.data:data?.site.id);
      retry.current=null;
    }catch(e){setError(e instanceof Error?e.message:'تعذر الاتصال');}
    finally{guard.current=false;setBusy(false);}
  }
  const asEmployee=usePreviewWarehouseRights();
  const shownSite=data?.site??site;
  const rights=shownSite&&asEmployee?asEmployee([shownSite])[0]?.rights??[]:shownSite?.rights;
  function allowed(v:PackView){
    if(!rights)return true;
    switch(v){
      case 'settings': case 'staff': return rights.includes('owner');
      case 'entry': return rights.some(k=>['owner','issue','receipt'].includes(k));
      case 'count': return rights.includes('count')||rights.includes('approve');
      case 'items': case 'report': return rights.includes(v);
      default: return true;
    }
  }
  const low=data?.items.filter(item=>item.minimum>0 && item.quantity<=item.minimum).length??0;
  return <section dir="rtl" className={s.page} aria-label={staff?'صلاحيات المستودعات':finance?'التقرير المالي للمستودعات':'مستودعات الديم'}>
    {site?<><button type="button" className={s.back} disabled={busy} onClick={back}><ArrowRight/> دليل المستودعات</button>
      <div className={s.hero}><div className={s.titleGroup}><span className={s.heroIcon}><Warehouse/></span><div><h2>{data?.site.name??site.name}</h2><p><MapPin/>{(data?.site??site).address||((data?.site??site).lat!=null?'الموقع محدد على الخريطة':'لم يُحدد الموقع')}</p></div></div>
      <div className={s.heroActions}>{(['receipt','issue'] as const).filter(kind=>rights?.includes(kind)).map(kind=><button key={kind} disabled={busy} onClick={()=>{setOperation(kind);setView('entry');setError('');setNotice('');}}>{kind==='receipt'?<ArrowDownToLine/>:<ArrowUpFromLine/>}{kind==='receipt'?'تسجيل وارد':'تسجيل صادر'}</button>)}</div></div>
      {view==='stock'&&<dl className={s.metrics}>{[['الأصناف المسجلة',data?.items.length],['قيمة المخزون',data&&new Intl.NumberFormat('ar-SA',{style:'currency',currency:'SAR'}).format(data.items.reduce((sum,item)=>sum+Number(item.value),0))],['أصناف عند حد الطلب',data&&low]].map(([label,value])=><div key={label}><dt>{label}</dt><dd>{value??'—'}</dd></div>)}</dl>}</>:
    <header><div><h2>{staff?'صلاحيات المستودعات':'تقرير مخزون المستودعات'}</h2>{data&&<p>{data.site.name}</p>}</div>
      {data&&<label>المستودع<select disabled={busy} value={data.site.id} onChange={e=>void open(initial,e.target.value)}>{data.sites.map(w=><option key={w.id} value={w.id}>{w.name}</option>)}</select></label>}</header>}
    {openAccount?<button type="button" className={s.main} onClick={openAccount}>فتح مستودعات الحساب الفعلي</button>:<>
    <nav className={s.operations} aria-label="عمليات المستودع">{choices.filter(([id])=>allowed(id)).map(([id,name])=>{const Icon=icons[id];return <button type="button" key={id} disabled={busy} aria-pressed={!!data&&view===id} onClick={()=>void open(id)}><Icon/>{name}</button>;})}</nav>
    {busy&&<p role="status">جار تنفيذ الطلب</p>}{error&&<p role="alert" className={s.error}>{error}</p>}{notice&&<p role="status">{notice}</p>}
    {low>0 && view!=='alerts'&&view!=='entry'&&<p role="status"><button type="button" disabled={busy} onClick={()=>void open('alerts')}>تنبيه إعادة الطلب · {low} أصناف عند الحد الأدنى أو دونه</button></p>}
    {view==='entry'&&site&&<fieldset className={s.content} disabled={busy} key={refresh}><h3>إدخال حركة مخزون</h3><MovementEntry site={data?.site??site} operation={operation} setOperation={setOperation} save={save}/></fieldset>}
    {data&&view!=='entry'&&<fieldset className={s.content} disabled={busy} key={refresh}>
      {['stock','report','alerts'].includes(view)&&<PackReport data={data} history={view==='report'} alerts={view==='alerts'}/>}
      {view==='settings'&&<WarehouseSettings data={data} save={save}/>}
      {view==='staff'&&<PackagingStaff data={data} save={save}/>}
      {view==='items'&&<PackagingItems data={data} save={save}/>}
      {view==='count'&&<>{data.site.rights.includes('count')&&<CountForm data={data} save={save}/>}
        {data.site.rights.includes('approve')&&<><h3>الجرد بانتظار الاعتماد</h3>{data.pending.length?data.pending.map(r=><div key={r.id} className={s.count}><strong>{r.name}</strong><span>{r.date} · المسجل {r.expected} · الفعلي {r.quantity}</span><button type="button" onClick={()=>void save('approve',{warehouse:data.site.id,document:r.id})}>اعتماد الجرد</button><button type="button" onClick={()=>void save('cancel_count',{warehouse:data.site.id,document:r.id})}>إلغاء ورقة الجرد</button></div>):<p>لا توجد أوراق جرد بانتظار الاعتماد</p>}</>}</>}
    </fieldset>}</>}
  </section>;
}
