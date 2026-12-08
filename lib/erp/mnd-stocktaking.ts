import {z} from 'zod';
import {branchScopeSchema} from './branches';

export type MndScope='menu'|'stock';
export type MndCountKind='opening'|'snapshot'|'reconciliation';
export const mndScopeLabels:Record<MndScope,string>={menu:'أصناف المنيو',stock:'الأصناف المخزنية'};
export const mndKindLabels:Record<MndCountKind,string>={opening:'جرد افتتاحي',snapshot:'تقرير جرد',reconciliation:'مطابقة جرد'};

export type MndRecordSummary={id:string;number:number;scope:MndScope;kind:MndCountKind;applied:boolean;countedAt:string;note:string;documentCode:string|null;documentStatus:string|null;lines:number;shortage:number;excess:number};
export type MndOverview={menuCount:number;menuCounted:number;stockCount:number;records:MndRecordSummary[]};
export type MndMenuRow={id:string;name:string;category:string|null;available:boolean;baseline:number|null;baselineAt:string|null;sold:number|null;returned:number|null;quantity:number|null};
export type MndStockRow={id:string;name:string;sku:string;unit:string;quantity:number;cost:number};
export type MndScopeData={scope:'menu';rows:MndMenuRow[]}|{scope:'stock';warehouseId:string;warehouses:{id:string;name:string;isDefault:boolean}[];rows:MndStockRow[]};
export type MndRecord={id:string;number:number;scope:MndScope;kind:MndCountKind;applied:boolean;countedAt:string;note:string;warehouseName:string|null;documentId:string|null;documentCode:string|null;documentStatus:string|null;lines:{name:string;unit:string;system:number|null;counted:number|null;difference:number|null}[]};

const quantity=z.number().finite().min(0).max(1e6).refine(v=>Math.round(v*1000)===v*1000,'الكمية بثلاث منازل عشرية كحد أقصى');
export const mndSaveSchema=z.object({
  requestId:z.uuid(),
  scope:z.enum(['menu','stock']),
  kind:z.enum(['opening','snapshot','reconciliation']),
  apply:z.boolean().default(true),
  note:z.string().trim().max(500).default(''),
  warehouseId:z.union([z.uuid(),z.literal('')]).default(''),
  effectiveOn:z.iso.date(),
  lines:z.array(z.object({id:z.uuid(),quantity})).max(500).default([]),
  branchScope:branchScopeSchema.nullable().optional(),
}).refine(v=>v.kind==='snapshot'||v.lines.length>0,'أدخل كمية صنف واحد على الأقل').refine(v=>new Set(v.lines.map(l=>l.id)).size===v.lines.length,'الصنف مكرر في الجرد');
export type MndSaveInput=z.input<typeof mndSaveSchema>;
