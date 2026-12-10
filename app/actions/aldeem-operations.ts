'use server';

import { z } from 'zod';
import { actionResult } from '@/lib/platform/action-result';
import { aldeemOperationalRoute, aldeemRouteSections } from '@/lib/aldeem/operational-sections';
import { getBrandFinanceContext, readBrandFinanceSnapshot } from '@/lib/data/brand-finance';
import { readInventory } from '@/lib/data/erp-inventory';
import { inventoryKinds, inventoryModules } from '@/lib/erp/inventory';
import { readAccountingForContext } from '@/lib/data/erp-accounting';
import { accountingSections } from '@/lib/erp/accounting';
import { readErpFinance } from '@/lib/data/erp-finance';
import { getFinanceTreasury } from '@/lib/data/erp-treasury';
import { branchScopeOf } from '@/lib/erp/branches';
import { financeSections, type BankStatementDetail } from '@/lib/erp/finance';
import { readBranches } from '@/lib/data/erp-branches';
import type { FinanceSnapshot } from '@/lib/finance/brand-finance';
import { readAldeemEmployeePage } from '@/lib/data/aldeem-employee-page';
import { readPayroll } from '@/lib/data/erp-payroll';
import { payrollSections } from '@/lib/erp/payroll';
import { readOrganization } from '@/lib/data/erp-organization';
import { organizationKindSchema } from '@/lib/erp/organization';
import { readErpRoles } from '@/lib/data/erp-roles';
import { readAttendance, attendanceQuerySchema } from '@/lib/data/erp-attendance';
import { attendanceModules } from '@/lib/erp/attendance';
import { aldeemSettingsAllowed, readSystemSettings } from '@/lib/data/erp-settings';
import { systemSettingsSections, type SystemSettingsSection } from '@/lib/erp/settings';
import { defaultSystemProducts } from '@/lib/erp/settings-products';
import { getFinanceInvoiceSettings } from '@/app/actions/finance-invoice-settings';
import type { OverviewSnapshot } from '@/lib/erp/overview';
import { readTasks } from '@/lib/data/erp-tasks';
import { taskQuerySchema } from '@/lib/erp/tasks';
import { readCommissions } from '@/lib/data/erp-commissions';
import { commissionListQuerySchema } from '@/lib/erp/commissions';
import { readTemplatesSnapshot } from '@/lib/data/erp-templates';
import { ALDEEM_PRINT_TEMPLATE_KINDS } from '@/lib/aldeem/print-templates';

const slug = 'khayal-aldeem';
const day = (offset = 0) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Riyadh' }).format(new Date(Date.now() + offset * 86400000));

/** Read only the entered domain, including its search and refresh requests. */
export async function readAldeemOperationalPage(href: string) {
  return actionResult(async () => {
    const route = aldeemOperationalRoute(z.string().max(2000).parse(href));
    if (!route) throw new Error('الصفحة غير متاحة');
    if (/^\/dashboard\/system\/employees(?:[/?]|$)/.test(route)) return readAldeemEmployeePage(route);
    const context = await getBrandFinanceContext(slug);
    if (context.cafe.slug !== slug) throw new Error('هذه المساحة متاحة لفريق حساب الديم');
    // An employee reads only the sections ticked for him; the owner and maintenance keep every section
    const owners = aldeemRouteSections(route);
    const settingsDomain = /^\/dashboard\/system\/settings(?:[/?]|$)/.test(route);
    if (context.cafe.role !== 'owner' && (owners ?? []).some(id => id.startsWith('config-'))) {
      if (!await aldeemSettingsAllowed(context.client, owners!, 'view')) throw new Error('هذا القسم غير مسموح لك');
    } else if (context.cafe.role !== 'owner' && settingsDomain && !owners) throw new Error('هذا القسم غير مسموح لك');
    else if (owners && context.cafe.role !== 'owner') {
      const self = await context.client.rpc('aldeem_employee_self');
      const actions = (self.data as { actions?: Record<string, string[]> | null } | null)?.actions;
      if (!self.error && actions && typeof actions === 'object' && !owners.some(id => (actions[id] ?? []).includes('view'))) throw new Error('هذا القسم غير مسموح لك');
    }
    const url = new URL(route, 'https://aldeem.invalid');
    const [domain, ...parts] = url.pathname.slice('/dashboard/system/'.length).split('/').filter(Boolean);
    if (parts.length > 3) throw new Error('مسار الصفحة غير صالح');
    const text = (key: string) => url.searchParams.get(key) || undefined;
    const offset = z.coerce.number().int().min(0).max(1000000).parse(text('offset') ?? 0);
    const initialQuery = (text('query') ?? '').trim().slice(0, 120);
    const today = day();
    const record = (value?: string) => value && value !== 'create' && value !== 'new' && value !== 'import' ? z.uuid().parse(value) : undefined;

    if (domain === 'overview') {
      const from = z.iso.date().parse(text('from') ?? day(-29));
      const to = z.iso.date().parse(text('to') ?? today);
      if (to < from) throw new Error('تاريخ البداية يجب أن يسبق تاريخ النهاية');
      const result = await context.client.rpc('erp_overview_read', { p_cafe: context.cafe.id, p_from: from, p_to: to });
      if (result.error || !result.data) throw new Error('تعذر تحميل النظرة العامة');
      return { kind: 'overview' as const, snapshot: { ...result.data, from, to, slug, brand: context.cafe.name } as OverviewSnapshot };
    }
    if (domain === 'inventory') {
      const section = parts[0] || 'items';
      if (!inventoryModules.some(([id]) => id === section)) throw new Error('قسم المخزون غير متاح');
      // Old menu/stock URLs both open the same retail inventory register.
      const id = record(parts[1]);
      const mode = parts[1] === 'new' ? 'new' : parts[1] === 'import' ? 'import' : parts[2] === 'edit' ? 'edit' : id ? 'detail' : 'list';
      if (section === 'items' && mode === 'detail' && id) return { kind: 'inventory-item-card' as const, itemId: id };
      const selectedKind = text('kind');
      const kind = selectedKind && Object.hasOwn(inventoryKinds, selectedKind) ? selectedKind as keyof typeof inventoryKinds : undefined;
      return { kind: 'inventory' as const, props: { initialQuery, snapshot: await readInventory({ id, prices: section === 'price-lists', catalog: section === 'items' }, slug), module: section as typeof inventoryModules[number][0], mode: mode as 'new' | 'import' | 'edit' | 'detail' | 'list', id, kind } };
    }
    if (domain === 'accounting') {
      const section = parts[0] || 'journals';
      if (!accountingSections.some(([id]) => id === section)) throw new Error('القسم المحاسبي غير متاح');
      const id = record(parts[1]);
      return { kind: 'accounting' as const, props: { initialQuery, initial: await readAccountingForContext(context, offset, id), section, recordId: parts[1], edit: parts[2] === 'edit', today, initialOffset: offset } };
    }
    if (domain === 'finance') {
      const section = parts[0] || 'expenses';
      if (!financeSections.some(([id]) => id === section)) throw new Error('القسم المالي غير متاح');
      const id = record(parts[1]);
      // The treasury reads its accounts on the server with the page instead of a second call from the screen
      // The treasury reads its accounts on the server alongside the page, in the unscoped context most readers have. The database
      // checks the expected branch scope and refuses a mismatch, so a branch-scoped reader is read again in its own scope
      const [initial, unscoped] = await Promise.all([
        readErpFinance({ offset, id, kind: section === 'expenses' ? 'expense' : section === 'receipts' ? 'receipt' : undefined }, slug),
        section === 'treasury' ? getFinanceTreasury(slug, null).catch(() => null) : Promise.resolve(null),
      ]);
      const treasuryData = section !== 'treasury' ? null : unscoped ?? await getFinanceTreasury(slug, branchScopeOf(initial)).catch(() => null);
      // The treasury lists its accounts from its own read: the page opens with a shell of the brand only and reads the full
      // finance snapshot (441 KB for Aldeem) once an account is opened (user's rule: load only what the page shows)
      const treasury: FinanceSnapshot | null = section === 'treasury' ? {
        light: true, cafe: { id: context.cafe.id, name: context.cafe.name, slug: context.cafe.slug }, userId: '', canManage: false, canAdminister: false, role: initial.role as FinanceSnapshot['role'],
        settings: { vat_rate: 0, tax_inclusive: true, currency: 'SAR', closed_through: null }, accounts: [], parties: [], products: [], items: [], warehouses: [], stock: [], documents: [], shifts: [],
        staff: [], journal: [], movements: [], summary: { sales: 0, purchases: 0, expenses: 0, profit: 0, receivables: 0, payables: 0, inventoryValue: 0 }, trialBalance: [], truncated: false,
      } : null;
      let bankDetail: BankStatementDetail | undefined;
      if (section === 'bank-statements' && id) {
        const result = await context.client.rpc('erp_finance_detail', { p_cafe_id: context.cafe.id, p_kind: 'bank', p_id: id });
        if (result.error) throw new Error('تعذر تحميل كشف البنك');
        bankDetail = result.data as BankStatementDetail;
      }
      return { kind: 'finance' as const, props: { initialQuery, initial, section, recordId: parts[1], edit: parts[2] === 'edit', today, initialOffset: offset, bankDetail }, treasury, treasuryData };
    }
    if (domain === 'roles') {
      if (parts[0] && parts[0] !== 'new') record(parts[0]);
      return { kind: 'roles' as const, props: { initialTab: z.enum(['roles', 'members', 'activity']).optional().parse(text('tab')), snapshot: await readErpRoles(slug), segments: parts, copyId: text('copy') } };
    }
    if (domain === 'payroll') {
      const section = parts[0] || 'contracts';
      if (!payrollSections.some(([id]) => id === section)) throw new Error('قسم الرواتب غير متاح');
      record(parts[1]);
      return { kind: 'payroll' as const, props: { initialQuery, initial: await readPayroll(slug), section, recordId: parts[1], edit: parts[2] === 'edit', today } };
    }
    if (domain === 'branches') {
      if (parts.length > 2 || (parts[1] && parts[1] !== 'edit') || (parts[0] && ['new', 'settings'].includes(parts[0]) && parts.length > 1)) throw new Error('مسار الفروع غير صالح');
      if (parts[0] && !['new', 'settings'].includes(parts[0])) z.uuid().parse(parts[0]);
      const initial = await readBranches(slug);
      if (parts[0] && !['new', 'settings'].includes(parts[0]) && !initial.branches.some(branch => branch.id === parts[0])) throw new Error('الفرع غير موجود');
      return { kind: 'branches' as const, props: { initial, path: parts } };
    }
    if (domain === 'organization') {
      const section = parts[0] || 'department';
      if (section !== 'chart') organizationKindSchema.parse(section);
      record(parts[1]);
      const data = await readOrganization(slug);
      return { kind: 'organization' as const, props: { initial: data.snapshot, slug, segments: parts.length ? parts : ['department'] } };
    }
    if (domain === 'attendance') {
      const section = z.enum(attendanceModules).parse(parts[0] || 'schedule');
      const mode = parts[1] === 'new' ? 'create' : parts[1] === 'calculate' ? 'calculate' : parts[1] === 'import' ? 'import' : parts[2] === 'edit' ? 'edit' : parts[1] ? 'detail' : section === 'settings' ? 'settings' : 'list';
      const id = ['detail', 'edit'].includes(mode) ? record(parts[1]) : undefined;
      const query = attendanceQuerySchema.parse({ id, employeeId: text('employeeId'), from: text('from'), to: text('to'), q: text('q'), status: text('status'), page: Number(text('page') ?? 1) });
      return { kind: 'attendance' as const, props: { snapshot: await readAttendance(section, query, slug), mode, query } };
    }
    if (domain === 'settings') {
      const section = parts[0] || 'general';
      if (!Object.hasOwn(systemSettingsSections, section)) throw new Error('الإعداد غير متاح');
      const [initial, finance, products] = await Promise.all([
        readSystemSettings(slug, owners?.length ? { pages: owners, action: 'view' } : undefined),
        ['payments', 'taxes', 'numbering', 'general'].includes(section) ? (async () => {
          const [state, snapshot] = await Promise.all([getFinanceInvoiceSettings(slug), ['payments', 'taxes'].includes(section) ? readBrandFinanceSnapshot(context, { signMenuImages: false }) : Promise.resolve(null)]);
          if (!state.ok) throw new Error(state.message);
          return { state: state.data, accounts: snapshot?.accounts ?? null, settings: snapshot?.settings ?? null };
        })() : Promise.resolve(null),
        section === 'taxes' ? (async () => { const r = await context.client.rpc('erp_system_product_configuration', { p_cafe: context.cafe.id }); if (r.error) throw new Error('تعذر تحميل ضرائب المنتجات'); return r.data; })() : Promise.resolve(defaultSystemProducts),
      ]);
      if (section === 'numbering') { const r = await context.client.rpc('erp_system_numbering', { p_cafe: context.cafe.id }); if (r.error) throw new Error('تعذر تحميل الترقيم'); initial.numbering = r.data; }
      return { kind: 'settings' as const, props: { initial, section: section as SystemSettingsSection, finance, products } };
    }
    if (domain === 'tasks') {
      // Task templates and types open from «قوالب مهام الموظفين», and an employee's onboarding or offboarding flow and its tasks from his file
      const [section, id, mode] = parts;
      const known = !!id && z.uuid().safeParse(id).success;
      if (!(['templates', 'types'].includes(section) && (!id || id === 'create' || known) || ['flows', 'task'].includes(section) && known) || (mode && (mode !== 'edit' || !known))) throw new Error('الصفحة غير متاحة');
      const query = taskQuerySchema.parse({ page: 1, ...(section === 'task' ? { id } : {}), ...(section === 'flows' ? { flowId: id } : {}) });
      const initial = await readTasks(query, slug);
      if (known && !(section === 'task' ? initial.tasks : section === 'flows' ? initial.flows : section === 'templates' ? initial.templates : initial.types).some(row => row.id === id)) throw new Error('السجل غير متاح');
      return { kind: 'tasks' as const, props: { initial, slug, segments: parts, query } };
    }
    if (domain === 'commissions') {
      // Commission rules, periods and their approval, and the seller each sale counts for
      const [section = 'rules', id, mode] = parts;
      if (!['rules', 'periods', 'commissions', 'sales'].includes(section) || (id && id !== 'create' && !z.uuid().safeParse(id).success) || (mode && !(section === 'rules' && mode === 'edit' && id !== 'create')) || (['sales', 'commissions'].includes(section) && parts.length > 1)) throw new Error('الصفحة غير متاحة');
      const listQuery = commissionListQuerySchema.parse(Object.fromEntries(url.searchParams));
      const data = await readCommissions(section === 'periods' && id && id !== 'create' ? id : null, slug, listQuery);
      if (id && id !== 'create' && !(section === 'rules' ? data.snapshot.rules : data.snapshot.periods).some(row => row.id === id)) throw new Error('السجل غير متاح');
      const [year, month] = today.split('-').map(Number);
      return { kind: 'commissions' as const, props: { initial: data.snapshot, listQuery, slug, segments: parts, monthFrom: `${today.slice(0, 8)}01`, monthTo: `${today.slice(0, 8)}${String(new Date(year, month, 0).getDate()).padStart(2, '0')}` } };
    }
    if (domain === 'templates') {
      // «قوالب الرواتب»: print templates of payslips, contracts and advances, their email templates, and the payroll sending
      // rules (contract notices), by email only
      // «قوالب الطباعة» (scope=print): the print templates of the documents and product labels, print section only
      const printScope = text('scope') === 'print';
      const kinds: string[] = printScope ? [...ALDEEM_PRINT_TEMPLATE_KINDS] : ['payroll', 'payroll_contract', 'payroll_loan'];
      const [section = 'print', id] = parts;
      const kind = text('kind');
      if (printScope && section !== 'print') throw new Error('الصفحة غير متاحة');
      if (parts.length > 2 || !['print', 'email', 'rules'].includes(section) || (section === 'rules' && id) || (id && id !== 'new' && !z.uuid().safeParse(id).success) || (kind && !kinds.includes(kind))) throw new Error('الصفحة غير متاحة');
      const snapshot = await readTemplatesSnapshot(slug);
      if (id && id !== 'new' && !snapshot.templates.some(row => row.id === id && kinds.includes(row.kind))) throw new Error('القالب غير متاح');
      return { kind: 'templates' as const, props: { snapshot: printScope ? { ...snapshot, templates: snapshot.templates.filter(row => row.channel === 'print' && kinds.includes(row.kind)), rules: [], deliveries: [] } : snapshot, segments: parts, kind, customers: [], sections: printScope ? ['print'] : ['print', 'email', 'rules'], kinds, ruleChannels: ['email'] } };
    }
    throw new Error('الصفحة غير متاحة');
  }, 'تعذر تحميل بيانات القسم حاول مجددًا');
}

export type AldeemOperationalPage = Extract<Awaited<ReturnType<typeof readAldeemOperationalPage>>, { ok: true }>['data'];
