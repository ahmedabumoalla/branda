'use client';
import dynamic from 'next/dynamic';
import {useCallback,useRef,useState} from 'react';
import {Boxes,UtensilsCrossed} from 'lucide-react';
import {useRouter} from '@/components/erp/navigation';
import {readMndRecord,readMndScope,saveMndStocktaking} from '@/app/actions/mnd-stocktaking';
import {mndKindLabels,mndScopeLabels,type MndOverview,type MndRecord,type MndScope,type MndScopeData} from '@/lib/erp/mnd-stocktaking';
import type {BranchScope} from '@/lib/erp/branches';
import s from './inventory.module.css';
import m from './mnd-stocktaking.module.css';

const MndStocktakingPrint=dynamic(()=>import('./mnd-stocktaking-print'),{ssr:false});
const qty=(v:unknown)=>v==null||v===''?'—':Number(v).toLocaleString('ar-SA',{maximumFractionDigits:3});
const when=(v:string)=>new Date(v).toLocaleString('ar-SA',{timeZone:'Asia/Riyadh',dateStyle:'medium',timeStyle:'short'});
const today=()=>new Date().toLocaleDateString('en-CA',{timeZone:'Asia/Riyadh'});
type Mode='list'|'opening'|'reconciliation';
type Row={id:string;name:string;detail:string;unit:string;quantity:number|null;since:string|null};

/** MND stocktaking: menu items tracked from their opening count and sales, stock items through the original inventory */
export function MndStocktaking({overview,cafeId,cafeName,branchScope}:{overview:MndOverview;cafeId:string;cafeName:string;branchScope:BranchScope|null}){
  const router=useRouter();
  const [scope,setScope]=useState<MndScope|null>(null),[data,setData]=useState<MndScopeData|null>(null),[mode,setMode]=useState<Mode>('list');
  const [inputs,setInputs]=useState<Record<string,string>>({}),[apply,setApply]=useState(true),[note,setNote]=useState(''),[query,setQuery]=useState('');
  const [busy,setBusy]=useState(false),[error,setError]=useState(''),[status,setStatus]=useState('');
  const [record,setRecord]=useState<MndRecord|null>(null),[printing,setPrinting]=useState<MndRecord|null>(null);
  const retry=useRef<{body:string;id:string}|null>(null);

  async function open(next:MndScope,warehouseId?:string){
    setBusy(true);setError('');setStatus('');setRecord(null);
    const result=await readMndScope(next,warehouseId).catch(()=>({ok:false as const,message:'تعذر تحميل الأصناف'}));
    setBusy(false);
    if(!result.ok){setError(result.message);return;}
    setScope(next);setData(result.data);setMode('list');setInputs({});
  }
  async function show(id:string,print=false){
    setBusy(true);setError('');
    const result=await readMndRecord(id).catch(()=>({ok:false as const,message:'تعذر تحميل سجل الجرد'}));
    setBusy(false);
    if(!result.ok){setError(result.message);return;}
    if(print)setPrinting(result.data);else setRecord(result.data);
  }
  async function save(kind:'opening'|'snapshot'|'reconciliation'){
    if(!scope||!data)return;
    const lines=kind==='snapshot'?[]:Object.entries(inputs).filter(([,v])=>v.trim()!=='').map(([id,v])=>({id,quantity:Number(v)}));
    if(lines.some(l=>!Number.isFinite(l.quantity)||l.quantity<0)){setError('أدخل كميات صحيحة من صفر فأكثر');return;}
    if(kind!=='snapshot'&&!lines.length){setError('أدخل كمية صنف واحد على الأقل');return;}
    const payload={scope,kind,apply,note,warehouseId:data.scope==='stock'?data.warehouseId:'',effectiveOn:today(),lines,branchScope};
    const body=JSON.stringify(payload);
    if(retry.current?.body!==body)retry.current={body,id:crypto.randomUUID()};
    setBusy(true);setError('');setStatus('');
    const result=await saveMndStocktaking({...payload,requestId:retry.current.id}).catch(()=>({ok:false as const,message:'تعذر الاتصال أعد المحاولة بنفس البيانات'}));
    setBusy(false);
    if(!result.ok){setError(result.message);return;}
    retry.current=null;
    setStatus(`حُفظ ${mndKindLabels[kind]} رقم ${result.data.number}`);
    router.refresh();
    if(kind==='snapshot')await show(result.data.id,true);
    else{await open(scope,data.scope==='stock'?data.warehouseId:undefined);await show(result.data.id);}
  }
  const donePrint=useCallback((message?:string)=>{setPrinting(null);if(message)setError(message);},[]);

  const rows:Row[]=!data?[]:data.scope==='menu'?data.rows.map(r=>({id:r.id,name:r.name,detail:r.category??'',unit:'',quantity:r.quantity,since:r.baselineAt})):data.rows.map(r=>({id:r.id,name:r.name,detail:r.sku,unit:r.unit,quantity:Number(r.quantity),since:null}));
  const shown=rows.filter(r=>`${r.name} ${r.detail}`.toLocaleLowerCase().includes(query.toLocaleLowerCase()));

  return <main className={s.page}>
    <header className={s.header}><div><h1>جرد المخزون{scope?` / ${mndScopeLabels[scope]}`:''}</h1><p className={s.muted}>{cafeName}</p></div>
      {scope&&<div className={s.actions}><button type="button" className={s.button} disabled={busy} onClick={()=>{setScope(null);setData(null);setRecord(null);}}>كل الأقسام</button></div>}</header>
    {error&&<p className={s.error} role="alert">{error}</p>}
    {status&&<p className={s.muted} role="status">{status}</p>}
    {!scope&&<div className={m.tiles}>
      <button type="button" className={m.tile} disabled={busy} onClick={()=>open('menu')}><span className={m.tileIcon}><UtensilsCrossed size={26} aria-hidden="true"/></span><strong>أصناف المنيو</strong><span>{qty(overview.menuCount)} صنف منها {qty(overview.menuCounted)} بجرد افتتاحي</span></button>
      <button type="button" className={m.tile} disabled={busy} onClick={()=>open('stock')}><span className={m.tileIcon}><Boxes size={26} aria-hidden="true"/></span><strong>الأصناف المخزنية</strong><span>{qty(overview.stockCount)} صنف من كتالوج المخزون</span></button>
    </div>}
    {scope&&data&&<section className={s.panel}>
      <div className={m.toolbar}>
        <button type="button" className={s.primary} disabled={busy} onClick={()=>save('snapshot')}>جرد المخزون</button>
        <button type="button" className={mode==='opening'?s.primary:s.button} disabled={busy} onClick={()=>{setMode('opening');setInputs({});}}>الجرد الافتتاحي</button>
        <button type="button" className={mode==='reconciliation'?s.primary:s.button} disabled={busy} onClick={()=>{setMode('reconciliation');setInputs({});}}>مطابقة الجرد</button>
        {data.scope==='stock'&&data.warehouses.length>1&&<select className={s.search} aria-label="المستودع" value={data.warehouseId} disabled={busy} onChange={e=>open('stock',e.target.value)}>{data.warehouses.map(w=><option key={w.id} value={w.id}>{w.name}</option>)}</select>}
        <input className={s.search} aria-label="البحث في الأصناف" placeholder="بحث باسم الصنف" value={query} onChange={e=>setQuery(e.target.value)}/>
      </div>
      {mode==='opening'&&<p className={s.muted}>{scope==='menu'?'أدخل كمية كل صنف الآن ويصبح رصيده من هذه اللحظة وتخصم منه كل عملية بيع':'تُرحل الكميات بورقة جرد في دفتر المخزون الأصلي ويصبح العدد رصيد الصنف'}</p>}
      {mode==='reconciliation'&&<><p className={s.muted}>أدخل العدد الفعلي ويحسب النظام العجز والزيادة مقابل رصيد النظام</p><label className={s.check}><input type="checkbox" checked={apply} onChange={e=>setApply(e.target.checked)}/>اعتماد العدد الفعلي رصيدًا جديدًا</label></>}
      <div className={s.tableWrap}><table className={s.table}>
        <thead><tr><th>الصنف</th>{scope==='stock'&&<th>الوحدة</th>}<th>الرصيد الحالي</th>{scope==='menu'&&<th>آخر جرد معتمد</th>}{mode!=='list'&&<th>{mode==='opening'?'الكمية الافتتاحية':'العدد الفعلي'}</th>}{mode==='reconciliation'&&<th>عجز / زيادة</th>}</tr></thead>
        <tbody>{shown.map(r=>{const value=inputs[r.id]??'';const diff=mode==='reconciliation'&&value!==''&&r.quantity!=null?Number(value)-r.quantity:null;return <tr key={r.id}>
          <td>{r.name}{r.detail&&<div className={s.muted}>{r.detail}</div>}</td>{scope==='stock'&&<td>{r.unit}</td>}
          <td>{r.quantity==null?'لم يحدد':qty(r.quantity)}</td>{scope==='menu'&&<td>{r.since?when(r.since):'—'}</td>}
          {mode!=='list'&&<td><input className={m.qty} type="number" min={0} step="0.001" inputMode="decimal" aria-label={`كمية ${r.name}`} value={value} onChange={e=>setInputs(old=>({...old,[r.id]:e.target.value}))}/></td>}
          {mode==='reconciliation'&&<td className={diff==null||diff===0?undefined:diff<0?m.short:m.excess}>{diff==null?'—':diff<0?`عجز ${qty(-diff)}`:diff>0?`زيادة ${qty(diff)}`:'مطابق'}</td>}
        </tr>;})}</tbody>
      </table></div>
      {!rows.length&&<p className={s.empty}>لا توجد أصناف في هذا القسم</p>}
      {mode!=='list'&&<div className={m.toolbar}><input className={s.search} maxLength={500} aria-label="ملاحظة" placeholder="ملاحظة اختيارية" value={note} onChange={e=>setNote(e.target.value)}/><button type="button" className={s.primary} disabled={busy} onClick={()=>save(mode)}>{mode==='opening'?'حفظ الجرد الافتتاحي':'حفظ المطابقة'}</button><button type="button" className={s.button} disabled={busy} onClick={()=>{setMode('list');setInputs({});}}>إلغاء</button></div>}
    </section>}
    {record&&<section className={s.panel}><h2>{mndKindLabels[record.kind]} #{record.number} / {mndScopeLabels[record.scope]}</h2>
      <p className={s.muted}>{when(record.countedAt)}{record.warehouseName?` / ${record.warehouseName}`:''}{record.documentCode?` / ورقة الجرد ${record.documentCode}`:''}{record.kind==='reconciliation'?(record.applied||record.documentStatus==='posted'?' / معتمد رصيدًا جديدًا':' / غير معتمد'):''}</p>
      <div className={s.tableWrap}><table className={s.table}><thead><tr><th>الصنف</th><th>رصيد النظام</th>{record.kind!=='snapshot'&&<><th>العدد</th><th>عجز / زيادة</th></>}</tr></thead>
        <tbody>{record.lines.map((l,i)=><tr key={i}><td>{l.name}{l.unit&&<span className={s.muted}> {l.unit}</span>}</td><td>{qty(l.system)}</td>{record.kind!=='snapshot'&&<><td>{qty(l.counted)}</td><td className={l.difference==null||Number(l.difference)===0?undefined:Number(l.difference)<0?m.short:m.excess}>{qty(l.difference)}</td></>}</tr>)}</tbody></table></div>
      <div className={m.toolbar}><button type="button" className={s.primary} disabled={!!printing} onClick={()=>setPrinting(record)}>طباعة حرارية ٨٠ مم</button><button type="button" className={s.button} onClick={()=>setRecord(null)}>إغلاق</button></div>
    </section>}
    {!scope&&<section className={s.panel}><h2>سجل الجرد</h2>
      {overview.records.length?<div className={s.tableWrap}><table className={s.table}><thead><tr><th>رقم</th><th>النوع</th><th>القسم</th><th>التاريخ والوقت</th><th>الأصناف</th><th>العجز</th><th>الزيادة</th><th>إجراء</th></tr></thead>
        <tbody>{overview.records.map(r=><tr key={r.id}><td>{r.number}</td><td>{mndKindLabels[r.kind]}</td><td>{mndScopeLabels[r.scope]}</td><td>{when(r.countedAt)}</td><td>{qty(r.lines)}</td><td className={r.shortage<0?m.short:undefined}>{r.kind==='snapshot'?'—':qty(r.shortage)}</td><td className={r.excess>0?m.excess:undefined}>{r.kind==='snapshot'?'—':qty(r.excess)}</td><td><button type="button" className={s.button} disabled={busy} onClick={()=>show(r.id)}>عرض</button> <button type="button" className={s.button} disabled={busy||!!printing} onClick={()=>show(r.id,true)}>طباعة</button></td></tr>)}</tbody></table></div>:<p className={s.empty}>لا توجد عمليات جرد محفوظة بعد</p>}
    </section>}
    {printing&&<MndStocktakingPrint record={printing} brandId={cafeId} brandName={cafeName} onDone={donePrint}/>}
  </main>;
}
