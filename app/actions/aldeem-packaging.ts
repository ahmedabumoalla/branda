'use server';

import { z } from 'zod';
import { getBrandFinanceContext } from '@/lib/data/brand-finance';
import { actionResult } from '@/lib/platform/action-result';
import type { EntryField, EntryOperation, EntryOption, PackData, PackSite, PackView } from '@/lib/aldeem/packaging';

async function connection() {
  const {client,cafe} = await getBrandFinanceContext('khayal-aldeem');
  if (cafe.slug !== 'khayal-aldeem') throw new Error('لا تملك صلاحية هذا الحساب');
  return {client, scope:cafe.id};
}
export async function loadPackDirectory() {
  return actionResult(async () => {
    const {client,scope} = await connection();
    const {data,error} = await client.rpc('aldeem_pack_read',{p_cafe:scope,p_mode:'sites',p_warehouse:null});
    if (error) throw new Error(error.message);
    return data as PackSite[];
  }, 'تعذر تحميل دليل المستودعات');
}
export async function loadMovementOptions(warehouse:string, operation:EntryOperation, field:EntryField, value?:string) {
  return actionResult(async () => {
    z.uuid().parse(warehouse);
    z.enum(['receipt','issue','opening']).parse(operation);
    z.enum(['items','item','barcode','accounts','suppliers']).parse(field);
    if(field==='item') z.uuid().parse(value);
    if(field==='barcode') z.string().min(1).max(64).parse(value);
    const {client,scope}=await connection();
    const {data,error}=await client.rpc('aldeem_movement_options',{p_cafe:scope,p_warehouse:warehouse,p_operation:operation,p_field:field,p_value:value??null});
    if(error)throw new Error(error.message);
    return data as EntryOption[];
  }, 'تعذر تحميل خيارات الحقل');
}
export async function loadPackView(view: Exclude<PackView,'entry'>, warehouse?: string) {
  return actionResult(async () => {
    z.enum(['stock','items','count','report','settings','staff','alerts']).parse(view);
    if (warehouse) z.uuid().parse(warehouse);
    const {client,scope} = await connection();
    async function read<T>(mode: string, site: string | null): Promise<T> {
      const {data,error} = await client.rpc('aldeem_pack_read',{p_cafe:scope,p_mode:mode,p_warehouse:site});
      if (error) throw new Error(error.message);
      return data as T;
    }
    const sites = await read<PackSite[]>('sites',null);
    const site = warehouse ? sites.find(s=>s.id===warehouse) : sites[0];
    if (!site) throw new Error('لا يوجد مستودع مسند لهذا الموظف');
    const output: PackData={sites,site,items:[],history:[],accounts:[],suppliers:[],catalog:[],centers:[],staff:[],pending:[]};
    const jobs:Promise<void>[]=[];
    if (['stock','items','count','report','alerts'].includes(view)) jobs.push(read<PackData['items']>(view==='report'?'report':'stock',site.id).then(v=>{output.items=v;}));
    if (view==='items'||view==='count'&&site.rights.includes('count')) jobs.push(read<Pick<PackData,'accounts'|'suppliers'|'catalog'>>('lookups',site.id).then(v=>{Object.assign(output,v);}));
    if (view==='count'&&site.rights.includes('approve')) jobs.push(read<PackData['pending']>('pending',site.id).then(v=>{output.pending=v;}));
    if (view==='report') jobs.push(read<PackData['history']>('history',site.id).then(v=>{output.history=v;}));
    if (view==='settings') jobs.push(read<PackData['centers']>('settings',site.id).then(v=>{output.centers=v;}),
      Promise.resolve(client.rpc('aldeem_branch_directory')).then(({data})=>{output.branches=((data as {branches?:{id:string;name:string;active:boolean}[]}|null)?.branches??[]).filter(b=>b.active).map(b=>({id:b.id,name:b.name}));}));
    if (view==='staff') jobs.push(read<PackData['staff']>('staff',site.id).then(v=>{output.staff=v;}));
    await Promise.all(jobs);
    return output;
  }, 'تعذر تحميل بيانات المستودع');
}
export async function savePackAction(request: string, action: string, payload: Record<string,unknown>) {
  return actionResult(async () => {
    z.uuid().parse(request);
    z.enum(['warehouse','permissions','supplier','item','opening','receipt','issue','count','approve','cancel_count']).parse(action);
    const {client,scope} = await connection();
    const {data,error} = await client.rpc('aldeem_pack_write',{p_cafe:scope,p_request:request,p_action:action,p:payload});
    if (error) {
      if(error.code==='23505') throw new Error('الرمز أو الباركود أو الرصيد الافتتاحي مسجل مسبقًا');
      if(error.code==='23514') throw new Error('راجع بيانات الحقول وحدود القيم المدخلة');
      throw new Error(error.message);
    }
    return String(data);
  }, 'تعذر حفظ العملية');
}
