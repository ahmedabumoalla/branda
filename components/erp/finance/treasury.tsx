"use client";
import {useRouter} from '../navigation';
import {ScopedTreasury} from './treasury-workspace';
import {TreasuryApiProvider} from './treasury-api';
import type {BranchScope} from '@/lib/erp/branches';
import type {FinanceSnapshot} from '@/lib/finance/brand-finance';
import {usePageCan} from '@/components/aldeem/people/page-capability';
import {isAldeemCafe} from '@/lib/platform/aldeem';
// Aldeem: the buttons follow the «الخزائن» ticks the database checks for each operation; other brands keep the finance role
export function ErpTreasury({snapshot,canApprove,scope}:{snapshot:FinanceSnapshot;canApprove:boolean;scope:BranchScope|null}){const router=useRouter();const page=usePageCan('finance-treasuries');const aldeem=isAldeemCafe(snapshot.cafe);
 const can=aldeem?{create:page.can('create'),update:page.can('update'),delete:page.can('delete'),approve:page.can('approve')}:undefined;
 return <TreasuryApiProvider scope={scope}><ScopedTreasury snapshot={aldeem||canApprove?snapshot:{...snapshot,role:'auditor'}} can={can} slug={snapshot.cafe.slug} onRefresh={()=>router.refresh()}/></TreasuryApiProvider>;}
