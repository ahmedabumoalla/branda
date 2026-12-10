"use client";
import {useEffect,useState} from "react";
import {taxAdminConfig,taxSetPolicy,taxSetPermission,taxInvoiceState,taxReview,taxQueue} from "@/app/actions/aldeem-cashier-tax";
import {demoGrace,demoQueue,demoReview,demoTaxState} from "@/lib/aldeem/demo-cashier-tax";
import {validBuyer,type BuyerCorrection,type TaxState,type TaxPair} from "@/lib/aldeem/cashier-tax";
import {SettingHelp} from "./counter-help";
import s from "./counter-definitions.module.css";
import { withMaintenance } from "@/lib/platform/maintenance-workspace";
import { usePageCan } from "@/components/aldeem/people/page-capability";
import { AldeemSkeleton } from "./skeleton";
import { useAldeemConfirm } from "./use-confirm";
import { readAmendmentMe } from "@/app/actions/aldeem-invoice-amendments";

export const approvalTitle="اعتماد طلب موظف بإضافة رقم ضريبي لفاتورة";
type Choice={id:string;name:string};
type Point=Choice&{hours:number;revision:number};
const changed=()=>window.dispatchEvent(new Event("aldeem-tax-queue"));
function unpack<T>(res:{ok:true;data:T}|{ok:false;message:string}){if(!res.ok)throw new Error(res.message);return res.data;}
const errorText=(err:unknown)=>err instanceof Error?err.message:"تعذر تنفيذ العملية";
export function TaxAdminSettings({demoPoints,permissions=false}:{demoPoints?:Choice[];permissions?:boolean}){
  // The counter window follows the POS settings ticks; the direct-issue list is set like the invoice approvers (aldeem_cashier_tax)
  const posSettings = usePageCan("pos-main-settings"), invoiceSettings = usePageCan("config-sales-invoices");
  const canEdit = permissions ? invoiceSettings.owner || invoiceSettings.can("update") : posSettings.can("update");
 const [points,setPoints]=useState<Point[]>([]),[staff,setStaff]=useState<(Choice&{allowed:boolean})[]>([]),[key,setKey]=useState(""),[version,setVersion]=useState(permissions ? 1 : 0);
 const [on,setOn]=useState(false),[value,setValue]=useState("1"),[unit,setUnit]=useState("1"),[error,setError]=useState(""),[notice,setNotice]=useState(""),[busy,setBusy]=useState(false);
 const demoKey=JSON.stringify(demoPoints??null);
 const [loaded,setLoaded]=useState(false);
 useEffect(()=>{if (!version) return; let active=true;setError("");setLoaded(false);
   async function load(){
    const local=JSON.parse(demoKey) as Choice[]|null;
    if(local){const rows=await Promise.all(local.map(async p=>({...p,...await demoGrace(p.id)})));if(active)setPoints(rows);}
    else{const cfg=unpack(await taxAdminConfig());if(active){setPoints(cfg.points);setStaff(cfg.staff);}}
   }
   void load().then(()=>{if(active)setLoaded(true);}).catch(e=>{if(active)setError(errorText(e));});return()=>{active=false;};
 },[demoKey,version]);
 const rows=permissions?staff:points;const row=rows.find(p=>p.id===key)??rows[0];
 const point=points.find(p=>p.id===row?.id),person=staff.find(p=>p.id===row?.id);
 useEffect(()=>{if(permissions){setOn(!!person?.allowed);return;}const h=point?.hours??0;const u=h&&h%24===0?24:1;setOn(h>0);setUnit(String(u));setValue(String(h?h/u:1));},[permissions,person,point]);
 const hours=Number(value)*Number(unit);
 async function save(){if(!row||busy)return;setBusy(true);setError("");setNotice("");try{
   if(permissions)unpack(await taxSetPermission(row.id,on));else if(point){
     if(on&&(!Number.isInteger(+value)||+value<=0||hours>2147483647))throw new Error("أدخل عددًا صحيحًا موجبًا للساعات أو الأيام ضمن المدى المتاح");
     if(demoPoints)await demoGrace(row.id,on?hours:0,point.revision);else unpack(await taxSetPolicy(row.id,on?hours:0,point.revision));
   }setNotice("تم حفظ الإعداد");setVersion(v=>v+1);
 }catch(err){setError(errorText(err));}finally{setBusy(false);}}
 return <fieldset className={s.form}><legend>{permissions?"صلاحيات التصحيح الضريبي":"إضافة الرقم الضريبي بعد الطباعة"}</legend>
   {!loaded && !error && <button type="button" disabled={version>0} onClick={()=>setVersion(v=>v+1)}>{version ? "جار تحميل الإعدادات" : "عرض إعدادات المهلة"}</button>}
   {loaded && rows.length>0&&<fieldset disabled={busy} className={s.grid}><label className={s.field}>{permissions?"حساب البائع أو الكاشير":"الكاونتر التشغيلي"}<select value={row?.id} onChange={e=>{setKey(e.target.value);setNotice("");}}>{rows.map(r=><option key={r.id} value={r.id}>{r.name}</option>)}</select></label>
   <SettingHelp label={permissions?"الإصدار المباشر":"تفعيل المهلة"} explanation={permissions?"عند الإيقاف يُرسل طلب الموظف إلى الأدمن للاعتماد":"تبدأ المدة من أول أمر طباعة مسجل للفاتورة وإعادة الطباعة تحفظ الوقت الأول"}><label className={s.flag}><input type="checkbox" checked={on} onChange={e=>setOn(e.target.checked)}/>{permissions?"السماح بإصدار التصحيح مباشرة":"تفعيل مهلة إضافة الرقم الضريبي"}</label></SettingHelp>
   {!permissions&&on&&<><label className={s.field}>مدة السماح<input type="number" min={1} max={Math.floor(2147483647/Number(unit))} value={value} onChange={e=>setValue(e.target.value)}/></label><label className={s.field}>الوحدة<select value={unit} onChange={e=>setUnit(e.target.value)}><option value="1">ساعة</option><option value="24">يوم</option></select></label></>}
   <button type="button" className={s.primary} disabled={!canEdit} onClick={()=>void save()}>{busy?"جار الحفظ":"حفظ "+(permissions?"الصلاحية":"مهلة الكاونتر")}</button>{permissions&&!canEdit&&<p className={s.hint}>يحدد الإصدار المباشر المالك أو من يملك تعديل إعدادات فواتير المبيعات</p>}</fieldset>}
   {loaded&&!rows.length&&!error&&<p className={s.hint}>{permissions?"لا يوجد بائعون أو كاشيرون مسجلون بعد":"لا توجد كاونترات تشغيلية مسجلة بعد"}</p>}{error&&<p role="alert" className={s.alert}>{error} <button type="button" onClick={()=>setVersion(v=>v+1)}>تحديث</button></p>}{notice&&<p role="status" className={s.notice}>{notice}</p>}
 </fieldset>;
}
export type DemoTaxInvoice={counter:string;vat:string;number:string;actors:Choice[];actor?:string;print:(p:TaxPair,kind:"credit"|"replacement")=>Promise<void>};
export function TaxInvoiceAction({doc,demo}:{doc:string;demo?:DemoTaxInvoice}){
 const [open,setOpen]=useState(false),[actor,setActor]=useState(demo?.actor??""),[state,setState]=useState<TaxState|null>(),[busy,setBusy]=useState(false),[error,setError]=useState("");
 const [buyer,setBuyer]=useState<BuyerCorrection>({vat:"",name:"",address:""});
 const employee=demo?.actors.find(x=>x.id===actor);
 const [ask,confirmWindow]=useAldeemConfirm();
 const point=demo?.counter,vat=demo?.vat;
 useEffect(()=>{if(!open)return;let active=true;async function load(){const result=point?await demoTaxState(point,doc,vat??"",undefined,employee):unpack(await taxInvoiceState(doc));if(active)setState(result);}
 void load().catch(e=>{if(active)setError(errorText(e));});return()=>{active=false;};},[open,point,vat,doc,employee?.id]);
 async function submit(){if(busy)return;setError("");setBusy(true);try{
   if(!validBuyer(buyer))throw new Error("أدخل رقمًا ضريبيًا من 15 رقمًا يبدأ وينتهي بـ 3 وأكمل الاسم والعنوان");
   if(demo&&!employee)throw new Error("اختر البائع المنفذ");
   if(state?.direct&&!await ask("يصدر إشعار دائن يلغي الفاتورة الحالية وفاتورة بديلة باسم المشتري الجديد هل تتابع؟","إصدار التصحيح"))return;
   setState(demo?await demoTaxState(demo.counter,doc,demo.vat,buyer,employee,demo.number):unpack(await taxInvoiceState(doc,buyer)));changed();
 }catch(err){setError(errorText(err));}finally{setBusy(false);}}
 return <section className={s.form}>{confirmWindow}<button type="button" aria-expanded={open} onClick={()=>{setOpen(!open);setError("");}}>إضافة رقم ضريبي للفاتورة</button>
 {open&&<fieldset disabled={busy}><legend>تصحيح بيانات المشتري</legend>
 {demo&&<label className={s.field}>البائع المنفذ في العرض<select value={actor} onChange={e=>setActor(e.target.value)}><option value="">اختر الموظف</option>{demo.actors.map(a=><option key={a.id} value={a.id}>{a.name}</option>)}</select></label>}
 {state?.first&&<p>أول أمر طباعة {new Date(state.first).toLocaleString("ar-SA")}{state.until?" · نهاية المهلة "+new Date(state.until).toLocaleString("ar-SA"):""}</p>}
 {state?.status==="pending"?<p role="status" className={s.notice}>بانتظار اعتماد الأدمن</p>:state?.pair?<><p>صدر التصحيح المرتبط بهذه الفاتورة</p>{(["credit","replacement"] as const).map(kind=>{const pair=state.pair!;const label=(kind==="credit"?"الإشعار الدائن ":"الفاتورة البديلة ")+pair[kind];return demo?<button type="button" key={kind} onClick={()=>void demo.print(pair,kind).catch(e=>setError(errorText(e)))}>{label}</button>:<a key={kind} target="_blank" rel="noreferrer" href={withMaintenance("/api/finance/khayal-aldeem/pos-receipt?document="+encodeURIComponent(state.documentId??doc)+"&correction="+kind)}>{label} </a>;})}</>:<>
 {state?.reviewReason&&<p>سبب الرفض · {state.reviewReason}</p>}
 {state?.allowed?<div className={s.grid}>{(["vat","name","address"] as const).map((k,i)=><label key={k} className={s.field}>{["الرقم الضريبي للمشتري","الاسم القانوني للمشتري","عنوان المشتري"][i]}<input value={buyer[k]} maxLength={[15,150,400][i]} dir={k==="vat"?"ltr":"auto"} onChange={e=>setBuyer({...buyer,[k]:k==="vat"?e.target.value.replace(/[٠-٩]/g,c=>String(c.charCodeAt(0)-1632)):e.target.value})}/></label>)}<button type="button" className={s.primary} onClick={()=>void submit()}>{state.direct?"إصدار الإشعار والفاتورة البديلة":"إرسال طلب للأدمن"}</button></div>:<p>{state?.reason??(state===null?"الفاتورة غير صادرة من كاونتر الديم":"جار التحقق من المهلة")}</p>}</>}
 {error&&<p role="alert" className={s.alert}>{error}</p>}</fieldset>}</section>;
}
export function TaxApprovalQueue({demo,onCount,onExit}:{demo:boolean;onCount?:(count:number)=>void;onExit?:()=>void}){
  // Only the approvers the owner named decide these requests, as the database enforces
  const [canEdit,setCanEdit]=useState(false);
  useEffect(()=>{if(demo)return;let active=true;void readAmendmentMe().then(r=>{if(active)setCanEdit(r.ok&&r.data.approver);}).catch(()=>undefined);return()=>{active=false;};},[demo]);
 const [rows,setRows]=useState<{id:string;number:string;actor:string;buyer:BuyerCorrection;at:string}[]>([]),[version,setVersion]=useState(1),[error,setError]=useState(""),[notice,setNotice]=useState(""),[busy,setBusy]=useState(false),[reason,setReason]=useState<Record<string,string>>({});
 const [loaded,setLoaded]=useState(false);
 const [ask,confirmWindow]=useAldeemConfirm();
 useEffect(()=>{if(!version)return;let active=true;setError("");setLoaded(false);async function load(){const result=demo?await demoQueue():unpack(await taxQueue());if(active){setRows(result);setLoaded(true);onCount?.(result.length);}}void load().catch(e=>{if(active)setError(errorText(e));});return()=>{active=false;};},[demo,version,onCount]);
 async function review(id:string,yes:boolean){if(busy)return;const number=rows.find(r=>r.id===id)?.number??"";if(yes&&!await ask("اعتماد الطلب يصدر إشعارًا دائنًا وفاتورة بديلة للفاتورة "+number+" هل تتابع؟","اعتماد وإصدار التصحيح"))return;setBusy(true);setError("");setNotice("");try{if(!yes&&!reason[id]?.trim())throw new Error("اكتب سبب الرفض");if(demo)await demoReview(id,yes,reason[id]??"");else unpack(await taxReview(id,yes,reason[id]??""));changed();setNotice(yes?"اعتُمد الطلب وصدر الإشعار والفاتورة البديلة":"رُفض الطلب");setVersion(v=>v+1);}catch(e){setError(errorText(e));}finally{setBusy(false);}}
 return <section className={s.page}>{confirmWindow}<header className={s.header}><div><span>إعدادات نقاط البيع الرئيسية</span><h1>{approvalTitle}</h1></div><div className={s.actions}><button type="button" disabled={!loaded&&!error} onClick={()=>setVersion(v=>v+1)}>{!loaded&&!error?"جار التحديث":"تحديث الطلبات"}</button>{onExit?<button type="button" onClick={onExit}>رجوع للإعدادات</button>:<a href="/dashboard?aldeem.section=pos-main-settings">رجوع للإعدادات</a>}</div></header>{error&&<p role="alert" className={s.alert}>{error}</p>}{notice&&<p role="status" className={s.notice}>{notice}</p>}{!loaded&&!error&&<AldeemSkeleton label="جار تحميل طلبات الاعتماد" rows={3}/>}{loaded&&!rows.length&&!error&&<p className={s.hint}>لا توجد طلبات بانتظار الاعتماد</p>}
 <div className={s.form}>{rows.map(r=><fieldset key={r.id} disabled={busy || !loaded || (!demo && !canEdit)}><legend>فاتورة {r.number} · {r.actor}</legend><p>{r.buyer.name} · <bdi>{r.buyer.vat}</bdi> · {r.buyer.address}</p><label className={s.field}>سبب الرفض<input maxLength={300} value={reason[r.id]??""} onChange={e=>setReason({...reason,[r.id]:e.target.value})}/></label><div className={s.actions}><button type="button" className={s.primary} onClick={()=>void review(r.id,true)}>اعتماد وإصدار التصحيح</button><button type="button" className={s.danger} onClick={()=>void review(r.id,false)}>رفض الطلب</button></div></fieldset>)}</div></section>;
}
