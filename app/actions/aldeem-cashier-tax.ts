"use server";
import {z} from "zod";
import {getBrandFinanceContext} from "@/lib/data/brand-finance";
import {actionResult} from "@/lib/platform/action-result";
import type {BuyerCorrection,TaxState} from "@/lib/aldeem/cashier-tax";

async function rpc(op:string,input:Record<string,unknown>){
  const {cafe,client}=await getBrandFinanceContext("khayal-aldeem");
  if(cafe.slug!=="khayal-aldeem")throw new Error("الحساب غير متاح");
  const {data,error}=await client.rpc("aldeem_cashier_tax",{p_cafe:cafe.id,p_op:op,p_input:input});
  if(error)throw new Error(error.code==="42501"?"لا تملك صلاحية هذه العملية":/[\u0600-\u06ff]/.test(error.message)?error.message:"تعذر تنفيذ العملية أعد المحاولة");
  return data;
}
export async function taxAdminConfig(){return actionResult(async()=>await rpc("config",{}) as {points:{id:string;name:string;hours:number;revision:number}[];staff:{id:string;name:string;allowed:boolean}[]},"تعذر تحميل الإعدادات");}
export async function taxSetPolicy(point:string,hours:number,revision:number){return actionResult(async()=>await rpc("policy",{point:z.uuid().parse(point),hours:z.number().int().min(0).max(2147483647).parse(hours),revision:z.number().int().nonnegative().parse(revision)}),"تعذر حفظ المهلة");}
export async function taxSetPermission(actor:string,allowed:boolean){return actionResult(async()=>await rpc("permission",{actor:z.uuid().parse(actor),allowed:z.boolean().parse(allowed)}),"تعذر حفظ الصلاحية");}
export async function taxStamp(doc:string){return actionResult(async()=>await rpc("stamp",{doc:z.uuid().parse(doc)}),"تعذر تسجيل وقت الطباعة");}
export async function taxInvoiceState(doc:string,buyer?:BuyerCorrection){return actionResult(async()=>await rpc(buyer?"submit":"inspect",{doc:z.uuid().parse(doc),...(buyer?{buyer:z.object({vat:z.string().regex(/^3[0-9]{13}3$/),name:z.string().trim().min(2).max(150),address:z.string().trim().min(3).max(400)}).parse(buyer)}:{})}) as TaxState|null,"تعذر قراءة التصحيح أو حفظه");}
export async function taxPendingCount(){return actionResult(async()=>Number(await rpc("count",{})),"تعذر قراءة عدد الطلبات");}
export async function taxQueue(){return actionResult(async()=>await rpc("queue",{}) as {id:string;number:string;actor:string;buyer:BuyerCorrection;at:string}[],"تعذر تحميل الطلبات");}
export async function taxReview(doc:string,approve:boolean,reason:string){return actionResult(async()=>await rpc(z.boolean().parse(approve)?"approve":"reject",{doc:z.uuid().parse(doc),reason:z.string().max(300).parse(reason)}) as TaxState,"تعذرت مراجعة الطلب");}
