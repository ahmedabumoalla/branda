"use client";
// «ملف البنك للرواتب»: the approved payslips of a payroll run as an Excel salary transfer file in the layout Saudi banks and the
// wage protection service take. The data comes from the database, which checks the payroll page's «تحصيل وسداد» tick (migration 20261210150000); the file is built
// here and only after every employee in it has a valid IBAN and identity number
import {useState} from "react";
import {Modal} from "@/components/dashboard/ui/modal";
import {readAldeemPayrollBankFile} from "@/app/actions/aldeem-payroll";
import {buildPayrollBankWorkbook,payrollBankFileName,preparePayrollBankFile,type PayrollBankData} from "@/lib/export/aldeem-payroll-bank-file";
import s from "../erp.module.css";
const money=(n:number)=>n.toLocaleString("en-US",{minimumFractionDigits:2,maximumFractionDigits:2});
export function AldeemPayrollBankFile({slug,runId}:{slug:string;runId:string}){
 const [data,setData]=useState<PayrollBankData|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState("");
 const prepared=data?preparePayrollBankFile(data):null;
 async function check(){if(busy)return;setBusy(true);setError("");try{const r=await readAldeemPayrollBankFile(slug,runId,false);if(r.ok)setData(r.data);else setError(r.message);}catch{setError("تعذر تجهيز ملف البنك أعد المحاولة");}finally{setBusy(false);}}
 async function download(){
  if(busy)return;setBusy(true);setError("");
  try{
   const r=await readAldeemPayrollBankFile(slug,runId,true);
   if(!r.ok){setError(r.message);return;}
   setData(r.data);
   const {default:ExcelJS}=await import("exceljs");
   const {book,prepared:fresh}=buildPayrollBankWorkbook(ExcelJS,r.data);
   if(fresh.blocking){setError("أكمل بيانات الموظفين المذكورة قبل تحميل الملف");return;}
   const buffer=await book.xlsx.writeBuffer();
   const url=URL.createObjectURL(new Blob([buffer],{type:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"}));
   const link=document.createElement("a");link.href=url;link.download=`${payrollBankFileName(r.data)}.xlsx`;document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
  }catch{setError("تعذر إنشاء ملف Excel أعد المحاولة");}finally{setBusy(false);}
 }
 return <>
  <button type="button" className={s.button} disabled={busy} onClick={()=>void check()}>ملف البنك للرواتب Excel</button>
  {error&&!data&&<p className={s.error} role="alert">{error}</p>}
  <Modal open={!!data} title="ملف البنك للرواتب" onClose={()=>{if(!busy){setData(null);setError("");}}} panelClassName={s.dialog}>
   {prepared&&data&&<div className={s.workspace}>
    <p className={s.muted}>مسير رقم {data.run.number} للفترة {data.run.from} إلى {data.run.to} ويضم القسائم المعتمدة فقط بالمبالغ المرحلة في القيود</p>
    <div className={s.inline}><span className={s.badge}>الموظفون في الملف: {prepared.totals.employees}</span><span className={s.badge}>صافي الرواتب: {money(prepared.totals.net)} ر.س</span><span className={s.badge}>الاستقطاعات: {money(prepared.totals.deductions)} ر.س</span></div>
    {prepared.issues.length>0&&<div className={s.tableScroll}><table className={s.table}><thead><tr><th>رقم الموظف</th><th>الموظف</th><th>الملاحظة</th><th>الأثر</th></tr></thead><tbody>{prepared.issues.map((issue,index)=><tr key={`${issue.employeeId}-${index}`}><td>{issue.code}</td><td>{issue.name}</td><td>{issue.message}</td><td>{issue.blocking?"يمنع التحميل":"خارج الملف"}</td></tr>)}</tbody></table></div>}
    {prepared.blocking?<p className={s.error} role="alert">أكمل الآيبان ورقم الهوية أو الإقامة في ملفات الموظفين المذكورين ثم أعد التحقق</p>:<p className={s.muted}>الملف جاهز للرفع إلى البنك أو منصة مدد ويحتوي ورقة الملخص وورقة الملاحظات</p>}
    {error&&<p className={s.error} role="alert">{error}</p>}
    <div className={s.inline}><button type="button" className={s.primary} disabled={busy||prepared.blocking} onClick={()=>void download()}>تحميل ملف Excel</button><button type="button" className={s.button} disabled={busy} onClick={()=>void check()}>إعادة التحقق</button></div>
   </div>}
  </Modal>
 </>;
}
