import { getBrandPhoneCountry } from "@/lib/data/brand-phone-country";
import { normalizeEmployeeContactPhones } from "@/lib/finance/contact-phones";
import 'server-only';
import {z} from 'zod';
import {getBrandFinanceContext} from './brand-finance';
import {hrActionSchema,hrQuerySchema,type HrQuery,type HrSnapshot} from '@/lib/erp/hr';
function failure(error:{code?:string;message?:string}|null){if(!error)return;if(error.code==='23505')throw new Error('الكود أو اسم المستند أو حساب الدخول مستخدم بالفعل');if(error.code==='23503')throw new Error('السجل مرتبط بموظفين أو مستندات أو مسارات ولا يمكن حذفه');if(error.message&&/[\u0600-\u06ff]/.test(error.message)&&error.message.length<300)throw new Error(error.message);throw new Error('تعذر تأكيد بيانات الموظفين');}
export async function readHr(query:Partial<HrQuery>={},slug?:string){const parsed=hrQuerySchema.safeParse(query);if(!parsed.success)throw new Error('راجع مرشحات الموظفين');return readHrForContext(await getBrandFinanceContext(slug),parsed.data);}
/** The same read with a context the caller already holds (Aldeem's employee page reads it once per request) */
export async function readHrForContext({client,cafe}:Awaited<ReturnType<typeof getBrandFinanceContext>>,query:HrQuery){const r=await client.rpc('erp_hr_read',{p_cafe_id:cafe.id,p_filter:query});failure(r.error);return {snapshot:{...r.data,cafeName:cafe.name} as HrSnapshot,slug:cafe.slug};}
export async function writeHr(input:unknown,requestId:string,slug:string){const parsed=hrActionSchema.safeParse(input);if(!parsed.success||!z.uuid().safeParse(requestId).success)throw new Error(parsed.success?'معرف الطلب غير صالح':parsed.error.issues.find(i=>/[\u0600-\u06ff]/.test(i.message))?.message||'راجع الحقول المطلوبة');const {client,cafe}=await getBrandFinanceContext(slug);if (parsed.data.action === 'save_employee') normalizeEmployeeContactPhones(parsed.data.data, await getBrandPhoneCountry(cafe.id));
const r=await client.rpc('erp_hr_write',{p_cafe_id:cafe.id,p_action:parsed.data.action,p_data:parsed.data.data,p_request_id:requestId});failure(r.error);return r.data as {id:string;flowId:string|null};}
