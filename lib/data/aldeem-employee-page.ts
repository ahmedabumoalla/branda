import 'server-only';
import { z } from 'zod';
import { getBrandFinanceContext } from './brand-finance';
import { readHrForContext } from './erp-hr';
import { aldeemSettingsAllowed } from './erp-settings';
import { hrQuerySchema } from '@/lib/erp/hr';
import { aldeemOperationalRoute } from '@/lib/aldeem/operational-sections';

export async function readAldeemEmployeePage(input: unknown) {
  const route = aldeemOperationalRoute(z.string().max(2000).parse(input));
  if (!route) throw new Error('مسار الموظفين غير صالح');
  const url = new URL(route, 'https://aldeem.invalid');
  const [domain, ...parts] = url.pathname.slice('/dashboard/system/'.length).split('/').filter(Boolean);
  const [first, mode] = parts;
  const id = first && !['create', 'settings', 'documents'].includes(first) ? z.uuid().parse(first) : null;
  if (domain !== 'employees' || parts.length > 2 || (mode && (!id || mode !== 'edit'))) throw new Error('مسار الموظفين غير صالح');
  const query = hrQuerySchema.parse({
    id, page: url.searchParams.get('page') || undefined, query: url.searchParams.get('query') || undefined,
    status: url.searchParams.get('status') || undefined, kind: url.searchParams.get('kind') || undefined,
    branchId: url.searchParams.get('branchId') || null, departmentId: url.searchParams.get('departmentId') || null,
  });
  const slug = 'khayal-aldeem';
  const context = await getBrandFinanceContext(slug);
  if (context.cafe.slug !== slug) throw new Error('هذه المساحة متاحة لفريق حساب الديم');
  if ((first === 'settings' || first === 'documents') && context.cafe.role !== 'owner' && !await aldeemSettingsAllowed(context.client, ['config-employees'], 'view')) throw new Error('هذا القسم غير مسموح لك');
  const { snapshot } = await readHrForContext(context, first === 'create' ? { ...query, id: '00000000-0000-4000-8000-000000000000' } : query);
  if (id && !snapshot.employees.some(employee => employee.id === id)) throw new Error('ملف الموظف غير متاح');
  const today = new Intl.DateTimeFormat('en-CA', {timeZone:'Asia/Riyadh'}).format(new Date());
  return { kind: 'employees' as const, props: { initial: snapshot, slug, parts, query, today } };
}
