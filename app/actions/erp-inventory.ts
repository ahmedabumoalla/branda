'use server';
import {branchRpc} from '@/lib/data/erp-branches';
import {branchInput} from '@/lib/erp/branches';
import {inventoryContext} from '@/lib/data/erp-inventory';
import {inventoryCommandSchema,type InventorySnapshot} from '@/lib/erp/inventory';
import {assetError} from '@/lib/data/erp-assets';
import {revalidatePath} from 'next/cache';
import {randomUUID} from 'node:crypto';
import {createAdminClient} from '@/lib/supabase/admin';
import {INVENTORY_IMAGE_BUCKET, isInventoryImagePath} from '@/lib/finance/inventory-catalog';
export async function executeInventory(input:unknown,slug?:string){
  try{
    const command=inventoryCommandSchema.parse(branchInput(input));
    const{client,cafe}=await inventoryContext(true,slug);
    // Khayal Aldeem: the unit barcodes and prices of the item form travel with the item and are saved by their own function after it
    const unitCodes=cafe.slug==='khayal-aldeem'&&command.action==='item'?(command.payload.payload as Record<string,unknown>|undefined)?.unitCodes:undefined;
    if(command.action==='item'&&command.payload.payload&&'unitCodes' in (command.payload.payload as Record<string,unknown>)){const{unitCodes:_dropped,...rest}=command.payload.payload as Record<string,unknown>;void _dropped;command.payload.payload=rest;}
    if (cafe.slug === 'khayal-aldeem' && command.action === 'item') {
      const details = command.payload.payload as Record<string, unknown> | undefined;
      const price = details?.wholesalePrice;
      if (price !== undefined && (typeof price !== 'number' || !Number.isFinite(price) || price <= 0 || price > 1e9 || Number(price.toFixed(2)) !== price)) {
        throw new Error('أدخل سعر جملة موجبًا بمنزلتين عشريتين كحد أقصى أو اتركه فارغًا');
      }
      const image = details?.imagePath;
      if (image !== undefined && image !== '' && !isInventoryImagePath(image, cafe.id)) throw new Error('صورة المنتج غير صالحة لهذا الحساب أعد رفعها');
    }
    if(command.action==='document'){
      const details=command.payload.payload as Record<string,unknown>|undefined;
      if(details?.purpose==='disposal'&&(command.payload.kind!=='issue'||String(details.note??'').trim().length<5))throw new Error('حدد إذن صرف مخزني واكتب سبب الإتلاف بخمسة أحرف على الأقل');
    }
    if(command.action==='item'&&command.payload.unitTemplateId){
      const current=await client.rpc('erp_inventory_read',{p_cafe:cafe.id,p_query:{id:command.id||null}});
      assetError(current.error);
      const snapshot=current.data as Pick<InventorySnapshot,'catalogs'|'units'>|null;
      if(!Array.isArray(snapshot?.catalogs)||!Array.isArray(snapshot?.units))throw new Error('تعذر التحقق من قالب الوحدات أعد تحميل الصفحة');
      const template=snapshot.catalogs.find(row=>row.id===command.payload.unitTemplateId&&row.kind==='unit_template'&&row.active);
      if(!template)throw new Error('قالب الوحدات غير متاح لهذا الصنف');
      const units=(Array.isArray(template.payload.units)?template.payload.units:[]) as {name?:unknown;factor?:unknown}[];
      const baseUnits=units.filter(unit=>unit&&Number(unit.factor)===1);
      if(baseUnits.length!==1||typeof baseUnits[0].name!=='string')throw new Error('قالب الوحدات يحتاج وحدة أساسية واحدة بمعامل ١');
      const base=snapshot.units.find(unit=>unit.id===command.payload.unitId);
      if(!base||base.name!==baseUnits[0].name)throw new Error('الوحدة الأساسية للصنف يجب أن تطابق الوحدة الأساسية في القالب');
      const details=command.payload.payload as Record<string,unknown>|undefined;
      for(const key of ['buyUnitName','saleUnitName']){
        const name=details?.[key];
        if(name!==undefined&&name!==null&&name!==''&&!units.some(unit=>unit&&unit.name===name))throw new Error('وحدة الشراء والبيع يجب أن تكون من وحدات القالب المختار');
      }
    }
    const{data,error}=await branchRpc(client,cafe.id,'erp_inventory_write',{p_cafe:cafe.id,p_command:command},input);
    assetError(error);
    // Khayal Aldeem: the product photo uploaded in the item form, after the database accepted the item save for this employee or owner
    const image=cafe.slug==='khayal-aldeem'&&command.action==='item'?(command.payload.payload as Record<string,unknown>|undefined)?.imagePath:undefined;
    if(typeof image==='string'&&image&&data?.id){
      const [folder,file]=image.split('/');
      const stored=await createAdminClient().storage.from(INVENTORY_IMAGE_BUCKET).list(folder,{search:file,limit:1});
      if(stored.error||!stored.data?.some(object=>object.name===file))throw new Error('تم حفظ الصنف وصورة المنتج غير موجودة أعد رفعها');
      // The item's own photo column is written by the finance item save, which keeps the code, barcode, unit and links it already has
      const item=command.payload as {name?:unknown;unitId?:unknown;minQuantity?:unknown};
      const saved=await client.rpc('brand_finance_execute',{p_cafe_id:cafe.id,p_operation:'item',p_request_id:randomUUID(),p_payload:{id:data.id,name:item.name,unitId:item.unitId,sku:'',barcode:'',minQuantity:item.minQuantity,imagePath:image}});
      if(saved.error)throw new Error('تم حفظ الصنف وتعذر حفظ صورة المنتج أعد رفعها');
    }
    if(Array.isArray(unitCodes)&&data?.id){
      const rows=(unitCodes as {name?:unknown;barcode?:unknown;price?:unknown}[]).slice(0,30).map(row=>({name:String(row?.name??''),barcode:String(row?.barcode??'').trim(),price:typeof row?.price==='number'&&Number.isFinite(row.price)?row.price:null}));
      const units=await client.rpc('aldeem_item_units_save',{p_cafe:cafe.id,p_item:data.id,p_units:rows});
      if(units.error)throw new Error(`تم حفظ بيانات الصنف ولم تحفظ وحدات الباركود والأسعار ${units.error.message}`);
    }
    revalidatePath('/dashboard/system/inventory','layout');
    revalidatePath(`/finance/${cafe.slug}/system/inventory`,'layout');
    return{ok:true as const,data:data as {id:string;financeDocumentId?:string;count?:number}};
  }catch(error){return{ok:false as const,message:error instanceof Error?error.message:'تعذر تنفيذ عملية المخزون'};}
}
