"use client";

import { TaxInvoiceAction } from "./tax-counter-workspace";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { readAldeemPos, readPointActivity, readPointConfiguration, savePointConfiguration } from "@/app/actions/aldeem-pos";
import { openCounterBook, readCounters } from "@/lib/aldeem/counter-definition";
import type { AldeemPoint, AldeemPosRegister } from "@/lib/aldeem/pos";
import type { CounterBinding, PointConfiguration, PosEvent, PosTerminal } from "@/lib/aldeem/pos-operations";
import { SettingHelp } from "./counter-help";
import s from "./counter-definitions.module.css";
import { usePageCan } from "@/components/aldeem/people/page-capability";
import { AldeemSkeleton } from "./skeleton";
import { cachedAldeem, invalidateAldeem, peekAldeem } from "@/lib/aldeem/client-cache";

type Props = { section: string; go: (id: string) => void };
const money = new Intl.NumberFormat("ar-SA", { style: "currency", currency: "SAR" });
const actions: Record<string,string> = { sale: "بيع", refund: "مرتجع", shift_open: "فتح وردية", shift_close: "إقفال وردية", prices: "تعديل الأسعار", point: "إعداد نقطة البيع", settings_network: "تعريف شبكة بنكية", settings_sellers: "تعديل ربط البائعين" };

function Activity({ point, transactions }: { point?: string; transactions: boolean }) {
  const [offset,setOffset]=useState(0), [retry,setRetry]=useState(0);
  const [rows,setRows]=useState<PosEvent[] | null>(null), [error,setError]=useState("");
  useEffect(() => {
    if (!point) return;
    let current=true; setRows(null); setError("");
    readPointActivity(point,transactions,offset).then(r=>{if(current){if(r.ok)setRows(r.data);else setError(r.message);}}).catch(()=>{if(current)setError("تعذر تحميل السجل");});
    return ()=>{current=false;};
  },[point,transactions,offset,retry]);
  return <section aria-label={transactions?"معاملات نقطة البيع":"حركة الكاونتر"}>
    <div className={s.actions}><button type="button" disabled={!point} onClick={()=>setRetry(n=>n+1)}>تحديث السجل</button></div>
    {!point ? <p className={s.hint}>اختر نقطة البيع لعرض سجلها</p> : error ? <p role="alert" className={s.alert}>{error}</p> : !rows ? <AldeemSkeleton label="جار تحميل السجل" rows={4} /> : rows.length === 0 ? <p className={s.hint}>لا توجد حركات مسجلة لهذه النقطة</p> : <div className={s.eventScroll} role="region" aria-label="سجل الحركات" tabIndex={0}><table className={s.eventTable}><thead><tr>{["التاريخ","الحركة","المستند","البائع","العميل","طريقة الدفع","الشبكة أو الحساب","مجموعة العميل","الرقم الضريبي للعميل","شركة التوصيل","قيمة المستند"].map(h=><th key={h}>{h}</th>)}</tr></thead><tbody>
      {rows?.slice(0,50).map(r=><tr key={r.id}><td>{new Date(r.at).toLocaleString("ar-SA",{timeZone:"Asia/Riyadh"})}</td><td>{actions[r.action]??r.action}</td><td>{r.number??"—"}{r.action==="sale"&&<TaxInvoiceAction doc={r.id}/>}</td><td>{r.seller||"—"}</td><td>{r.customer||"—"}</td><td>{r.method==="cash"?"نقدي":r.method==="card"?"شبكة":"—"}</td><td>{r.network||r.account||"—"}</td><td>{r.directory?.customer?.groupName||"—"}</td><td><bdi>{r.directory?.customer?.taxNumber||"—"}</bdi></td><td>{r.directory?.company?.name||"—"}</td><td>{r.total!=null?money.format(r.total):"—"}</td></tr>)}
    </tbody></table></div>}
    {point&&<div className={s.actions}><button type="button" disabled={!offset||!rows} onClick={()=>setOffset(v=>v-50)}>السابق</button><button type="button" disabled={!rows||rows.length<=50} onClick={()=>setOffset(v=>v+50)}>التالي</button></div>}
  </section>;
}

const blankNetwork = (): PosTerminal => ({id:"", name:"", bank:"", accountId:"", active:true});
function PointEditor({ point, section, userId, go }: Props & {point?:AldeemPoint;userId?:string}) {
  const canEdit = usePageCan("pos-main-settings").can("update");
  const [config,setConfig]=useState<PointConfiguration|null>(null), [retry,setRetry]=useState(0);
  const [savedCounters,setSavedCounters]=useState<CounterBinding[]>([]), [counter,setCounter]=useState(""), [selected,setSelected]=useState<string[]>([]);
  const [terminal,setTerminal]=useState<PosTerminal>(blankNetwork), [error,setError]=useState(""), [notice,setNotice]=useState(""), [busy,setBusy]=useState(false);
  const lock=useRef(false), request=useRef({key:"",id:""});
  useEffect(()=>{
    if (!point || !userId) return;
    let active=true; setConfig(null);setError("");
    readPointConfiguration(point.id).then(r=>{
      if(!active)return;
      if(!r.ok){setError(r.message);return;}
      setConfig(r.data);setSelected(r.data.assigned);setCounter(r.data.counter?.id??"");setTerminal(blankNetwork());
    }).catch(()=>{if(active)setError("تعذر تحميل إعدادات النقطة");});
    if(section!=="pos-setting-networks") void (async()=>{
      const db=await openCounterBook("account:"+userId,false);
      try {const list=await readCounters(db); if(active)setSavedCounters(list.filter(c=>c.center===point.branchId).map(({id,name,number,center,deliveryCompanies})=>({id,name,number,center,deliveryEnabled:deliveryCompanies})));} finally{db.close();}
    })().catch(()=>{if(active)setError("تعذرت قراءة تعريفات الكاونترات المحفوظة على الجهاز");});
    return ()=>{active=false;};
  },[point,userId,retry,section]);
  const choices=[...savedCounters]; if(config?.counter&&!choices.some(c=>c.id===config.counter!.id)) choices.push(config.counter);
  const network=section==="pos-setting-networks";
  async function save(e:FormEvent){e.preventDefault();if(!point||!config||lock.current)return;
    const body=network?{...terminal,id:terminal.id||null}:{counter:choices.find(c=>c.id===counter)??null,employees:selected};
    const key=JSON.stringify([point.id,config.revision,body]);
    if(request.current.key!==key)request.current={key,id:crypto.randomUUID()};
    const payload=network?{...terminal,id:terminal.id||request.current.id}:body;
    lock.current=true;setBusy(true);setNotice("");setError("");
    try{const r=await savePointConfiguration(point.id,config.revision,network?"network":"sellers",payload,request.current.id);
      if(!r.ok){setError(r.message);return;}
      setNotice("تم حفظ الإعداد");request.current={key:"",id:""};setRetry(v=>v+1);
    }catch{setError("تعذر تأكيد الحفظ أعد المحاولة بنفس البيانات");}
    finally{lock.current=false;setBusy(false);}
  }
  return <>
    {error&&<p role="alert" className={s.alert}>{error} <button type="button" onClick={()=>setRetry(n=>n+1)}>تحديث البيانات</button></p>}
    {notice&&<p role="status" className={s.notice}>{notice}</p>}
    {!point&&<p className={s.hint}>اختر نقطة البيع لعرض إعداداتها</p>}
    {point&&!config&&!error&&<AldeemSkeleton label="جار تحميل إعدادات النقطة" rows={3}/>}
    <form onSubmit={save}><fieldset disabled={busy || !config} className={s.form}>
      {network?<fieldset><legend>شبكات التحصيل</legend><div className={s.grid}>
        <div className={s.field}><SettingHelp label="الشبكات المحفوظة" explanation="اختر جهاز دفع مسجلًا لتعديل حساب تحصيله أو اختر شبكة جديدة لإضافة جهاز"><label htmlFor="saved-terminal">الشبكات المحفوظة</label></SettingHelp><select id="saved-terminal" value={terminal.id} onChange={e=>setTerminal(config?.networks.find(n=>n.id===e.target.value)??blankNetwork())}><option value="">شبكة جديدة</option>{config?.networks.map(n=><option key={n.id} value={n.id}>{n.name} — {n.bank}</option>)}</select></div>
        <div className={s.field}><SettingHelp label="اسم جهاز الشبكة" explanation="اسم يميّز جهاز الدفع عند التحصيل، مثل جهاز الكاونتر الأول"><label htmlFor="pos-terminal">اسم جهاز الشبكة</label></SettingHelp><input id="pos-terminal" required maxLength={100} value={terminal.name} onChange={e=>setTerminal({...terminal,name:e.target.value})}/></div>
        <div className={s.field}><SettingHelp label="البنك" explanation="اسم البنك الذي وفر جهاز الشبكة ويستقبل تسوياته"><label htmlFor="pos-bank">البنك</label></SettingHelp><input id="pos-bank" required maxLength={100} value={terminal.bank} onChange={e=>setTerminal({...terminal,bank:e.target.value})}/></div>
        <div className={s.field}><SettingHelp label="حساب التحصيل" explanation="الحساب المالي الذي تُسجّل فيه دفعة الفاتورة عند اختيار هذا الجهاز"><label htmlFor="pos-account">حساب التحصيل</label></SettingHelp><select id="pos-account" required value={terminal.accountId} onChange={e=>setTerminal({...terminal,accountId:e.target.value})}><option value="">اختر الحساب</option>{config?.accounts.map(a=><option key={a.id} value={a.id}>{a.name}</option>)}</select></div>
        <SettingHelp label="شبكة مفعلة للتحصيل" explanation="تظهر الشبكة المفعلة عند الدفع بالبطاقة ويحتفظ السجل بعملياتها عند إيقافها"><label className={s.flag}><input type="checkbox" checked={terminal.active} onChange={e=>setTerminal({...terminal,active:e.target.checked})}/>شبكة مفعلة للتحصيل</label></SettingHelp>
      </div></fieldset>:<fieldset><legend>الكاونتر والبائعون</legend><div className={s.field}>
        <SettingHelp label="تعريف الكاونتر" explanation="اختر تعريف الجهاز المحفوظ من نفس الفرع لربطه بنقطة البيع. يمكنك كذلك استخدام نقطة البيع باسمها الحالي"><label htmlFor="pos-device">تعريف الكاونتر</label></SettingHelp>
        <select id="pos-device" value={counter} onChange={e=>setCounter(e.target.value)}><option value="">استخدام اسم نقطة البيع</option>{choices.map(c=><option key={c.id} value={c.id}>{c.number} — {c.name}</option>)}</select>
      </div><SettingHelp label="البائعون" explanation="اختر موظفي الحساب المسموح بإسناد مبيعات هذا الكاونتر إليهم. يسجَّل البائع المختار على الفاتورة ويُستخدم في احتساب حافزه"><strong>البائعون من سجل الموظفين</strong></SettingHelp>
        {config?.employees.length===0?<p className={s.hint}>لا يوجد موظفون مسجلون متاحون لهذا الفرع <button type="button" onClick={()=>go("employee-management")}>فتح سجل الموظفين</button></p>:<div className={s.options}>{config?.employees.map(e=><label key={e.id} className={s.flag}><input type="checkbox" checked={selected.includes(e.id)} onChange={ev=>setSelected(ids=>ev.target.checked?[...ids,e.id]:ids.filter(id=>id!==e.id))}/>{e.name} · {e.code}</label>)}</div>}
      </fieldset>}
      <div className={s.actions}><button className={s.primary} type="submit" disabled={!canEdit}>{busy?"جار الحفظ":network?"حفظ الشبكة":"حفظ الربط"}</button></div>
    </fieldset></form>
  </>;
}

export function AccountPosOperations({section,go}:Props){
  // The point list opens with the page and is shared by every POS settings page for the session
  const [data,setData]=useState<AldeemPosRegister|null>(()=>peekAldeem<AldeemPosRegister>("pos:register")),[id,setId]=useState(()=>{const rows=peekAldeem<AldeemPosRegister>("pos:register")?.points??[];return rows.length===1?rows[0].id:"";}),[error,setError]=useState(""),[retry,setRetry]=useState(1);
  useEffect(()=>{if (!retry) return; let active=true;setError("");if(retry>1)invalidateAldeem("pos:register");cachedAldeem("pos:register",readAldeemPos).then(r=>{if(!active)return;if(r.ok){setData(r.data);if(r.data.points.length===1)setId(current=>current||r.data.points[0].id);}else setError(r.message);}).catch(()=>{if(active)setError("تعذر تحميل نقاط البيع");});return()=>{active=false;};},[retry]);
  const point=data?.points.find(p=>p.id===id);
  const history=section==="pos-setting-transactions"||section==="pos-setting-counter-activity";
  return <>{error&&<p role="alert" className={s.alert}>{error} <button type="button" onClick={()=>setRetry(v=>v+1)}>إعادة المحاولة</button></p>}
    {!data&&!error&&<AldeemSkeleton label="جار تحميل نقاط البيع" rows={3}/>}
    {data && !data.points.length ? <p className={s.hint}>لا توجد نقاط بيع متاحة <button type="button" onClick={()=>go("branch-pos-management")}>إدارة نقاط بيع الفروع</button></p> : data && <>
      <div className={s.toolbar}><div className={s.field}><SettingHelp label="نقطة البيع" explanation="اختر الكاونتر لتعرض إعداداته أو حركاته في الفرع"><label htmlFor="ops-point">نقطة البيع</label></SettingHelp><select id="ops-point" value={id} onChange={e=>setId(e.target.value)}><option value="">اختر نقطة البيع</option>{data?.points.map(p=><option key={p.id} value={p.id}>{p.branch} — {p.name}</option>)}</select></div></div>
      {history?<Activity key={(point?.id ?? "")+section} point={point?.id} transactions={section==="pos-setting-transactions"}/>:!data || data.canManage?<PointEditor key={(point?.id ?? "")+section} point={point} section={section} userId={data?.userId} go={go}/>:<p className={s.hint}>إدارة إعدادات الكاونتر متاحة لمسؤول نقاط البيع</p>}
    </>}
  </>;
}
