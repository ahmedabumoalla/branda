"use client";
// «تفعيل إرسال البريد الإلكتروني للحساب»: Aldeem's own email switch on its payroll templates page. Off until the owner (or an
// employee holding the page's update tick) turns it on; email also needs the platform email service, shown here when missing
import {useState} from "react";
import {useRouter} from "@/components/erp/navigation";
import {setAldeemEmailDelivery} from "@/app/actions/aldeem-payroll";
import {templateEmailMessages,type TemplatesSnapshot} from "@/lib/erp/templates";
import s from "./templates.module.css";
export function AldeemEmailSwitch({snapshot}:{snapshot:TemplatesSnapshot}){
 const router=useRouter(),[on,setOn]=useState(Boolean(snapshot.emailSwitch?.on)),[busy,setBusy]=useState(false),[error,setError]=useState("");
 if(!snapshot.emailSwitch)return null;
 const provider=snapshot.emailSwitch.provider;
 async function change(next:boolean){if(busy)return;setBusy(true);setError("");try{const r=await setAldeemEmailDelivery(snapshot.slug,next);if(r.ok){setOn(r.data.enabled);router.refresh();}else setError(r.message);}catch{setError("تعذر حفظ إعداد البريد أعد المحاولة");}finally{setBusy(false);}}
 return <section className={s.card}><h2>تفعيل إرسال البريد الإلكتروني للحساب</h2><div className={s.body}>
  <label className={s.inline}><input type="checkbox" checked={on} disabled={busy||!snapshot.canWrite} onChange={e=>void change(e.target.checked)}/>إرسال قسائم الرواتب وإشعارات العقود بالبريد الإلكتروني</label>
  <p className={s.muted}>يبقى الإرسال متوقفًا حتى تفعّله هنا وتُسجل كل عملية تفعيل أو إيقاف في سجل العمليات</p>
  <div className={s.inline}><span className={s.badge}>الحساب: {on?"مفعل":"غير مفعل"}</span><span className={s.badge}>خدمة البريد في المنصة: {provider?"مهيأة":"غير مهيأة"}</span></div>
  {on&&!provider&&<p className={s.note} role="status">{templateEmailMessages.platform_off}</p>}
  {error&&<p className={s.error} role="alert">{error}</p>}
 </div></section>;
}
