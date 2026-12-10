'use client';

import dynamic from 'next/dynamic';
import { useEffect, useMemo, useRef, useState, type FormEvent, type MouseEvent } from 'react';
import { RefreshCw, ArrowRight } from 'lucide-react';
import { readAldeemOperationalPage, type AldeemOperationalPage } from '@/app/actions/aldeem-operations';
import { ALDEEM_OPERATIONAL_SECTIONS, aldeemOperationalRoute, aldeemRouteSections, chartRoute } from '@/lib/aldeem/operational-sections';
import { ErpEmbeddedNavigationProvider, ErpNavigationProvider } from '@/components/erp/navigation';
import { branchScopeOf } from '@/lib/erp/branches';
import type { OverviewSnapshot } from '@/lib/erp/overview';
import { withMaintenance } from '@/lib/platform/maintenance-workspace';
import s from './operational-workspace.module.css';
import { OperationalEntryControls } from './operational-entry-controls';
import { AldeemTaxSettingsCard } from './tax-settings-card';
import { useCapability, usePageCan } from './people/page-capability';
import { ALDEEM_PAGE_PERMISSIONS, capPageFlags, pageCan, settingsPageFlags, type PageAction } from '@/lib/aldeem/page-permissions';
import { ALDEEM_SETTINGS_PAGE_IDS } from '@/lib/aldeem/sidebar-catalog';
import { CostCenterDirectory } from './cost-center-directory';
import { AldeemAccountTree } from './account-tree';
import { readAldeemLocation, writeAldeemLocation } from '@/lib/aldeem/location';
import { invalidateAldeem, peekAldeem, rememberAldeem } from '@/lib/aldeem/client-cache';
import { EmployeeDetails, EmployeeIdentity } from '@/components/erp/hr/employee-details';
import profileStyles from '@/components/erp/hr/employee-profile.module.css';
import { AldeemSkeleton } from '@/components/aldeem/skeleton';

export { ALDEEM_OPERATIONAL_SECTIONS } from '@/lib/aldeem/operational-sections';
const Inventory = dynamic(() => import('@/components/erp/inventory/workspace').then(m => m.InventoryWorkspace));
const AldeemItemCardWorkspace = dynamic(() => import('@/components/aldeem/item-card-workspace').then(m => m.AldeemItemCardWorkspace));
const Accounting = dynamic(() => import('@/components/erp/accounting/workspace').then(m => m.AccountingWorkspace));
const Finance = dynamic(() => import('@/components/erp/finance/workspace').then(m => m.FinanceWorkspace));
const Treasury = dynamic(() => import('@/components/erp/finance/treasury').then(m => m.ErpTreasury));
const loadEmployees = () => import('@/components/erp/hr/hr-workspace').then(m => m.HrWorkspace);
const Employees = dynamic(loadEmployees);
const Payroll = dynamic(() => import('@/components/erp/payroll/payroll-workspace').then(m => m.PayrollWorkspace));
const Organization = dynamic(() => import('@/components/erp/organization/organization-workspace').then(m => m.OrganizationWorkspace));
const Roles = dynamic(() => import('@/components/erp/roles/workspace').then(m => m.RolesWorkspace));
const Attendance = dynamic(() => import('@/components/erp/attendance/workspace').then(m => m.AttendanceWorkspace));
const Settings = dynamic(() => import('@/components/erp/settings/workspace').then(m => m.SystemSettingsWorkspace));
const Branches = dynamic(() => import('@/components/erp/branches/workspace').then(m => m.BranchWorkspace));
const Tasks = dynamic(() => import('@/components/erp/tasks/tasks-workspace').then(m => m.TasksWorkspace));
const Commissions = dynamic(() => import('@/components/erp/commissions/commissions-workspace').then(m => m.CommissionsWorkspace));
const Templates = dynamic(() => import('@/components/erp/templates/templates-workspace').then(m => m.TemplatesWorkspace));
const JournalPreview = dynamic(() => import('@/components/finance/finance-journal-detail').then(m => m.FinanceJournalPreview));

const employeesRoute = '/dashboard/system/employees';
function readOperationalPage(route: string): ReturnType<typeof readAldeemOperationalPage> {
  if (!/^\/dashboard\/system\/employees(?:[/?]|$)/.test(route)) return readAldeemOperationalPage(route);
  return fetch(withMaintenance('/api/finance/khayal-aldeem/employees'), {
    method: 'POST', cache: 'no-store', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(route),
  }).then(response => {
    if (!response.ok) throw new Error('تعذر الاتصال بسجل الموظفين');
    return response.json();
  });
}

/** A journal entry link of the ERP screens (payroll accrual and payment, loan entry, customer statements): the entry it opens */
function journalEntry(href: string) {
  if (href.length > 2000 || !href.startsWith('/dashboard/finance?')) return null;
  const search = new URL(href, 'https://aldeem.invalid').searchParams;
  const entry = search.get('entry') ?? '';
  return search.get('view') === 'journal' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(entry) ? entry : null;
}

/** The button an ERP route stands for, so a limited viewer cannot open a form they were not given */
function routeAction(href: string): PageAction | null {
  const path = href.split('?')[0];
  if (path.endsWith('/import')) return 'import';
  if (path.endsWith('/new') || path.endsWith('/create')) return 'create';
  if (path.endsWith('/edit')) return 'update';
  return null;
}

export function AldeemOperationalWorkspace({ section, recordsRequested = false, costCenters = {}, onRegister }: { section: string; costCenters?: Readonly<Record<string, string | null>>; recordsRequested?: boolean; onRegister?: () => void }) {
  const isChart = section === 'finance-chart-of-accounts';
  const isCenters = section === 'finance-cost-centers';
  const directory = isCenters || isChart;
  const config = ALDEEM_OPERATIONAL_SECTIONS[section];
  const { can, limited } = usePageCan(section);
  const { actions } = useCapability();
  const [page, setPage] = useState<AldeemOperationalPage | null>(null);
  const [route, setRoute] = useState(config?.route ?? '');
  // The page read carries the viewer's database rights; an employee's ticks narrow them further, never widen them.
  // A settings page follows the employee's ticks on it, which the database checks on every save there, whichever section
  // the link that opened it came from, and a page a settings page links to follows that page's own ticks
  const routeOwner = aldeemRouteSections(route)?.[0];
  const flagSection = routeOwner && (ALDEEM_SETTINGS_PAGE_IDS.includes(routeOwner) || ALDEEM_SETTINGS_PAGE_IDS.includes(section)) ? routeOwner : section;
  const settingsPage = ALDEEM_SETTINGS_PAGE_IDS.includes(flagSection);
  const flagCan = useMemo(() => flagSection === section ? can : (action: PageAction) => pageCan(actions, flagSection, action), [flagSection, section, can, actions]);
  const shownPage = useMemo(() => page && limited && 'props' in page ? { ...page, props: settingsPage ? settingsPageFlags(page.props, flagSection, flagCan) : capPageFlags(page.props, flagCan) } as AldeemOperationalPage : page, [page, limited, flagCan, settingsPage, flagSection]);
  // A settings form without records saves through one button: without the update tick (or the approve tick a page may
  // offer for its own controls) it opens read only
  const readOnly = limited && settingsPage && !ALDEEM_PAGE_PERMISSIONS[flagSection]?.create && !flagCan('update') && !flagCan('approve');
  const [revision, setRevision] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [journal, setJournal] = useState<string | null>(null);
  const pendingRoute = useRef('');
  const routeRef = useRef(route);
  const serial = useRef(0);
  // A screen opened from the cache keeps a dialog or a field the person is working in: the fresh copy is remembered for the next open instead of remounting under them
  const surfaceRef = useRef<HTMLDivElement>(null);
  const engaged = () => { const root = surfaceRef.current; if (!root) return false; const active = document.activeElement; return !!root.querySelector('[role=dialog]') || (!!active && root.contains(active) && /^(INPUT|TEXTAREA|SELECT)$/.test(active.tagName)); };
  const initialRequest = useRef<{ route: string; promise: ReturnType<typeof readAldeemOperationalPage> } | null>(null);
  useEffect(() => () => { serial.current++; }, []);
  useEffect(() => {
    if (!config?.route) return;
    if (section === 'employee-management') void loadEmployees().catch(() => {});
    const savedRoute = readAldeemLocation('route');
    const initialRoute = savedRoute && aldeemOperationalRoute(savedRoute) || (recordsRequested || !directory ? config.route : null);
    if (!initialRoute) return;
    if (initialRoute === chartRoute) void import('@/components/erp/accounting/workspace').catch(() => {});
    let active = true;
    const request = ++serial.current;
    // Reuse the initial request when development Strict Mode replays effects.
    if (initialRequest.current?.route !== initialRoute) initialRequest.current = { route: initialRoute, promise: readOperationalPage(initialRoute) };
    pendingRoute.current = initialRoute;
    // A page read before opens at once from the session cache and refreshes in the background without a loading state
    const cached = peekAldeem<AldeemOperationalPage>(`ops:${initialRoute}`);
    if (cached) Promise.resolve().then(() => { if (active && request === serial.current) { setPage(cached); setRoute(initialRoute); routeRef.current = initialRoute; setRevision(value => value + 1); } });
    else setBusy(true);
    setError('');
    void initialRequest.current.promise.then(result => {
      if (!active || request !== serial.current) return;
      if (result.ok) {
        rememberAldeem(`ops:${initialRoute}`, result.data);
        if (!cached || (JSON.stringify(cached) !== JSON.stringify(result.data) && !engaged())) { setPage(result.data); setRoute(initialRoute); routeRef.current = initialRoute; setRevision(value => value + 1); }
      }
      else setError(result.message);
    }).catch(() => {
      if (active && request === serial.current) setError('تعذر تحميل البيانات حاول مجددًا');
    }).finally(() => {
      if (active && request === serial.current) { pendingRoute.current = ''; setBusy(false); }
    });
    return () => { active = false; };
  }, [section, config?.route, recordsRequested, directory]);

  // A journal entry opens over the page inside the Aldeem dashboard, for whoever holds the view of «القيود اليومية»
  function openJournal(entry: string) {
    if (limited && !pageCan(actions, 'finance-journal', 'view')) { setError('عرض القيود اليومية غير مسموح لك'); return; }
    setError(''); setJournal(entry);
  }
  async function load(href: string) {
    const entry = journalEntry(href);
    if (entry) { openJournal(entry); return; }
    const opened = aldeemOperationalRoute(href);
    if (!opened) { setError('هذا الإجراء يتطلب فتح القسم المختص من القائمة الجانبية'); return; }
    // «قوالب الطباعة» keeps every template link inside its own section and kinds
    const next = section === 'design-print-templates' && /^\/dashboard\/system\/templates(?:[/?]|$)/.test(opened) && !/[?&]scope=print(?:&|$)/.test(opened) ? `${opened}${opened.includes('?') ? '&' : '?'}scope=print` : opened;
    // The lean register lives outside this workspace: going back to it hands over instead of reading the full list
    if (onRegister && next.split('?')[0] === employeesRoute) { serial.current++; onRegister(); return; }
    // An employee opens only the screens of the buttons ticked for them; the database refuses the rest anyway
    const needed = routeAction(next);
    if (limited && needed && !can(needed)) { setError('هذا الإجراء غير مسموح لك في هذه الصفحة'); return; }
    // A tab or link into another section opens only when that section is ticked for the employee
    const owners = aldeemRouteSections(next);
    if (limited && owners && !owners.includes(section) && !owners.some(id => pageCan(actions, id, 'view'))) { setError('هذا القسم غير مسموح لك'); return; }
    if (pendingRoute.current === next) return;
    const request = ++serial.current;
    routeRef.current = next;
    pendingRoute.current = next;
    // Record lists and record pages open from the cache at once; forms always read fresh
    const cacheable = !needed;
    const cached = cacheable ? peekAldeem<AldeemOperationalPage>(`ops:${next}`) : null;
    if (cached) { setPage(cached); setRoute(next); setRevision(value => value + 1); } else setBusy(true);
    setError('');
    try {
      // The authorized list already carries the branch, manager and staff choices for a new employee.
      const result = next === employeesRoute + '/create' && page?.kind === 'employees' && !page.props.parts.length && page.props.initial.canWrite
        ? {ok:true as const, data:{...page,props:{...page.props,parts:['create']}}}
        : await readOperationalPage(next);
      if (request !== serial.current) return;
      if (!result.ok) { setError(result.message); routeRef.current = route; return; }
      if (cacheable) rememberAldeem(`ops:${next}`, result.data);
      if (!cached || (JSON.stringify(cached) !== JSON.stringify(result.data) && !engaged())) { setPage(result.data); setRoute(next); setRevision(value => value + 1); }
      const bookmark = new URL(next, window.location.origin);
      bookmark.searchParams.delete('query');
      writeAldeemLocation('route', bookmark.pathname + bookmark.search);
    } catch { if (request === serial.current) setError('تعذر الاتصال حاول مجددًا'); }
    finally { if (request === serial.current) { setBusy(false); pendingRoute.current = ''; } }
  }
  function submit(event: FormEvent<HTMLDivElement>) {
    const form = event.target;
    if (!(form instanceof HTMLFormElement) || !form.hasAttribute('action') || form.method.toLowerCase() === 'post') return;
    const action = form.getAttribute('action');
    if (!action || !aldeemOperationalRoute(action)) return;
    event.preventDefault();
    const url = new URL(action, window.location.origin);
    new FormData(form).forEach((value, key) => { if (typeof value === 'string') url.searchParams.set(key, value); });
    void load(`${url.pathname}${url.search}`);
  }
  function click(event: MouseEvent<HTMLDivElement>) {
    const target = event.target instanceof Element ? event.target.closest('a') : null;
    if (!target || event.button !== 0 || event.defaultPrevented || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || target.target === '_blank' || target.hasAttribute('download')) return;
    const href = target.getAttribute('href');
    if (href && (aldeemOperationalRoute(href) || journalEntry(href))) { event.preventDefault(); void load(href); }
  }
  if (!config) return null;
  const entry = config.entryAction;
  const editingEmployee = page?.kind === 'employees' && (page.props.parts[0] === 'create' || page.props.parts[1] === 'edit');
  const register = page?.kind === 'employees' && !page.props.parts.length ? page.props.initial : null;
  const employeeRegister = section === 'employee-management' && (!page || !!register);
  const employeeProfile = page?.kind === 'employees' && page.props.parts.length === 1 && page.props.parts[0] === page.props.initial.employees[0]?.id;
  const openingEmployee = busy && register
    ? register.employees.find(employee => pendingRoute.current === employeesRoute + '/' + employee.id)
    : undefined;
  return <section className={s.workspace} dir="rtl" data-employee-register={employeeRegister || employeeProfile ? '' : undefined}>
    {employeeRegister && !page && <div className={s.registerLoading}>
      <h1>إدارة الموظفين</h1>
      {error ? <button type="button" onClick={() => void load(aldeemOperationalRoute(readAldeemLocation('route') ?? '') || employeesRoute)}>إعادة المحاولة</button>
        : <AldeemSkeleton label="جار تحميل سجل الموظفين" rows={6} />}
    </div>}
    {!editingEmployee && !employeeRegister && !employeeProfile && <header className={s.toolbar}><div><p>{config.description}</p></div><div className={s.actions}>
      {!page && entry && can('create') && <button type="button" disabled={busy} onClick={() => void load(entry.route)}>{entry.title}</button>}
      {page && route !== config.route && <button type="button" disabled={busy} onClick={() => void load(config.route)}><ArrowRight size={16} />العودة للسجل</button>}
      {directory && page && <button type="button" disabled={busy} onClick={() => {
        setPage(null); setError('');
        setRoute(config.route); routeRef.current = config.route; writeAldeemLocation('route', null);
      }}><ArrowRight size={16} />{isChart ? 'العودة إلى الشجرة' : 'العودة إلى دليل المراكز'}</button>}
      <button type="button" className={s.primary} disabled={busy} onClick={() => void load(page ? route : aldeemOperationalRoute(readAldeemLocation('route') ?? '') || config.route)}><RefreshCw size={16} />{busy ? 'جار تحميل السجل' : error ? 'إعادة المحاولة' : page ? 'تحديث' : isChart ? 'إدارة الحسابات المسجلة' : isCenters ? 'إدارة المراكز المسجلة' : 'عرض ' + config.title}</button>
    </div></header>}
    {section === 'account-settings' && <AldeemTaxSettingsCard />}
    {config.tabs && <nav className={s.sectionTabs} aria-label={config.title}>{config.tabs.map(tab => {
      const current = (page ? route : config.route).split('?')[0];
      const selected = current === tab.route || current.startsWith(tab.route + '/');
      return <button key={tab.route} type="button" aria-current={selected ? 'page' : undefined} disabled={busy} onClick={() => void load(tab.route)}>{tab.title}</button>;
    })}</nav>}
    {directory && !page && (isChart ? <AldeemAccountTree /> : <CostCenterDirectory centers={costCenters} />)}
    {!directory && !page && !employeeRegister && (busy ? <div className={s.loadingRecords} role="status" aria-label={'جار تجهيز ' + config.title}><span /><span /><span /></div> : <OperationalEntryControls section={section} route={config.route} title={config.title} busy={busy} load={load} can={can} limited={limited} />)}
    {error && <p role="alert" className={s.error}>{error}</p>}
    
    {page && <ErpNavigationProvider slug="khayal-aldeem"><ErpEmbeddedNavigationProvider navigation={{ navigate: href => { void load(href); }, refresh: () => { invalidateAldeem(`ops:${routeRef.current.split('?')[0].split('/').slice(0, 4).join('/')}`); void load(routeRef.current); } }}>
      {openingEmployee && register && <div className={profileStyles.profile}>
        <EmployeeIdentity employee={openingEmployee} onBack={()=>{
          serial.current++; pendingRoute.current=''; routeRef.current=route; setBusy(false);
        }}/>
        <EmployeeDetails employee={openingEmployee} data={register} slug="khayal-aldeem"/>
        <AldeemSkeleton label="جار تحميل بقية الملف" height={120} />
      </div>}
      <div ref={surfaceRef} className={s.surface} hidden={!!openingEmployee} onClickCapture={click} onSubmitCapture={submit} aria-busy={busy} inert={busy || undefined} key={revision}>
        {readOnly ? <fieldset disabled style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}><OperationalPage page={shownPage ?? page} load={load} disposal={false} canUpdate={false}/></fieldset>
          : <OperationalPage page={shownPage ?? page} load={load} disposal={section === 'inventory-disposal-orders'} canUpdate={!limited || can('update')}/>}
      </div>
    </ErpEmbeddedNavigationProvider></ErpNavigationProvider>}
    {journal && <JournalPreview id={journal} slug="khayal-aldeem" onClose={() => setJournal(null)} />}
  </section>;
}

function OperationalPage({ page, load, disposal, canUpdate }: { page: AldeemOperationalPage; load: (href: string) => Promise<void>; disposal: boolean; canUpdate: boolean }) {
  switch (page.kind) {
    case 'inventory-item-card': return <AldeemItemCardWorkspace itemId={page.itemId} canUpdate={canUpdate} canFiles={canUpdate}/>;
    case 'inventory': return <Inventory {...page.props} disposal={disposal && page.props.module === 'requisitions'} kind={disposal && page.props.module === 'requisitions' ? 'issue' : page.props.kind} snapshot={disposal && page.props.module === 'requisitions' && page.props.mode === 'list' ? { ...page.props.snapshot, documents: page.props.snapshot.documents.filter(row => row.payload.purpose === 'disposal') } : page.props.snapshot}/>;
    case 'accounting': return <Accounting {...page.props}/>;
    case 'finance': return <Finance {...page.props}>{page.treasury && <Treasury snapshot={page.treasury} initialData={page.treasuryData ?? null} canApprove={page.props.initial.canApprove} scope={branchScopeOf(page.props.initial)}/>}</Finance>;
    case 'employees': return <Employees {...page.props}/>;
    case 'payroll': return <Payroll {...page.props}/>;
    case 'organization': return <Organization {...page.props}/>;
    case 'roles': return <Roles {...page.props}/>;
    case 'attendance': return <Attendance {...page.props}/>;
    case 'settings': return <Settings {...page.props}/>;
    case 'branches': return <Branches {...page.props}/>;
    case 'tasks': return <Tasks {...page.props}/>;
    case 'commissions': return <Commissions {...page.props}/>;
    case 'templates': return <Templates {...page.props}/>;
    case 'overview': return <Overview snapshot={page.snapshot} load={load}/>;
  }
}

const amount = (value: number) => new Intl.NumberFormat('ar-SA', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value);
function Overview({ snapshot: data, load }: { snapshot: OverviewSnapshot; load: (href: string) => Promise<void> }) {
  const [from, setFrom] = useState(data.from), [to, setTo] = useState(data.to);
  const sales = data.salesByDay.reduce((sum, row) => sum + row.total - row.refunds, 0);
  const payments = data.paymentsByDay.reduce((sum, row) => sum + row.cash + row.bank + row.pos, 0);
  return <div className={s.overview}>
    <div className={s.stats}>{[['مبيعات اليوم', `${amount(data.today.sales)} ر س`], ['فواتير اليوم', data.today.invoices], ['الورديات المفتوحة', data.today.openShifts], ['طلبات المعمل قيد العمل', data.today.labPending]].map(([label, value]) => <article key={label}><span>{label}</span><strong>{value}</strong></article>)}</div>
    <form className={s.range} onSubmit={event => { event.preventDefault(); void load(`/dashboard/system/overview?from=${from}&to=${to}`); }}><label>من تاريخ<input type="date" required value={from} max={to} onChange={event => setFrom(event.target.value)}/></label><label>إلى تاريخ<input type="date" required value={to} min={from} onChange={event => setTo(event.target.value)}/></label><button className={s.primary}>عرض الفترة</button></form>
    <div className={s.stats}><article><span>صافي مبيعات الفترة</span><strong>{amount(sales)} ر س</strong></article><article><span>التحصيل في الفترة</span><strong>{amount(payments)} ر س</strong></article>{data.showMoney && <article><span>مجمل الربح في الفترة</span><strong>{amount(data.salesByDay.reduce((sum, row) => sum + (row.profit ?? 0), 0))} ر س</strong></article>}</div>
    <section className={s.panel}><h3>أحدث الفواتير</h3><div className={s.table} role="region" tabIndex={0} aria-label="جدول السجلات"><table><thead><tr><th>الفاتورة</th><th>العميل</th><th>التاريخ</th><th>الإجمالي</th><th>المتبقي</th></tr></thead><tbody>{data.latestInvoices.map(row => <tr key={row.id}><td>#{row.number}</td><td>{row.customer}</td><td>{new Intl.DateTimeFormat('ar-SA', { dateStyle: 'short', timeZone: 'Asia/Riyadh', calendar: 'gregory' }).format(new Date(row.createdAt))}</td><td>{amount(row.total)}</td><td>{amount(row.outstanding)}</td></tr>)}</tbody></table>{!data.latestInvoices.length && <p>لا توجد فواتير في الفترة</p>}</div></section>
    <section className={s.panel}><h3>الأصناف تحت الحد الأدنى</h3><div className={s.table} role="region" tabIndex={0} aria-label="جدول السجلات"><table><thead><tr><th>الصنف</th><th>الكود</th><th>الرصيد</th><th>الحد الأدنى</th></tr></thead><tbody>{data.lowStock.map(row => <tr key={row.id}><td>{row.name}</td><td>{row.code}</td><td>{row.quantity} {row.unit}</td><td>{row.minQuantity}</td></tr>)}</tbody></table>{!data.lowStock.length && <p>لا توجد أصناف تحت الحد الأدنى</p>}</div></section>
  </div>;
}
