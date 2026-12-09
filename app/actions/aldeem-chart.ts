'use server';

import { getBrandFinanceContext } from '@/lib/data/brand-finance';
import { z } from 'zod';
import { actionResult } from '@/lib/platform/action-result';
import type { AccountLedger, LiveAccount } from '@/lib/aldeem/chart-live';

export async function readAldeemChartNames() {
  return actionResult(async () => {
    const { cafe } = await getBrandFinanceContext('khayal-aldeem');
    if (cafe.slug !== 'khayal-aldeem' || cafe.role !== 'owner') {
      throw new Error('هذه المساحة متاحة لمالك حساب الديم');
    }
    return (await import('@/lib/data/aldeem-chart-names.json')).default;
  }, 'تعذر تحميل أسماء الحسابات');
}

// The live chart: the database checks the accounting read permission (owner, or an employee with the chart page ticked)
async function chart<T>(mode: 'tree' | 'ledger', account: string | null) {
  const { client, cafe } = await getBrandFinanceContext('khayal-aldeem');
  if (cafe.slug !== 'khayal-aldeem') throw new Error('هذه المساحة خاصة بحساب الديم');
  const { data, error } = await client.rpc('aldeem_chart_read', { p_mode: mode, p_account: account });
  if (error) throw new Error(/[؀-ۿ]/.test(error.message) ? error.message : 'تعذر تحميل الحسابات');
  return data as T;
}
export async function readAldeemChartTreeAction() {
  return actionResult(() => chart<LiveAccount[]>('tree', null), 'تعذر تحميل شجرة الحسابات');
}
export async function readAldeemAccountLedgerAction(account: string) {
  return actionResult(() => chart<AccountLedger>('ledger', z.uuid().parse(account)), 'تعذر تحميل حركات الحساب');
}
/** One account's ledger from an offset, for the report export; aldeem_chart_read keeps the accounting read check */
export async function readAldeemAccountLedgerPageAction(account: string, offset: number) {
  return actionResult(async () => {
    const { client, cafe } = await getBrandFinanceContext('khayal-aldeem');
    if (cafe.slug !== 'khayal-aldeem') throw new Error('هذه المساحة خاصة بحساب الديم');
    const { data, error } = await client.rpc('aldeem_chart_read_page', { p_account: z.uuid().parse(account), p_offset: z.number().int().min(0).max(1000000).parse(offset) });
    if (error) throw new Error(/[؀-ۿ]/.test(error.message) ? error.message : 'تعذر تحميل حركات الحساب');
    return data as AccountLedger;
  }, 'تعذر تحميل حركات الحساب');
}
