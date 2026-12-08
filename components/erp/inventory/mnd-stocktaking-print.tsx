'use client';
import {useEffect,useRef} from 'react';
import {useFinancePrinter} from '@/components/finance/use-finance-printer';
import {mndKindLabels,mndScopeLabels,type MndRecord} from '@/lib/erp/mnd-stocktaking';

const qty=(v:number|null)=>v==null?'—':Number(v).toLocaleString('ar-SA',{maximumFractionDigits:3});
const when=(v:string)=>new Date(v).toLocaleString('ar-SA',{timeZone:'Asia/Riyadh',dateStyle:'medium',timeStyle:'short'});

/** Loaded only when a count is printed: an 80 mm thermal receipt through the brand's printer settings */
export default function MndStocktakingPrint({record,brandId,brandName,onDone}:{record:MndRecord;brandId:string;brandName:string;onDone:(error?:string)=>void}){
  const paper=useRef<HTMLElement>(null),started=useRef(false);
  const printer=useFinancePrinter(brandId);
  const counted=record.kind!=='snapshot';
  useEffect(()=>{
    if(!printer.ready||started.current)return;
    started.current=true;
    printer.handler(`mnd-count:${record.id}`,false)(paper.current,'80',{newCopy:true}).then(()=>onDone(),error=>onDone(error instanceof Error?error.message:'تعذرت الطباعة'));
  },[printer,record.id,onDone]);
  return <div aria-hidden="true" style={{position:'fixed',left:-10000,top:0,width:302}}>
    <article ref={paper} data-finance-receipt dir="rtl" lang="ar">
      <header data-receipt-header><h3>{brandName}</h3><p data-receipt-title>{mndKindLabels[record.kind]} #{record.number}</p><p>{mndScopeLabels[record.scope]}</p></header>
      <div data-receipt-meta><p>التاريخ والوقت {when(record.countedAt)}</p>{record.warehouseName&&<p>المستودع {record.warehouseName}</p>}{record.documentCode&&<p>ورقة الجرد {record.documentCode}</p>}{record.note&&<p>{record.note}</p>}</div>
      <table data-receipt-items>
        <thead><tr><th>الصنف</th>{counted?<><th>النظام</th><th>الفعلي</th><th>الفرق</th></>:<th>الكمية</th>}</tr></thead>
        <tbody>{record.lines.map((line,index)=><tr key={index}><td>{line.name}{line.unit&&<small>{line.unit}</small>}</td>{counted?<><td>{qty(line.system)}</td><td>{qty(line.counted)}</td><td>{qty(line.difference)}</td></>:<td>{qty(line.system)}</td>}</tr>)}</tbody>
      </table>
      <div data-receipt-row><span>عدد الأصناف</span><strong>{qty(record.lines.length)}</strong></div>
      {counted&&<><div data-receipt-row><span>إجمالي العجز</span><strong>{qty(record.lines.reduce((s,l)=>s+Math.min(0,Number(l.difference??0)),0))}</strong></div><div data-receipt-row><span>إجمالي الزيادة</span><strong>{qty(record.lines.reduce((s,l)=>s+Math.max(0,Number(l.difference??0)),0))}</strong></div></>}
      <footer data-receipt-footer>طبع في {when(new Date().toISOString())}</footer>
    </article>
  </div>;
}
