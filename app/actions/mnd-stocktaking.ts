'use server';
import {createHash} from 'node:crypto';
import {revalidatePath} from 'next/cache';
import {z} from 'zod';
import {getBrandFinanceContext} from '@/lib/data/brand-finance';
import {branchRpc} from '@/lib/data/erp-branches';
import {assetError} from '@/lib/data/erp-assets';
import {isHospitalStore} from '@/lib/commerce/hospital-profile';
import {inventoryCommandSchema} from '@/lib/erp/inventory';
import {mndSaveSchema,type MndRecord,type MndScopeData,type MndStockRow} from '@/lib/erp/mnd-stocktaking';

type Result<T>={ok:true;data:T}|{ok:false;message:string};
const fail=(error:unknown)=>({ok:false as const,message:error instanceof Error?error.message:'تعذر تنفيذ عملية الجرد'});

/** MND only; the database functions check the owner again */
async function mndContext(){
  const ctx=await getBrandFinanceContext();
  if(!isHospitalStore(ctx.cafe.slug)||ctx.cafe.role!=='owner')throw new Error('جرد المنيو متاح لمالك حساب MND فقط');
  return ctx;
}

/** A stable request id for each step of one count, so a retried count never repeats a step */
function stepId(requestId:string,step:string){
  const h=createHash('sha256').update(`${requestId}:${step}`).digest('hex');
  return `${h.slice(0,8)}-${h.slice(8,12)}-5${h.slice(13,16)}-${((parseInt(h[16],16)&3)|8).toString(16)}${h.slice(17,20)}-${h.slice(20,32)}`;
}

export async function readMndScope(scope:'menu'|'stock',warehouseId?:string):Promise<Result<MndScopeData>>{
  try{
    const {client,cafe}=await mndContext();
    const wid=warehouseId&&z.uuid().safeParse(warehouseId).success?warehouseId:null;
    const {data,error}=await client.rpc('mnd_stocktaking_scope',{p_cafe:cafe.id,p_scope:scope==='stock'?'stock':'menu',p_warehouse:wid});
    assetError(error);
    return {ok:true,data:data as MndScopeData};
  }catch(error){return fail(error);}
}

export async function readMndRecord(id:string):Promise<Result<MndRecord>>{
  try{
    const {client,cafe}=await mndContext();
    const {data,error}=await client.rpc('mnd_stocktaking_record',{p_cafe:cafe.id,p_id:z.uuid().parse(id)});
    assetError(error);
    return {ok:true,data:data as MndRecord};
  }catch(error){return fail(error);}
}

export async function saveMndStocktaking(input:unknown):Promise<Result<{id:string;number:number}>>{
  try{
    const command=mndSaveSchema.parse(input);
    const {client,cafe}=await mndContext();
    let inventoryDocumentId:string|undefined;
    // Stock items keep the original inventory: an ordinary stocktake document, finished and posted by erp_inventory_write
    if(command.scope==='stock'&&command.kind!=='snapshot'){
      const levels=await client.rpc('mnd_stocktaking_scope',{p_cafe:cafe.id,p_scope:'stock',p_warehouse:command.warehouseId||null});
      assetError(levels.error);
      const scope=levels.data as Extract<MndScopeData,{scope:'stock'}>;
      const rows=new Map<string,MndStockRow>(scope.rows.map(row=>[row.id,row]));
      const lines=command.lines.map(line=>{const row=rows.get(line.id);if(!row)throw new Error('الصنف المخزني غير متاح');return {itemId:row.id,quantity:0,factor:1,unitName:row.unit,unitCost:Math.round(Number(row.cost)*1e6)/1e6,countedQuantity:line.quantity,payload:{}};});
      const scoped={branchScope:command.branchScope??null};
      const write=async(step:string,body:Record<string,unknown>)=>{
        const parsed=inventoryCommandSchema.parse({...body,requestId:stepId(command.requestId,step)});
        const {data,error}=await branchRpc(client,cafe.id,'erp_inventory_write',{p_cafe:cafe.id,p_command:parsed},scoped);
        assetError(error);
        return data as {id:string};
      };
      const state=async(id:string)=>{const {data,error}=await client.rpc('mnd_stocktaking_document_state',{p_cafe:cafe.id,p_document:id});assetError(error);return data as {status:string;revision:number};};
      const created=await write('document',{action:'document',id:'',revision:0,payload:{kind:'stocktake',code:'',warehouseId:scope.warehouseId,toWarehouseId:'',partyId:'',effectiveOn:command.effectiveOn,payload:{note:command.note||(command.kind==='opening'?'جرد افتتاحي':'مطابقة جرد'),countByDate:false,mndCountRequest:command.requestId,mndCountKind:command.kind},lines}});
      inventoryDocumentId=created.id;
      let doc=await state(created.id);
      const post=command.kind==='opening'||command.apply;
      for(let attempt=0;attempt<2;attempt++){
        if(doc.status==='draft'){await write(`finish:${doc.revision}`,{action:'finish_count',id:created.id,revision:doc.revision,payload:{}});doc=await state(created.id);}
        if(!post||doc.status!=='counted')break;
        try{await write(`post:${doc.revision}`,{action:'post',id:created.id,revision:doc.revision,payload:{}});doc=await state(created.id);break;}
        catch(error){
          // A sale moved the stock between saving and posting: refresh the system count once and post again
          if(attempt>0||!(error instanceof Error)||!error.message.includes('حدث العدد بالبرنامج'))throw error;
          await write(`sync:${doc.revision}`,{action:'sync_count',id:created.id,revision:doc.revision,payload:{}});doc=await state(created.id);
        }
      }
    }
    const {data,error}=await client.rpc('mnd_stocktaking_save',{p_cafe:cafe.id,p_command:{requestId:command.requestId,scope:command.scope,kind:command.kind,apply:command.apply,note:command.note,warehouseId:command.warehouseId,inventoryDocumentId:inventoryDocumentId??'',lines:command.scope==='menu'?command.lines.map(line=>({productId:line.id,quantity:line.quantity})):[]}});
    assetError(error);
    revalidatePath('/dashboard/system/inventory','layout');
    revalidatePath(`/finance/${cafe.slug}/system/inventory`,'layout');
    return {ok:true,data:data as {id:string;number:number}};
  }catch(error){return fail(error);}
}
