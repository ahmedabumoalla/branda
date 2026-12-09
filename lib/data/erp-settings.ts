import 'server-only';
import {getBrandFinanceContext} from './brand-finance';
import {defaultSystemBrand,defaultSystemGeneral,type SystemSettingsSnapshot} from '@/lib/erp/settings';
import {readSaudiEinvoicePolicy} from './invoice-amendment';
export function systemSettingsError(error:{code?:string;message?:string}|null){if(!error)return;if(error.code==='42501')throw new Error('إعدادات النظام متاحة للمالك فقط');if(error.code==='40001')throw new Error('تغيرت الإعدادات أعد تحميل الصفحة');if(error.code==='23505')throw new Error('يوجد اتصال مفعل للقناة نفسها');if(/[\u0600-\u06ff]/.test(error.message??''))throw new Error(error.message);throw new Error('تعذر تأكيد الإعدادات');}
/** Whether the signed-in Aldeem user holds one of these settings page ticks (the owner and maintenance hold all) */
export async function aldeemSettingsAllowed(client:Awaited<ReturnType<typeof getBrandFinanceContext>>['client'],pages:readonly string[],action:'view'|'update'){const answers=await Promise.all(pages.map(page=>client.rpc('aldeem_settings_allowed',{p_page:page,p_action:action})));return answers.some(answer=>!answer.error&&answer.data===true);}
/** The owner's system settings. For Aldeem an employee also opens the parts of the settings pages ticked for him */
export async function systemSettingsContext(slug?:string,aldeem?:{pages:readonly string[];action:'view'|'update'}){const context=await getBrandFinanceContext(slug);if(context.cafe.role!=='owner'&&!(aldeem&&context.cafe.slug==='khayal-aldeem'&&await aldeemSettingsAllowed(context.client,aldeem.pages,aldeem.action)))throw new Error('إعدادات النظام متاحة للمالك فقط');return context;}
export async function readSystemSettings(slug?:string,aldeem?:{pages:readonly string[];action:'view'|'update'}):Promise<SystemSettingsSnapshot>{
  const c=await systemSettingsContext(slug,aldeem);
  const [r,original,saudiEinvoice]=await Promise.all([
    c.client.rpc('erp_system_settings_read',{p_cafe:c.cafe.id}),
    c.client.from('cafe_settings').select('owner_phone,tax_number,commercial_register,owner_name').eq('cafe_id',c.cafe.id).maybeSingle(),
    readSaudiEinvoicePolicy(c.client,c.cafe.id),
  ]);
  systemSettingsError(r.error);
  if(original.error)throw new Error('تعذر قراءة بيانات العلامة');
  return{...r.data,slug:c.cafe.slug,cafeId:c.cafe.id,brand:c.cafe.name,saudiEinvoice,general:{...defaultSystemGeneral,businessName:c.cafe.name,mobile:original.data?.owner_phone||'',taxNumber:original.data?.tax_number||'',identifier:original.data?.commercial_register||'',firstName:original.data?.owner_name||'',...r.data.general},appearance:{...defaultSystemBrand,...r.data.appearance},numbering:r.data.numbering||[]};
}
