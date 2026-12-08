import 'server-only';
import {getBrandFinanceContext} from '@/lib/data/brand-finance';
import {assetError} from '@/lib/data/erp-assets';
import {isHospitalStore} from '@/lib/commerce/hospital-profile';
import {branchScopeSchema,type BranchScope} from '@/lib/erp/branches';
import type {MndOverview} from '@/lib/erp/mnd-stocktaking';

/** MND owner only: the two-section stocktaking page. Every other brand and role keeps the original list (null) */
export async function readMndStocktakingPage():Promise<{overview:MndOverview;cafeId:string;cafeName:string;branchScope:BranchScope|null}|null>{
  const {client,cafe}=await getBrandFinanceContext();
  if(!isHospitalStore(cafe.slug)||cafe.role!=='owner')return null;
  const [overview,branch]=await Promise.all([
    client.rpc('mnd_stocktaking_overview',{p_cafe:cafe.id}),
    client.rpc('erp_branch_context',{p_cafe:cafe.id}),
  ]);
  // Until the migration is applied the original list stays in place
  if(overview.error?.code==='PGRST202')return null;
  assetError(overview.error);
  const scope=branchScopeSchema.safeParse(branch.data?.scope);
  return {overview:overview.data as MndOverview,cafeId:cafe.id,cafeName:cafe.name,branchScope:scope.success?{branchId:scope.data.branchId,revision:scope.data.revision}:null};
}
