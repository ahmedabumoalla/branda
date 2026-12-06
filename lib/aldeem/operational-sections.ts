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
  'config-accounting': { title: 'إعدادات المحاسبة', route: '/dashboard/system/accounting/settings', description: 'الحسابات الافتراضية والفترات المحاسبية' },
  'config-finance': { title: 'إعدادات المالية', route: '/dashboard/system/finance/settings', description: 'إعدادات السندات والخزائن والعهد' },
  'config-payments': { title: 'طرق الدفع', route: '/dashboard/system/settings/payments', description: 'طرق الدفع وحساباتها' },
  'config-taxes': { title: 'الضرائب', route: '/dashboard/system/settings/taxes', description: 'الضريبة ونسبتها والرقم الضريبي' },
  'config-numbering': { title: 'الترقيم المتسلسل', route: '/dashboard/system/settings/numbering', description: 'ترقيم الفواتير والسندات والمستندات' },
  'config-employees': { title: 'إعدادات الموظفين', route: '/dashboard/system/employees/settings', description: 'ملفات الموظفين وقوالب التهيئة والمغادرة' },
  'config-attendance': { title: 'إعدادات الحضور', route: '/dashboard/system/attendance/settings', description: 'قواعد الحضور والانصراف والتأخير' },
  'config-payroll': { title: 'إعدادات الرواتب', route: '/dashboard/system/payroll/settings', description: 'إعدادات مسيرات الرواتب وحساباتها' },
  'config-branches': { title: 'إعدادات الفروع', route: '/dashboard/system/branches/settings', description: 'إعدادات الفروع العامة' },
};

export const chartSection = 'finance-chart-of-accounts';
export const chartRoute = ALDEEM_OPERATIONAL_SECTIONS[chartSection].route;

export function isChartLanding(section: string | null | undefined, route: string | null | undefined) {
  return section === chartSection && (!route || route === chartRoute);
}

export function aldeemOperationalRoute(href: string) {
  if (href.length > 2000 || !href.startsWith('/') || href.startsWith('//')) return null;
  const url = new URL(href, 'https://aldeem.invalid');
  const path = url.pathname.replace(/^\/finance\/khayal-aldeem\/system/, '/dashboard/system');
  if (!/^\/dashboard\/system\/(overview|inventory|accounting|finance|employees|roles|attendance|payroll|organization|settings|branches)(\/|$)/.test(path)) return null;
  return `${path}${url.search}`;
}
