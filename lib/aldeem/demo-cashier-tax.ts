import {validBuyer,type BuyerCorrection,type GracePolicy,type TaxPair,type TaxState} from "./cashier-tax";
type RequestInfo={id:string;number:string;actor:string;buyer:BuyerCorrection;at:string;status:"pending"|"issued"|"rejected";reason?:string};
type InvoiceLog={counter:string;first:string;hours:number;pair?:TaxPair;request?:RequestInfo};
function issue(buyer:BuyerCorrection):TaxPair{const suffix=crypto.randomUUID().slice(0,12).toUpperCase();return {credit:"CN-"+suffix,replacement:"TX-"+suffix,buyer,issued:new Date().toISOString()};}
const notify=()=>window.dispatchEvent(new Event("aldeem-tax-queue"));
export function demoDirect(id:string){
  try{return JSON.parse(localStorage.getItem("aldeem:demo:seller-definition:v1:"+id)??"{}").flags?.includes("إصدار التصحيح الضريبي مباشرة")===true;}catch{return false;}
}
async function database(){
  return new Promise<IDBDatabase>((resolve,reject)=>{const req=indexedDB.open("aldeem-demo-cashier-tax",1);req.onupgradeneeded=()=>req.result.createObjectStore("data");req.onerror=()=>reject(new Error("تعذر فتح سجل التصحيحات على الجهاز"));req.onsuccess=()=>resolve(req.result);});
}
async function change<T>(policyId:string,docId:string,work:(p:GracePolicy,log:InvoiceLog|undefined,store:IDBObjectStore)=>T):Promise<T>{
  const db=await database();
  try{return await new Promise<T>((resolve,reject)=>{
    const tx=db.transaction("data","readwrite"),store=tx.objectStore("data");
    const policy=store.get("point:"+policyId),record=store.get("doc:"+docId);let result:T,issue:unknown;
    record.onsuccess=()=>{try{result=work(policy.result??{hours:0,revision:0},record.result,store);}catch(e){issue=e;tx.abort();}};
    tx.oncomplete=()=>resolve(result);tx.onabort=()=>reject(issue??new Error("تعذر حفظ التغيير على الجهاز"));tx.onerror=()=>reject(issue??tx.error);
  });}finally{db.close();}
}
export function demoGrace(counter:string,hours?:number,revision?:number){return change(counter,"",(p,_l,s)=>{
  if(hours===undefined)return p;
  if(p.revision!==revision||!Number.isInteger(hours)||hours<0||hours>2147483647)throw new Error("راجع المدة وأعد تحميل إعداد الكاونتر");
  const next={hours,revision:p.revision+1};s.put(next,"point:"+counter);return next;
});}
export function demoPrintStamp(counter:string,id:string){return change(counter,id,(p,r,s)=>{
  if(!r)s.put({counter,first:new Date().toISOString(),hours:p.hours},"doc:"+id);
});}
export function demoTaxState(counter:string,id:string,existingVat:string,buyer?:BuyerCorrection,actor?:{id:string;name:string},number=id){return change<TaxState>(counter,id,(p,r,s)=>{
  const until=r&&r.hours&&p.hours?new Date(Date.parse(r.first)+3600000*Math.min(r.hours,p.hours)).toISOString():null;
  const reason=existingVat?"يوجد رقم ضريبي على الفاتورة":!r?"لم تُسجل طباعة لهذه الفاتورة":r.counter!==counter?"الفاتورة تابعة لكاونتر آخر":!until?"مهلة التصحيح غير مفعلة لهذا البيع":Date.now()>=Date.parse(until)?"انتهت مهلة إضافة الرقم الضريبي":"";
  let pair=r?.pair??null;
  let request=r?.request;const direct=!!actor&&demoDirect(actor.id);
  if(buyer&&!pair&&request?.status!=="pending"){
    if(reason||!r||!validBuyer(buyer)||!actor?.id)throw new Error(reason||"اختر الموظف وأكمل بيانات المشتري");
    pair=direct?issue(buyer):null;request={id,number,actor:actor.name,buyer,at:new Date().toISOString(),status:direct?"issued":"pending"};
    s.put({...r,request,pair:pair??undefined},"doc:"+id);
  }
  return {first:r?.first??null,until,reason,allowed:!reason&&!pair&&request?.status!=="pending",pair,status:request?.status??"",reviewReason:request?.reason,direct};
});}
export async function demoQueue():Promise<RequestInfo[]> {
 const db=await database();
 try{return await new Promise((resolve,reject)=>{const read=db.transaction("data").objectStore("data").getAll();read.onsuccess=()=>resolve(read.result.flatMap(row=>row.request?.status==="pending"?[row.request]:[]));read.onerror=()=>reject(read.error);});}finally{db.close();}
}
export async function demoReview(id:string,approve:boolean,reason:string){
 await change("",id,(_p,row,store)=>{
   if(!row||row.request?.status!=="pending")throw new Error("لم يعد الطلب معلقًا");
   if(!approve&&!reason.trim())throw new Error("اكتب سبب الرفض");
   store.put({...row,pair:approve?issue(row.request.buyer):undefined,request:{...row.request,status:approve?"issued":"rejected",reason:approve?"":reason.trim()}},"doc:"+id);
 });
 notify();
}
