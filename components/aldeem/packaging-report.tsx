import {useMemo,useState} from 'react';
import {normalizeAccountQuery} from '@/lib/aldeem/account-tree';
import {operationNames,type PackData} from '@/lib/aldeem/packaging';
import {periodLabel} from '@/lib/export/aldeem-report';
import {AldeemReportExport} from './report-export';
import {TrailButton} from './trail/record-trail';
import s from './packaging.module.css';

const money=new Intl.NumberFormat('ar-SA',{maximumFractionDigits:2,minimumFractionDigits:2});
/** reserved: «إظهار الكمية المحجوزة والمتاحة» adds what pending sales requisitions hold and what is left for other movements */
export function PackReport({data,history=false,alerts=false,reserved=false}:{data:PackData;history?:boolean;alerts?:boolean;reserved?:boolean}){
  const [query,setQuery]=useState(''),[from,setFrom]=useState(''),[to,setTo]=useState(''),[kind,setKind]=useState('');
  const term=normalizeAccountQuery(query);
  const matches=(items:unknown[])=>normalizeAccountQuery(items.filter(v=>v!=null).join(' ')).includes(term);
  const items=data.items.filter(r=>(!alerts||r.minimum>0&&r.quantity<=r.minimum)&&matches([r.serial,r.name,r.sku,r.barcode,r.supplier]));
  const barcodes=useMemo(()=>new Map(data.items.map(i=>[i.id,i.barcode])),[data.items]);
  const moves=data.history.filter(r=>(!from||r.date>=from)&&(!to||r.date<=to)&&(!kind||r.operation===kind)&&matches([r.name,r.center,r.account,r.supplier,r.voucher,barcodes.get(r.item)]));
  return <><div className={s.filters}>
    <label>بحث<input type="search" value={query} placeholder={history?'صنف أو باركود أو حساب أو مركز تكلفة':'اسم الصنف أو الباركود أو المورد'} onChange={e=>setQuery(e.target.value)}/></label>
    {history&&<><label>من تاريخ<input type="date" value={from} max={to} onChange={e=>setFrom(e.target.value)}/></label><label>إلى تاريخ<input type="date" value={to} min={from} onChange={e=>setTo(e.target.value)}/></label>
      <label>نوع الحركة<select value={kind} onChange={e=>setKind(e.target.value)}><option value="">جميع الحركات</option>{Object.entries(operationNames).map(([id,n])=><option key={id} value={id}>{n}</option>)}</select></label></>}
  </div>
  {!history||(!from&&!to&&!kind)?<><h3>{alerts?'أصناف وصلت إلى حد إعادة الطلب':'رصيد المخزون الحالي'}</h3>
    {items.length>0&&<AldeemReportExport build={()=>({title:`${alerts?'أصناف إعادة الطلب':'رصيد المخزون'} ${data.site.name}`,filters:[`المستودع: ${data.site.name}`,query.trim()?`البحث: ${query.trim()}`:null],
      columns:['التسلسل','الصنف','الباركود',{label:'الافتتاحي',kind:'quantity'},{label:'الوارد',kind:'quantity'},{label:'آخر وارد',kind:'date'},{label:'الصادر',kind:'quantity'},{label:'آخر صادر',kind:'date'},{label:'المتوفر',kind:'quantity'},...reserved?[{label:'المحجوز',kind:'quantity' as const},{label:'المتاح',kind:'quantity' as const}]:[],{label:'سعر الوحدة',kind:'money'},{label:'قيمة المتوفر',kind:'money',total:true},{label:'الحد الأدنى',kind:'quantity'},'المورد','الملاحظات'],
      rows:items.map(r=>[r.serial,r.name,r.barcode,Number(r.opening),Number(r.incoming),r.lastIn,Number(r.outgoing),r.lastOut,Number(r.quantity),...reserved?[Number(r.reserved??0),Number(r.quantity)-Number(r.reserved??0)]:[],Number(r.price),Number(r.value),Number(r.minimum),[r.supplier,r.phone,r.email].filter(Boolean).join(' · ')||null,r.notes||null])})}/>}
    {items.length?<><div className={s.scroll}><table><thead><tr>{['التسلسل','الصنف','الباركود','الافتتاحي','الوارد','آخر وارد','الصادر','آخر صادر','المتوفر',...reserved?['المحجوز','المتاح']:[],'سعر الوحدة','قيمة المتوفر','الحد الأدنى','المورد وتفاصيله','الملاحظات'].map(x=><th key={x}>{x}</th>)}</tr></thead>
    <tbody>{items.map(r=><tr key={r.id}><td>{r.serial}</td><th scope="row">{r.name}</th><td>{r.barcode??'—'}</td><td>{r.opening}</td><td>{r.incoming}</td><td>{r.lastIn??'—'}</td><td>{r.outgoing}</td><td>{r.lastOut??'—'}</td><td>{r.quantity}</td>{reserved&&<><td>{Number(r.reserved??0)}</td><td>{Number(r.quantity)-Number(r.reserved??0)}</td></>}<td>{money.format(r.price)}</td><td>{money.format(r.value)}</td><td>{r.minimum}</td><td>{[r.supplier,r.phone,r.email].filter(Boolean).join(' · ')||'—'}</td><td>{r.notes||'—'}</td></tr>)}</tbody></table></div><p>إجمالي قيمة المخزون المعروض {money.format(items.reduce((n,r)=>n+Number(r.value),0))} ر.س</p></>:<p>{alerts?'لا توجد أصناف تحتاج إلى إعادة طلب':'لا توجد أصناف مطابقة في المستودع'}</p>}</>:null}
  {history&&<><h3>حركات المستودع</h3>{moves.length>0&&<AldeemReportExport build={()=>({title:`حركات المستودع ${data.site.name}`,period:periodLabel(from,to),filters:[`المستودع: ${data.site.name}`,kind?`نوع الحركة: ${operationNames[kind]??kind}`:null,query.trim()?`البحث: ${query.trim()}`:null],
      columns:[{label:'التاريخ',kind:'date'},'الصنف','الحركة',{label:'العدد',kind:'quantity'},'المورد','الحساب المقابل','مركز التكلفة',{label:'قيمة القيد',kind:'money',total:true},'رقم المستند المالي','الحالة','الملاحظات'],
      rows:moves.map(r=>[r.date,r.name,operationNames[r.operation]??r.operation,Number(r.quantity),r.supplier,r.account,r.center,Number(r.value),r.voucher,r.status==='posted'?'مرحّل':r.status==='cancelled'?'ملغي':'بانتظار الاعتماد',r.notes||null])})}/>}{moves.length?<div className={s.scroll}><table><thead><tr>{['التاريخ','الصنف','الحركة','العدد','المورد','الحساب المقابل','مركز التكلفة','قيمة القيد','رقم المستند المالي','الحالة','الملاحظات','السجل'].map(x=><th key={x}>{x}</th>)}</tr></thead><tbody>{moves.map(r=><tr key={r.id}><td>{r.date}</td><th scope="row">{r.name}</th><td>{operationNames[r.operation]}</td><td>{r.quantity}</td><td>{r.supplier??'—'}</td><td>{r.account??'—'}</td><td>{r.center??'—'}</td><td>{money.format(r.value)}</td><td>{r.voucher??'—'}</td><td>{r.status==='posted'?'مرحّل':r.status==='cancelled'?'ملغي':'بانتظار الاعتماد'}</td><td>{r.notes||'—'}</td><td><TrailButton kind="inventory_document" id={r.id} label="القيود"/></td></tr>)}</tbody></table></div>:<p>لا توجد حركات تطابق الاختيارات</p>}</>}
  </>;
}
