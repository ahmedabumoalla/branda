import {notFound,redirect} from 'next/navigation';
import { redirectAldeemHome } from "@/lib/aldeem/finance-home";
import {getSessionUser} from '@/lib/supabase/server';
import {getBrandFinanceContext} from '@/lib/data/brand-finance';
import {PackagingWorkspace} from '@/components/aldeem/packaging-workspace';
import {loadPackDirectory} from '@/app/actions/aldeem-packaging';

export default async function PackagingPage({params}:{params:Promise<{slug:string}>}){
  const {slug}=await params;
  if(slug!=='khayal-aldeem')notFound();
  // Khayal Aldeem: this page lives in the Aldeem dashboard, where the page ticks apply
  await redirectAldeemHome(slug);
  if(!await getSessionUser())redirect('/finance/khayal-aldeem/system/login');
  const ctx=await getBrandFinanceContext(slug).catch(()=>null);
  if(!ctx||ctx.cafe.slug!==slug)notFound();
  return <PackagingWorkspace initialResult={await loadPackDirectory()}/>;
}
