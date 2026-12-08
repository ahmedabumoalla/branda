"use client";
import { useEffect, useRef, useState } from "react";
import { Download, Eye, FileText, LoaderCircle, Plus, Receipt, Search, Trash2 } from "lucide-react";
import { BrandDialog } from "@/components/admin/brand-details-dialog";
import { fetchSubscriptionInvoicesAction, issueSubscriptionInvoiceAction, previewSubscriptionInvoiceAction } from "@/app/actions/subscription-invoices";
import { BRANDA_CERTIFICATE, INVOICE_MONTHS, INVOICE_SELLER, invoiceDuration, invoiceLineAmounts, invoiceLocalDate, invoiceMoney, parseInvoiceMoney, subscriptionInvoiceSchema, type InvoiceCustomer, type InvoiceList, type InvoicePlan, type SubscriptionInvoice, type SubscriptionInvoiceDraft } from "@/lib/platform/subscription-invoices";
import s from "./subscription-invoices-page.module.css";
import q from "./subscription-quotes-panel.module.css";
import { SubscriptionQuotesPanel } from "./subscription-quotes-panel";

const blankCustomer=():InvoiceCustomer=>({name:'',cr:'',vatNumber:'',nationalAddress:'',buildingNumber:'',additionalNumber:'',district:'',city:'',postalCode:'',country:'المملكة العربية السعودية'});
const optionalFields:[keyof InvoiceCustomer,string,number][]=[['cr','السجل التجاري',10],['vatNumber','الرقم الضريبي',15],['nationalAddress','العنوان الوطني المختصر',120],['buildingNumber','رقم المبنى',4],['additionalNumber','الرقم الفرعي',4],['district','الحي',100],['city','المدينة',100],['postalCode','الرمز البريدي',5],['country','الدولة',100]];
type Line={key:number;planId:string;months:number;amount:string};
const date=(value:string)=>new Intl.DateTimeFormat('ar-SA',{dateStyle:'medium',calendar:'gregory',timeZone:'Asia/Riyadh'}).format(new Date(value));
type PageProps={plans:InvoicePlan[];initialInvoices:InvoiceList;configError?:string};
export function SubscriptionInvoicesPage(props:PageProps){
 const [mode,setMode]=useState<'invoices'|'quotes'>('invoices'),[invoiceRefresh,setInvoiceRefresh]=useState(0);
 return <><nav className={q.switcher} aria-label="الفواتير وعروض الأسعار"><button type="button" aria-pressed={mode==='invoices'} onClick={()=>setMode('invoices')}><Receipt size={17} aria-hidden="true"/>فواتير الاشتراكات</button><button type="button" aria-pressed={mode==='quotes'} onClick={()=>setMode('quotes')}><FileText size={17} aria-hidden="true"/>عروض الأسعار</button></nav><div hidden={mode!=='invoices'}><SubscriptionInvoiceEditor {...props} active={mode==='invoices'} refresh={invoiceRefresh}/></div><div hidden={mode!=='quotes'}><SubscriptionQuotesPanel active={mode==='quotes'} onInvoiceCreated={()=>setInvoiceRefresh(value=>value+1)}/></div></>;
}
function SubscriptionInvoiceEditor({plans,initialInvoices,configError,active,refresh}:PageProps&{active:boolean;refresh:number}){
 const [customer,setCustomer]=useState(blankCustomer),[dueDate,setDueDate]=useState(invoiceLocalDate);
 const [lines,setLines]=useState<Line[]>([{key:0,planId:plans[0]?.id??'',months:1,amount:''}]);
 const [invoices,setInvoices]=useState(initialInvoices),[search,setSearch]=useState(''),[listing,setListing]=useState(false);
 const [busy,setBusy]=useState<'preview'|'issue'|null>(null),[notice,setNotice]=useState<{text:string;error:boolean}|null>(null);
 const [preview,setPreview]=useState<{url:string;draft:boolean}|null>(null),[saved,setSaved]=useState<SubscriptionInvoice|null>(null),[locked,setLocked]=useState(false);
 const form=useRef<HTMLFormElement>(null),noticeRef=useRef<HTMLDivElement>(null),counter=useRef(1),requestId=useRef<string|null>(null),attempt=useRef<SubscriptionInvoiceDraft|null>(null),requestLock=useRef(false),listRequest=useRef(0);
 useEffect(()=>()=>{if(preview?.url.startsWith('blob:'))URL.revokeObjectURL(preview.url);},[preview]);
 useEffect(()=>{if(notice?.error)noticeRef.current?.focus();},[notice]);
 useEffect(()=>{if(!active||!refresh)return;let present=true;fetchSubscriptionInvoicesAction({page:0,search:''}).then(result=>{if(present&&result.ok){setInvoices(result.data);setSearch('');}}).catch(()=>{});return()=>{present=false;};},[active,refresh]);
 const totals=lines.reduce((a,line)=>{const v=invoiceLineAmounts(parseInvoiceMoney(line.amount)??0);return {netCents:a.netCents+v.netCents,taxCents:a.taxCents+v.taxCents,totalCents:a.totalCents+v.totalCents};},{netCents:0,taxCents:0,totalCents:0});
 const disabled=Boolean(busy||locked||saved||configError);
 function patchLine(key:number,patch:Partial<Line>){setLines(current=>current.map(line=>line.key===key?{...line,...patch}:line));}
 function newInvoice(){setCustomer(blankCustomer());setLines([{key:counter.current++,planId:plans[0]?.id??'',months:1,amount:''}]);setDueDate(invoiceLocalDate());setSaved(null);setLocked(false);setNotice(null);requestId.current=null;attempt.current=null;form.current?.scrollIntoView({block:'start'});}
 async function loadList(page=0,term=search){const turn=++listRequest.current;setListing(true);try{const result=await fetchSubscriptionInvoicesAction({page,search:term});if(turn!==listRequest.current)return;if(result.ok)setInvoices(result.data);else setNotice({text:result.message,error:true});}catch{if(turn===listRequest.current)setNotice({text:'تعذر تحديث السجل حاول مجددًا',error:true});}finally{if(turn===listRequest.current)setListing(false);}}
 function draft():SubscriptionInvoiceDraft|null{
  if(!form.current?.reportValidity())return null;requestId.current??=crypto.randomUUID();
  const parsed=subscriptionInvoiceSchema.safeParse({requestId:requestId.current,customer,dueDate,taxInclusive:false,lines:lines.map(line=>({planId:line.planId,months:line.months,amountCents:parseInvoiceMoney(line.amount)}))});
  if(!parsed.success){setNotice({text:'راجع المبالغ والرقم الضريبي والسجل وبيانات العنوان',error:true});return null;}return parsed.data;
 }
 async function run(kind:'preview'|'issue'){
  if(requestLock.current)return;const input=kind==='issue'&&attempt.current?attempt.current:draft();if(!input)return;
  requestLock.current=true;setBusy(kind);setNotice(null);
  if(kind==='issue'){attempt.current=input;setLocked(true);}
  try{if(kind==='preview'){const result=await previewSubscriptionInvoiceAction(input);if(result.ok){const bytes=Uint8Array.from(atob(result.data.pdf),c=>c.charCodeAt(0));setPreview({url:URL.createObjectURL(new Blob([bytes],{type:'application/pdf'})),draft:true});}else setNotice({text:result.message,error:true});}
   else{const result=await issueSubscriptionInvoiceAction(input);if(result.ok){setSaved(result.data);setLocked(false);attempt.current=null;setNotice({text:`صدرت الفاتورة ${result.data.number} وحُفظت في السجل`,error:false});void loadList(0,'');setSearch('');}
    else{setNotice({text:result.message,error:true});if(result.message.includes('لم تعد متاحة')||result.message.includes('راجع بيانات')||result.message.includes('تاريخ الاستحقاق')){setLocked(false);attempt.current=null;}}}
  }catch{setNotice({text:kind==='issue'?'انقطع الاتصال قبل تأكيد الإصدار أعد المحاولة بنفس البيانات حتى لا تتكرر الفاتورة':'تعذر تجهيز المعاينة حاول مجددًا',error:true});}
  finally{setBusy(null);requestLock.current=false;}
 }
 const invoiceUrl=(id:string)=>`/api/admin/subscription-invoices/${id}`;
 return <main className={s.page} dir="rtl">
  <header className={s.heading}><div><span className={s.eyebrow}><Receipt size={17} aria-hidden="true"/>إدارة المنصة</span><h1>فواتير الاشتراكات</h1><p>جهّز فاتورة العميل وراجع تفاصيلها ثم أصدر نسختها النهائية</p></div><span className={s.sellerBadge}><FileText aria-hidden="true"/><span>جهة الإصدار<strong>{INVOICE_SELLER.name}</strong></span></span></header>
  {configError&&<div className={s.error} role="alert">{configError}<button type="button" onClick={()=>window.location.reload()}>إعادة المحاولة</button></div>}
  {notice&&<div className={notice.error?s.error:s.success} ref={noticeRef} tabIndex={-1} role={notice.error?'alert':'status'}>{notice.text}</div>}
  <div className={s.workspace}>
   <form ref={form} className={s.editor} onSubmit={event=>{event.preventDefault();void run('issue');}}>
    <div className={s.panelTitle}><h2>{saved?'الفاتورة الصادرة':'فاتورة جديدة'}</h2><span>{saved?<bdi>{saved.number}</bdi>:'العملة: الريال السعودي'}</span></div>
    <fieldset disabled={disabled} className={s.fields}><legend>بيانات العميل</legend><div className={s.twoColumns}><label>اسم العميل أو المنشأة<input name="customerName" autoComplete="organization" value={customer.name} required minLength={2} maxLength={160} onChange={e=>setCustomer({...customer,name:e.target.value})} placeholder="اسم العميل كما سيظهر في الفاتورة"/></label><label>تاريخ الاستحقاق<input type="date" required value={dueDate} onChange={e=>setDueDate(e.target.value)}/></label></div>
     <details className={s.address}><summary>البيانات الضريبية والعنوان الوطني <small>اختياري</small></summary><div className={s.threeColumns}>{optionalFields.map(([key,label,max])=><label key={key}>{label}<input value={customer[key]} maxLength={max} inputMode={['cr','vatNumber','buildingNumber','additionalNumber','postalCode'].includes(key)?'numeric':'text'} dir={['cr','vatNumber','buildingNumber','additionalNumber','postalCode','nationalAddress'].includes(key)?'ltr':undefined} onChange={e=>setCustomer({...customer,[key]:e.target.value})}/></label>)}</div><p className={s.hint}>الرقم الضريبي 15 رقمًا ويبدأ وينتهي بالرقم 3 عند توفره</p></details>
    </fieldset>
    <fieldset disabled={disabled||!plans.length} className={s.fields}><legend>الباقات والمدة</legend><p className={s.hint}>أدخل إجمالي مبلغ الاشتراك للمدة المحددة</p>
     {!plans.length&&!configError&&<p className={s.error}>لا توجد باقات متاحة أضف باقة من قسم الباقات أولًا</p>}
     <div className={s.lines}>{lines.map((line,i)=><div className={s.line} key={line.key}><span className={s.lineNumber}>{i+1}</span><label>الباقة<select value={line.planId} required onChange={e=>patchLine(line.key,{planId:e.target.value})}>{plans.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label><label>المدة<select value={line.months} onChange={e=>patchLine(line.key,{months:Number(e.target.value)})}>{INVOICE_MONTHS.map(n=><option key={n} value={n}>{invoiceDuration(n)}</option>)}</select></label><label>المبلغ<div className={s.moneyField}><input value={line.amount} inputMode="decimal" dir="ltr" required maxLength={11} placeholder="0.00" aria-label={`مبلغ البند ${i+1}`} onChange={e=>patchLine(line.key,{amount:e.target.value})}/><span>ر.س</span></div></label><button className={s.remove} type="button" disabled={lines.length===1} aria-label={`حذف البند ${i+1}`} onClick={()=>setLines(lines.filter(item=>item.key!==line.key))}><Trash2 size={17} aria-hidden="true"/></button></div>)}</div>
     <button type="button" className={s.secondary} disabled={lines.length>=8} onClick={()=>setLines([...lines,{key:counter.current++,planId:plans[0]?.id??'',months:1,amount:''}])}><Plus size={17} aria-hidden="true"/>إضافة باقة أخرى</button>
    </fieldset>
    <footer className={s.formActions}>{saved?<><a className={s.primary} href={invoiceUrl(saved.id)+'?download=1'}><Download size={18} aria-hidden="true"/>تنزيل الفاتورة</a><button className={s.secondary} type="button" onClick={()=>setPreview({url:invoiceUrl(saved.id),draft:false})}><Eye size={18} aria-hidden="true"/>عرض وطباعة</button><button className={s.secondary} type="button" onClick={newInvoice}><Plus size={18} aria-hidden="true"/>فاتورة جديدة</button></>:<><button className={s.primary} type="submit" disabled={!!busy||!!configError||!plans.length}>{busy==='issue'?<LoaderCircle className={s.spin} size={18} aria-hidden="true"/>:<Receipt size={18} aria-hidden="true"/>}{locked?'إعادة محاولة الإصدار':busy==='issue'?'جارٍ الإصدار':'إصدار وحفظ الفاتورة'}</button><button className={s.secondary} type="button" disabled={disabled||!plans.length} onClick={()=>void run('preview')}>{busy==='preview'?<LoaderCircle className={s.spin} size={18} aria-hidden="true"/>:<Eye size={18} aria-hidden="true"/>}معاينة قبل الإصدار</button><p>بعد الإصدار تُحفظ بيانات الفاتورة ولا يمكن تعديلها</p></>}</footer>
   </form>
   <aside className={s.summary} aria-label="ملخص الفاتورة"><div className={s.summaryTop}><span>إجمالي الفاتورة</span><strong><bdi>{invoiceMoney(totals.totalCents)}</bdi><small>ر.س</small></strong></div><dl><div><dt>عدد البنود</dt><dd>{lines.length}</dd></div></dl><div className={s.seller}><span>بيانات البائع ثابتة في الفاتورة</span><strong>{INVOICE_SELLER.name}</strong><p>وثيقة العمل الحر <bdi>{BRANDA_CERTIFICATE.number}</bdi></p><p>{BRANDA_CERTIFICATE.issuer}</p></div></aside>
  </div>
  <section className={s.history} aria-labelledby="invoice-history-title"><div className={s.historyHeading}><div><h2 id="invoice-history-title">سجل الفواتير</h2><p>{invoices.total} فاتورة محفوظة</p></div><form className={s.search} onSubmit={e=>{e.preventDefault();void loadList(0);}}><label className={s.srOnly} htmlFor="invoice-search">بحث باسم العميل أو رقم الفاتورة</label><input id="invoice-search" value={search} maxLength={160} onChange={e=>setSearch(e.target.value)} placeholder="اسم العميل أو رقم الفاتورة"/><button type="submit" disabled={listing} aria-label="بحث"><Search size={18} aria-hidden="true"/></button></form></div>
   <div className={s.tableWrap} aria-busy={listing}>{invoices.rows.length?<table><caption className={s.srOnly}>فواتير الاشتراكات الصادرة</caption><thead><tr><th scope="col">رقم الفاتورة</th><th scope="col">العميل</th><th scope="col">التاريخ</th><th scope="col">الإجمالي</th><th scope="col">النسخة</th></tr></thead><tbody>{invoices.rows.map(row=><tr key={row.id}><td><bdi>{row.invoice_number}</bdi></td><td>{row.customer_name}</td><td>{date(row.issued_at)}</td><td><bdi>{invoiceMoney(row.total_cents)}</bdi> ر.س</td><td><div className={s.rowActions}><button type="button" onClick={()=>setPreview({url:invoiceUrl(row.id),draft:false})}>عرض</button><a href={invoiceUrl(row.id)+'?download=1'} aria-label={`تنزيل الفاتورة ${row.invoice_number}`}><Download size={18} aria-hidden="true"/></a></div></td></tr>)}</tbody></table>:<div className={s.empty}><FileText size={32} aria-hidden="true"/><h3>{invoices.search?'لا توجد فواتير مطابقة':'أول فاتورة تبدأ من هنا'}</h3><p>{invoices.search?'جرّب اسمًا أو رقم فاتورة آخر':'بعد الإصدار ستجد نسخة الفاتورة في هذا السجل'}</p></div>}</div>
   {invoices.total>20&&<nav className={s.pagination} aria-label="صفحات الفواتير"><button disabled={listing||invoices.page===0} onClick={()=>void loadList(invoices.page-1,invoices.search)}>السابق</button><span>صفحة {invoices.page+1} من {Math.ceil(invoices.total/20)}</span><button disabled={listing||(invoices.page+1)*20>=invoices.total} onClick={()=>void loadList(invoices.page+1,invoices.search)}>التالي</button></nav>}
  </section>
  {preview&&<BrandDialog title={preview.draft?'معاينة الفاتورة قبل الإصدار':'عرض الفاتورة'} close={()=>setPreview(null)} detail><div className={s.preview}><p>{preview.draft?'هذه معاينة لا تحمل رقم إصدار':'يمكنك طباعة الفاتورة أو تنزيل نسختها المحفوظة'}</p><a className={s.secondary} href={preview.url} target="_blank" rel="noopener">فتح في نافذة للطباعة والتنزيل</a><iframe title={preview.draft?'معاينة فاتورة الاشتراك':'الفاتورة المحفوظة'} src={preview.url}/></div></BrandDialog>}
 </main>;
}
