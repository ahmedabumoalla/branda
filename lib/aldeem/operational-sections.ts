export type AldeemSectionTab = { title: string; route: string };
export const ALDEEM_OPERATIONAL_SECTIONS: Record<string, { title: string; route: string; description: string; entryAction?: { title: string; route: string }; tabs?: AldeemSectionTab[] }> = {
  overview: { title: 'نظرة عامة', route: '/dashboard/system/overview', description: 'المبيعات والتحصيل والمخزون من سجلات الحساب' },
  'inventory-products': { entryAction: { title: 'إضافة منتج', route: '/dashboard/system/inventory/items/new' }, title: 'المنتجات', route: '/dashboard/system/inventory/items', description: 'منتجات الحلويات وأسعارها وباركودها ووحداتها وأرصدتها في الفروع والمستودعات' },
  'inventory-warehouses': { title: 'المستودعات', route: '/dashboard/system/inventory/warehouses', description: 'المستودعات والأرصدة والمستندات المخزنية' },
  'inventory-disposal-orders': { entryAction: { title: 'إضافة أمر إتلاف', route: '/dashboard/system/inventory/requisitions/new?kind=issue' }, title: 'أوامر الإتلاف', route: '/dashboard/system/inventory/requisitions?kind=issue', description: 'سجّل الإتلاف بإذن صرف مخزني مع السبب والكميات والتشغيلة ثم راجع المستند قبل ترحيله' },
  'finance-treasuries': { title: 'الخزائن والحسابات البنكية', route: '/dashboard/system/finance/treasury', description: 'الأرصدة والحركات والتحويلات والمطابقة البنكية' },
  'finance-journal': { entryAction: { title: 'إضافة قيد', route: '/dashboard/system/accounting/journals/create' }, title: 'القيود اليومية', route: '/dashboard/system/accounting/journals', description: 'إنشاء القيود ومراجعتها واعتمادها وترحيلها' },
  'finance-reports': { title: 'التقارير المالية', route: '/dashboard/system/accounting/reports', description: 'الأستاذ العام وميزان المراجعة حسب الفترة والحساب' },
  'finance-disbursements': { entryAction: { title: 'إضافة مصروف', route: '/dashboard/system/finance/expenses/create' }, title: 'سندات الصرف', route: '/dashboard/system/finance/expenses', description: 'المصروفات والسندات واعتماد الصرف' },
  'finance-receipts': { entryAction: { title: 'إضافة سند قبض', route: '/dashboard/system/finance/receipts/create' }, title: 'سندات القبض', route: '/dashboard/system/finance/receipts', description: 'التحصيل والسندات وربط الحسابات المالية' },
  'finance-chart-of-accounts': { title: 'شجرة الحسابات', route: '/dashboard/system/accounting/accounts', description: 'الحسابات الرئيسية والفرعية والتصنيف المحاسبي' },
  'finance-cost-centers': { title: 'مراكز التكلفة', route: '/dashboard/system/accounting/cost-centers', description: 'إنشاء مراكز التكلفة وربطها بالقيود' },
  'employee-management': { entryAction: { title: 'إضافة موظف', route: '/dashboard/system/employees/create' }, title: 'إدارة الموظفين', route: '/dashboard/system/employees', description: 'ملفات الموظفين والمستندات والارتباط بالفروع' },
  'employee-departments': { entryAction: { title: 'إضافة قسم', route: '/dashboard/system/organization/department/create' }, title: 'الأقسام الوظيفية', route: '/dashboard/system/organization/department', description: 'أقسام المنشأة ومديروها، وتظهر في ملف كل موظف' },
  'employee-designations': { entryAction: { title: 'إضافة مسمى وظيفي', route: '/dashboard/system/organization/designation/create' }, title: 'التسلسل الوظيفي', route: '/dashboard/system/organization/designation', description: 'المسميات الوظيفية وارتباط كل مسمى بقسمه' },
  'employee-types': { entryAction: { title: 'إضافة نوع وظيفة', route: '/dashboard/system/organization/type/create' }, title: 'أنواع الوظائف', route: '/dashboard/system/organization/type', description: 'دوام كامل وجزئي وتعاقد وغيرها' },
  'employee-roles': { entryAction: { title: 'دور جديد', route: '/dashboard/system/roles/new' }, title: 'الأدوار والصلاحيات', route: '/dashboard/system/roles', description: 'صلاحيات الحسابات وتعيين الأدوار والمستويات الوظيفية' },
  'employee-schedules': { title: 'مواعيد العمل', route: '/dashboard/system/attendance/schedule', description: 'جدول الورديات والتعيينات والحضور والإجازات' },
  'employee-payroll': { entryAction: { title: 'إضافة عقد', route: '/dashboard/system/payroll/contracts/create' }, title: 'الرواتب', route: '/dashboard/system/payroll/contracts', description: 'العقود ومسيرات الرواتب والقسائم والسلف' },
  'employee-organization': { title: 'الهيكل التنظيمي', route: '/dashboard/system/organization/chart', description: 'الأقسام والمسميات والمديرون والارتباط الإداري' },
  'branch-management': { entryAction: { title: 'إضافة فرع', route: '/dashboard/system/branches/new' }, title: 'إدارة الفروع', route: '/dashboard/system/branches', description: 'فروع المنشأة وعناوينها ومن يعمل فيها' },
  'account-settings': { title: 'إعدادات الحساب', route: '/dashboard/system/settings/general', description: 'إعدادات الحساب والضريبة والترقيم والهوية' },
  'account-information': { title: 'معلومات الحساب', route: '/dashboard/system/settings/account', description: 'بيانات المنشأة واستخدام الحساب' },
  // Settings of every system section, opened from «إدارة أقسام النظام» (user's word of 2026-12-05: no section without its settings)
  'config-price-lists': { title: 'قوائم الأسعار', route: '/dashboard/system/inventory/price-lists', description: 'قوائم أسعار البيع وربطها بالعملاء والفواتير' },
  'config-inventory': { title: 'إعدادات المخزون والمنتجات', route: '/dashboard/system/inventory/settings', description: 'تتبع الأصناف بالمسلسل والدفعات والصلاحية والمخزون السالب والحقول الإضافية' },
  'config-barcodes': { title: 'إعدادات الباركود', route: '/dashboard/system/inventory/barcodes', description: 'نوع الباركود والباركود المضمن للوزن والسعر' },
  'config-units': { title: 'قوالب الوحدات', route: '/dashboard/system/inventory/units', description: 'وحدات البيع والشراء وتحويلها إلى الوحدة الأساسية' },
  'config-categories': { title: 'التصنيفات', route: '/dashboard/system/inventory/categories', description: 'تصنيفات المنتجات' },
  'config-brands': { title: 'الماركات', route: '/dashboard/system/inventory/brands', description: 'ماركات المنتجات' },
  'config-employee-warehouses': { title: 'المستودعات الافتراضية للموظفين', route: '/dashboard/system/inventory/employee-warehouses', description: 'المستودع الذي تبدأ منه حركات كل موظف' },
  'config-accounting': { title: 'إعدادات المحاسبة', route: '/dashboard/system/accounting/settings', description: 'بداية السنة المالية وحقول القيود وسياسة الاعتماد والفترات المقفلة' },
  'config-finance': { title: 'إعدادات المالية', route: '/dashboard/system/finance/settings', description: 'الحسابات الافتراضية وحقول السندات والعهد وتصنيفاتها' },
  'config-payments': { title: 'طرق الدفع', route: '/dashboard/system/settings/payments', description: 'طرق الدفع وحساباتها' },
  'config-taxes': { title: 'الضرائب', route: '/dashboard/system/settings/taxes', description: 'الضريبة ونسبتها والرقم الضريبي' },
  'config-numbering': { title: 'الترقيم المتسلسل', route: '/dashboard/system/settings/numbering', description: 'ترقيم الفواتير والسندات والمستندات' },
  'config-employees': { title: 'إعدادات الموظفين', route: '/dashboard/system/employees/settings', description: 'مسار التهيئة والمغادرة وأنواع المستندات المطلوبة', tabs: [{ title: 'الإعدادات', route: '/dashboard/system/employees/settings' }, { title: 'أنواع المستندات', route: '/dashboard/system/employees/documents' }] },
  'config-attendance': { title: 'إعدادات الحضور', route: '/dashboard/system/attendance/settings', description: 'قواعد الحضور والانصراف والتأخير' },
  'config-payroll': { title: 'إعدادات الرواتب', route: '/dashboard/system/payroll/settings', description: 'إعدادات مسيرات الرواتب وحساباتها' },
  'config-branches': { title: 'إعدادات الفروع', route: '/dashboard/system/branches/settings', description: 'إعدادات الفروع العامة' },
  // Task templates of onboarding and offboarding, commissions fed by the counter sellers' sales, and payslip print and email templates (2026-12-09)
  'config-employee-tasks': { title: 'قوالب مهام الموظفين', route: '/dashboard/system/tasks/templates', description: 'قوالب مهام التهيئة والمغادرة وأنواع المهام', tabs: [{ title: 'قوالب المهام', route: '/dashboard/system/tasks/templates' }, { title: 'أنواع المهام', route: '/dashboard/system/tasks/types' }] },
  'config-commissions': { title: 'العمولات', route: '/dashboard/system/commissions', description: 'قواعد عمولات البائعين وفتراتها واعتمادها قبل إدراجها في الرواتب' },
  'config-payroll-templates': { title: 'قوالب الرواتب', route: '/dashboard/system/templates', description: 'قوالب طباعة القسائم والعقود والسلف وقوالب بريدها وإشعارات العقود بالبريد' },
  // «قوالب الطباعة» of «التصميم والطباعة»: the print templates of the documents and the product labels, every link carrying scope=print
  'design-print-templates': { title: 'قوالب الطباعة', route: '/dashboard/system/templates?scope=print', description: 'قوالب طباعة الفواتير والسندات والأذون المخزنية ومستندات المصنع وملصقات المنتجات' },
};

export const chartSection = 'finance-chart-of-accounts';
export const chartRoute = ALDEEM_OPERATIONAL_SECTIONS[chartSection].route;

export function isChartLanding(section: string | null | undefined, route: string | null | undefined) {
  return section === chartSection && (!route || route === chartRoute);
}

/** The sections whose view tick opens a route, or null for a route of no section (settings and shared screens) */
export function aldeemRouteSections(href: string): string[] | null {
  const route = aldeemOperationalRoute(href);
  if (!route) return null;
  const path = route.split('?')[0];
  // An item's card opens for whoever sees products or warehouses, as the database allows
  if (/^\/dashboard\/system\/inventory\/items\/[0-9a-f-]{36}$/i.test(path)) return ['inventory-products', 'inventory-warehouses'];
  // An employee's onboarding or offboarding tasks open from his file, for whoever sees the employees
  if (/^\/dashboard\/system\/tasks\/(flows|task)\/[0-9a-f-]{36}(\/edit)?$/i.test(path)) return ['employee-management'];
  // Finance tabs without a sidebar page of their own open with the page that owns them, as the database checks their writes
  if (/^\/dashboard\/system\/finance\/(custodies|bank-statements)(\/|$)/.test(path)) return ['finance-treasuries'];
  if (/^\/dashboard\/system\/finance\/settlement-types(\/|$)/.test(path)) return ['config-finance'];
  if (/^\/dashboard\/system\/finance\/schedules(\/|$)/.test(path)) return ['finance-disbursements', 'finance-receipts'];
  // The print templates page keeps its links inside its own section (scope=print), apart from «قوالب الرواتب»
  if (/^\/dashboard\/system\/templates(\/|$)/.test(path) && new URLSearchParams(route.split('?')[1] ?? '').get('scope') === 'print') return ['design-print-templates'];
  let best: string | null = null, length = 0;
  for (const [id, section] of Object.entries(ALDEEM_OPERATIONAL_SECTIONS)) {
    for (const candidate of [section.route, ...(section.tabs ?? []).map(tab => tab.route)]) {
      const base = candidate.split('?')[0];
      if ((path === base || path.startsWith(base + '/')) && base.length > length) { best = id; length = base.length; }
    }
  }
  // A settings page answers with its own tick (migration 20261209100000), so an employee opens only the settings ticked for him
  return best ? [best] : null;
}

export function aldeemOperationalRoute(href: string) {
  if (href.length > 2000 || !href.startsWith('/') || href.startsWith('//')) return null;
  const url = new URL(href, 'https://aldeem.invalid');
  const path = url.pathname.replace(/^\/finance\/khayal-aldeem\/system/, '/dashboard/system');
  if (!/^\/dashboard\/system\/(overview|inventory|accounting|finance|employees|roles|attendance|payroll|organization|settings|branches|tasks|commissions|templates)(\/|$)/.test(path)) return null;
  return `${path}${url.search}`;
}
