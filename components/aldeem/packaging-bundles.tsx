'use client';

import {useState} from 'react';
import {Boxes, Check, PackageOpen, RotateCcw, X} from 'lucide-react';
import type {PackData, PackSaleRequest} from '@/lib/aldeem/packaging';
import {writeAldeemLocation} from '@/lib/aldeem/location';
import {usePageCan} from './people/page-capability';
import {useRouter} from 'next/navigation';
import type {Store} from './packaging-forms';
import s from './packaging.module.css';

const todayInRiyadh=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Riyadh'}).format(new Date());
const number=(value:number)=>Number(value).toLocaleString('ar-SA',{maximumFractionDigits:3});
const money=new Intl.NumberFormat('ar-SA',{maximumFractionDigits:2,minimumFractionDigits:2});

/**
 * «تجميع المنتجات وتفكيكها» in a warehouse: a gift box is assembled from the components recorded in its product editor (they leave the
 * warehouse and the box enters at their cost) or taken apart (the box leaves and its cost returns to the components)
 */
export function BundleWorkspace({data,save}:{data:PackData;save:Store}){
  const bundles=data.bundles??{items:[],recent:[]};
  const [kind,setKind]=useState<'assembly'|'disassembly'>('assembly');
  const [itemId,setItemId]=useState(bundles.items[0]?.id??'');
  const [quantity,setQuantity]=useState('1'),[date,setDate]=useState(todayInRiyadh()),[notes,setNotes]=useState('');
  const item=bundles.items.find(row=>row.id===itemId);
  const amount=Number(quantity);
  const validAmount=amount>0&&amount<=1000000&&Math.round(amount*1000)===amount*1000;
  const short=item&&validAmount?(kind==='assembly'?item.components.some(c=>c.perUnit*amount>c.quantity):amount>item.quantity):false;
  if(!bundles.items.length)return <div className={s.empty}><span><Boxes/></span><h3>لا توجد منتجات مركبة بعد</h3><p>أضف مكونات البوكس من قسم مكونات الصنف المركب في محرر المنتج ثم ارجع لتجميعه هنا</p></div>;
  return <>
    <h3>التجميع والتفكيك</h3>
    <form className={`${s.form} ${s.movementForm}`} onSubmit={e=>{e.preventDefault();if(item&&validAmount&&!short)void save(kind,{warehouse:data.site.id,item:item.id,quantity:amount,date,notes:notes.trim()});}}>
      <label className={s.field}><span>العملية</span><select value={kind} onChange={e=>setKind(e.target.value as 'assembly'|'disassembly')}><option value="assembly">تجميع منتج من مكوناته</option><option value="disassembly">تفكيك منتج إلى مكوناته</option></select></label>
      <label className={s.field}><span>المنتج المركب</span><select required value={itemId} onChange={e=>setItemId(e.target.value)}>{bundles.items.map(row=><option key={row.id} value={row.id}>{row.sku?row.sku+' · ':''}{row.name}</option>)}</select></label>
      <label className={s.field}><span>{'الكمية'+(item?' ب'+item.unit:'')}</span><input type="number" min="0.001" max="1000000" step="0.001" required value={quantity} onChange={e=>setQuantity(e.target.value)}/></label>
      <label className={s.field}><span>تاريخ الحركة</span><input type="date" required max={todayInRiyadh()} value={date} onChange={e=>setDate(e.target.value)}/></label>
      <label className={s.field}><span>ملاحظات</span><input maxLength={1000} value={notes} onChange={e=>setNotes(e.target.value)}/></label>
      {item&&<p className={s.muted}>رصيد {item.name} في المستودع {number(item.quantity)} {item.unit}</p>}
      {item&&<div className={s.scroll}><table><thead><tr><th>المكوّن</th><th>لكل وحدة</th><th>{kind==='assembly'?'المطلوب':'العائد'}</th><th>المتوفر</th><th>تكلفة الوحدة</th></tr></thead>
        <tbody>{item.components.map(c=><tr key={c.id}><th scope="row">{c.name}</th><td>{number(c.perUnit)} {c.unit}</td><td>{validAmount?number(c.perUnit*amount):'—'} {c.unit}</td><td data-short={kind==='assembly'&&validAmount&&c.perUnit*amount>c.quantity||undefined}>{number(c.quantity)} {c.unit}</td><td>{money.format(c.cost)}</td></tr>)}</tbody></table></div>}
      {short&&<p role="alert" className={s.error}>{kind==='assembly'?'المكونات المتوفرة لا تكفي لهذه الكمية':'رصيد المنتج المركب لا يكفي لهذه الكمية'}</p>}
      <button className={s.main} disabled={!item||!validAmount||!!short}>{kind==='assembly'?<><Boxes/> تجميع وترحيل</>:<><PackageOpen/> تفكيك وترحيل</>}</button>
    </form>
    <h3>آخر عمليات التجميع والتفكيك</h3>
    {bundles.recent.length?<div className={s.scroll}><table><thead><tr><th>الرقم</th><th>العملية</th><th>التاريخ</th><th>المنتج</th><th>الكمية</th><th>التكلفة</th><th>بواسطة</th></tr></thead>
      <tbody>{bundles.recent.map(r=><tr key={r.id}><td dir="ltr">{r.code}</td><td>{r.kind==='assembly'?'تجميع':'تفكيك'}</td><td>{r.date}</td><th scope="row">{r.item??'—'}</th><td>{number(r.quantity)}</td><td>{r.cost==null?'—':money.format(r.cost)}</td><td>{r.createdBy??'—'}</td></tr>)}</tbody></table></div>
      :<p>لا توجد عمليات تجميع أو تفكيك في هذا المستودع</p>}
  </>;
}

/**
 * «اعتماد إذن المبيعات الآجلة قبل صرف المخزون»: the credit sales invoices of this warehouse waiting for their stock. Delivery takes the
 * reserved quantity out of the warehouse; a rejection releases the reservation and the invoice is then settled by a sales return
 */
/** «إصدار مرتجع»: the sales returns page opens on the invoice with the line and the quantity the warehouse did not issue */
function openReturn(r:PackSaleRequest,line:PackSaleRequest['lines'][number],owner:boolean):string|null{
  const values:[string,string][]=[['returnInvoice',r.invoiceId??r.id],['returnNumber',String(r.invoice??'')],['returnLine',line.id],['returnQuantity',String(line.returnQuantity??line.remaining)],['returnCustomer',r.customer??''],['returnDate',r.date]];
  // Inside the Aldeem dashboard the section changes in place; the standalone warehouse page opens the dashboard of the owner or the employee
  const path=window.location.pathname;
  if(path==='/dashboard'||path.startsWith('/dashboard/')||path==='/finance/khayal-aldeem/team'){
    writeAldeemLocation('section','sales-returns');
    for(const [key,value] of values)writeAldeemLocation(key,value);
    return null;
  }
  const query=new URLSearchParams([['aldeem.section','sales-returns'],...values.map(([key,value]):[string,string]=>['aldeem.'+key,value])]);
  return `${owner?'/dashboard':'/finance/khayal-aldeem/team'}?${query}`;
}

export function SalesRequisitions({data,save}:{data:PackData;save:Store}){
  const rows=data.sales??[];
  // the sales returns return tick, the same one that shows «إنشاء مرتجع» on the returns page
  const returnsPage=usePageCan('sales-returns'),mayReturn=returnsPage.can('return'),router=useRouter();
  const [rejecting,setRejecting]=useState<string|null>(null),[reason,setReason]=useState('');
  const pending=rows.filter(r=>r.status==='pending'),rejected=rows.filter(r=>r.status==='rejected');
  return <>
    <h3>أذون صرف المبيعات بانتظار الاعتماد</h3>
    {pending.length?pending.map(r=>{
      const short=r.lines.some(l=>l.remaining>l.stock);
      return <div key={r.id} className={s.count}>
        <strong>فاتورة {r.invoice??'—'}{r.customer?' · '+r.customer:''}</strong><span>{r.date}</span>
        <div className={s.scroll}><table><thead><tr><th>الصنف</th><th>المطلوب صرفه</th><th>المسلّم</th><th>الرصيد</th></tr></thead>
          <tbody>{r.lines.filter(l=>l.remaining>0).map(l=><tr key={l.id}><th scope="row">{l.name}</th><td>{number(l.remaining)} {l.unit}</td><td>{number(l.delivered)}</td><td data-short={l.remaining>l.stock||undefined}>{number(l.stock)} {l.unit}</td></tr>)}</tbody></table></div>
        {short&&<p role="alert" className={s.error}>الرصيد لا يكفي لصرف الإذن كاملًا سجّل الوارد أولًا</p>}
        {rejecting===r.id?<div className={s.countActions}>
          <label className={s.field}><span>سبب الرفض</span><input autoFocus maxLength={500} value={reason} onChange={e=>setReason(e.target.value)}/></label>
          <button type="button" className={s.danger} disabled={reason.trim().length<5} onClick={()=>void save('reject_sale',{warehouse:data.site.id,document:r.id,revision:r.revision,reason:reason.trim()}).then(()=>{setRejecting(null);setReason('');})}><X/> تأكيد الرفض</button>
          <button type="button" onClick={()=>{setRejecting(null);setReason('');}}>تراجع</button>
        </div>:<div className={s.countActions}>
          <button type="button" className={s.main} disabled={short} onClick={()=>void save('deliver_sale',{warehouse:data.site.id,document:r.id,revision:r.revision})}><Check/> اعتماد الصرف</button>
          <button type="button" className={s.danger} onClick={()=>{setRejecting(r.id);setReason('');}}>رفض الإذن</button>
        </div>}
      </div>;
    }):<p>لا توجد أذون صرف مبيعات بانتظار الاعتماد</p>}
    {rejected.length>0&&<><h3>أذون مرفوضة بانتظار مرتجع الفاتورة</h3>
      {rejected.map(r=><div key={r.id} className={s.count}><strong>فاتورة {r.invoice??'—'}{r.customer?' · '+r.customer:''}</strong><span>{r.date} · رفضها {r.rejectedBy??'—'}</span><p className={s.muted}>{r.reason}</p>
        <div className={s.scroll}><table><thead><tr><th>الصنف</th><th>الكمية غير المصروفة</th><th>الإجراء</th></tr></thead>
          <tbody>{r.lines.filter(l=>l.remaining>0).map(l=><tr key={l.id}><th scope="row">{l.name}</th><td>{number(l.remaining)} {l.unit}</td>
            <td>{mayReturn?<button type="button" onClick={()=>{const target=openReturn(r,l,returnsPage.owner);if(target)router.push(target);}}><RotateCcw/> إصدار مرتجع</button>:<span className={s.muted}>إصدار المرتجع لمن يملك صلاحية إرجاع الفواتير</span>}</td></tr>)}</tbody></table></div>
      </div>)}</>}
  </>;
}
