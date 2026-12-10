// The Aldeem sidebar as an employee's «الصلاحيات» window lists it: every group and the pages under it.
// Section ids are the same ones the dashboard uses, so a saved choice can later filter that employee's sidebar.
// Keep it in step with the section lists in components/dashboard/aldeem-clean-dashboard.tsx.
export type AldeemSidebarGroup = { id: string; title: string; children: { id: string; title: string }[] };

export const ALDEEM_SIDEBAR_CATALOG: AldeemSidebarGroup[] = [
  { id: 'overview', title: 'نظرة عامة', children: [{ id: 'overview', title: 'نظرة عامة' }] },
  { id: 'sales', title: 'المبيعات', children: [
    { id: 'sales-invoices', title: 'فواتير المبيعات' }, { id: 'sales-quotes', title: 'عروض الأسعار' }, { id: 'sales-returns', title: 'مرتجعات الفواتير' },
  ] },
  { id: 'purchases', title: 'المشتريات', children: [
    { id: 'suppliers-directory', title: 'الموردون وحساباتهم' }, { id: 'purchase-invoices', title: 'فواتير المشتريات' }, { id: 'purchase-returns', title: 'مرتجعات المشتريات' },
    { id: 'purchase-requests', title: 'طلبات الشراء' }, { id: 'purchase-orders', title: 'أوامر الشراء' },
  ] },
  { id: 'pos', title: 'نقاط البيع', children: [
    { id: 'pos-main-settings', title: 'إعدادات نقاط البيع الرئيسية' }, { id: 'branch-pos-management', title: 'إدارة نقاط بيع الفروع' },
    { id: 'pos-active-shifts', title: 'الورديات النشطة' }, { id: 'discounts-management', title: 'الخصومات' }, { id: 'pos-price-management', title: 'إدارة الأسعار لكل نقطة' },
  ] },
  { id: 'inventory', title: 'المخزون', children: [
    { id: 'inventory-products', title: 'المنتجات' }, { id: 'inventory-warehouses', title: 'المستودعات' }, { id: 'inventory-transfers', title: 'التحويلات والتوريد' }, { id: 'inventory-disposal-orders', title: 'أوامر الإتلاف' },
  ] },
  { id: 'producers', title: 'الأسر المنتجة', children: [
    { id: 'producer-receiving', title: 'استلام منتجات الأسر' }, { id: 'producer-sales', title: 'مبيعات' }, { id: 'producer-returns', title: 'مرتجعات' },
    { id: 'producer-settlements', title: 'تسوية مستحقات' }, { id: 'producer-accounts', title: 'حسابات الأسر المنتجة' },
  ] },
  { id: 'franchise', title: 'الفرنشايز', children: [
    { id: 'franchise-partners', title: 'شركاء فرنشايز' }, { id: 'franchise-products', title: 'منتجات' },
    { id: 'franchise-agreements', title: 'اتفاقيات' }, { id: 'franchise-settlements', title: 'تسويات مالية' },
  ] },
  { id: 'workshop', title: 'المعمل', children: [
    { id: 'workshop-product-order', title: 'واجهة طلب المنتجات للفروع' }, { id: 'workshop-branch-requests', title: 'استلام وتجهيز الطلبات' },
    { id: 'workshop-deliveries', title: 'الإرسال واستلام الفروع' }, { id: 'workshop-courier', title: 'مندوب التوصيل بين الفروع' },
  ] },
  { id: 'customers', title: 'العملاء', children: [
    { id: 'customer-management', title: 'إدارة العملاء' }, { id: 'customer-balances', title: 'أرصدة العملاء' }, { id: 'customer-points', title: 'نقاط العملاء' },
  ] },
  { id: 'manufacturing', title: 'المصنع', children: [
    { id: 'manufacturing-monitor', title: 'مراقبة الإنتاج' }, { id: 'manufacturing-operations', title: 'عمليات التصنيع' },
    { id: 'manufacturing-quality', title: 'مركز الجودة' }, { id: 'manufacturing-quality-reports', title: 'تقارير الجودة' },
    { id: 'manufacturing-batches', title: 'تتبع الباتشات' }, { id: 'manufacturing-food-safety', title: 'سجلات سلامة الغذاء' },
  ] },
  { id: 'design', title: 'التصميم والطباعة', children: [
    { id: 'design-product-images', title: 'صور المنتجات' }, { id: 'design-print-templates', title: 'قوالب الطباعة' }, { id: 'design-print-labels', title: 'ملصقات الباركود' },
  ] },
  { id: 'finance', title: 'المالية', children: [
    { id: 'finance-warehouse-report', title: 'تقرير مخزون المستودعات' }, { id: 'finance-treasuries', title: 'الخزائن والحسابات البنكية' },
    { id: 'finance-journal', title: 'قيود اليومية' }, { id: 'finance-reports', title: 'التقارير' },
    { id: 'finance-disbursements', title: 'سندات الصرف' }, { id: 'finance-receipts', title: 'سندات القبض' },
    { id: 'finance-chart-of-accounts', title: 'شجرة الحسابات' }, { id: 'finance-cost-centers', title: 'مراكز التكلفة' },
  ] },
  { id: 'employees', title: 'الموظفين', children: [
    { id: 'employee-management', title: 'إدارة الموظفين' }, { id: 'employee-departments', title: 'الأقسام الوظيفية' },
    { id: 'employee-designations', title: 'التسلسل الوظيفي' }, { id: 'employee-types', title: 'أنواع الوظائف' },
    { id: 'employee-roles', title: 'الأدوار الوظيفية' }, { id: 'employee-warehouse-access', title: 'صلاحيات المستودعات' },
    { id: 'employee-schedules', title: 'مواعيد العمل' }, { id: 'employee-payroll', title: 'مسيرات الرواتب' },
    { id: 'employee-organization', title: 'الهيكل التنظيمي' },
  ] },
  { id: 'branches', title: 'الفروع', children: [{ id: 'branch-management', title: 'إدارة الفروع' }] },
  { id: 'settings', title: 'الإعدادات', children: [
    { id: 'account-settings', title: 'إعدادات الحساب' }, { id: 'account-information', title: 'معلومات الحساب' },
    { id: 'system-sections', title: 'إدارة أقسام النظام' },
  ] },
  // Each page of «إدارة أقسام النظام» on its own: an employee holding the view of any of them sees that page in his sidebar
  // with only his ticked settings listed. The POS settings open with «إعدادات نقاط البيع الرئيسية» above
  { id: 'system-settings', title: 'إعدادات أقسام النظام', children: [
    { id: 'config-sales-invoices', title: 'إعدادات فواتير المبيعات' }, { id: 'config-price-lists', title: 'قوائم الأسعار' },
    { id: 'config-inventory', title: 'إعدادات المخزون والمنتجات' }, { id: 'config-barcodes', title: 'إعدادات الباركود' },
    { id: 'config-units', title: 'قوالب الوحدات' }, { id: 'config-categories', title: 'التصنيفات' }, { id: 'config-brands', title: 'الماركات' },
    { id: 'config-employee-warehouses', title: 'المستودعات الافتراضية للموظفين' },
    { id: 'config-accounting', title: 'إعدادات المحاسبة' }, { id: 'config-finance', title: 'إعدادات المالية' },
    { id: 'config-payments', title: 'طرق الدفع' }, { id: 'config-taxes', title: 'الضرائب' }, { id: 'config-numbering', title: 'الترقيم المتسلسل' },
    { id: 'config-employees', title: 'إعدادات الموظفين' }, { id: 'config-attendance', title: 'إعدادات الحضور' }, { id: 'config-payroll', title: 'إعدادات الرواتب' },
    { id: 'config-employee-tasks', title: 'قوالب مهام الموظفين' }, { id: 'config-commissions', title: 'العمولات' }, { id: 'config-payroll-templates', title: 'قوالب الرواتب' },
    { id: 'config-branches', title: 'إعدادات الفروع' },
  ] },
];

export const ALDEEM_SIDEBAR_SECTION_IDS = ALDEEM_SIDEBAR_CATALOG.flatMap(group => group.children.map(child => child.id));

/** Pages an employee's own sign-in can already open inside the Aldeem interface, with the database enforcing their
 *  permissions. The others still run from the owner's dashboard only and say so on the employee's page */
export const ALDEEM_STAFF_READY_SECTIONS = new Set([
  'overview',
  'inventory-products', 'inventory-warehouses', 'inventory-transfers', 'inventory-disposal-orders',
  'workshop-product-order', 'workshop-branch-requests', 'workshop-deliveries', 'workshop-courier', 'employee-roles',
  'pos-main-settings', 'branch-pos-management', 'pos-active-shifts', 'suppliers-directory', 'discounts-management', 'pos-price-management',
  'purchase-invoices', 'purchase-returns', 'purchase-requests', 'purchase-orders',
  'sales-invoices', 'sales-quotes', 'sales-returns', 'customer-management', 'customer-balances', 'customer-points', 'finance-treasuries',
  'franchise-partners', 'franchise-products', 'franchise-agreements', 'franchise-settlements',
  'producer-receiving', 'producer-sales', 'producer-returns', 'producer-settlements', 'producer-accounts',
  'manufacturing-monitor', 'manufacturing-operations', 'manufacturing-quality', 'manufacturing-quality-reports', 'manufacturing-batches', 'manufacturing-food-safety',
  'design-product-images', 'design-print-templates', 'design-print-labels',
  'finance-warehouse-report', 'finance-journal', 'finance-reports', 'finance-disbursements', 'finance-receipts', 'finance-chart-of-accounts', 'finance-cost-centers',
  'employee-management', 'employee-departments', 'employee-designations', 'employee-types', 'employee-schedules', 'employee-payroll', 'employee-organization',
  'branch-management', 'system-sections',
  'config-sales-invoices', 'config-price-lists', 'config-inventory', 'config-barcodes', 'config-units', 'config-categories', 'config-brands',
  'config-employee-warehouses', 'config-accounting', 'config-finance', 'config-payments', 'config-taxes', 'config-numbering',
  'config-employees', 'config-attendance', 'config-payroll', 'config-branches',
  'config-employee-tasks', 'config-commissions', 'config-payroll-templates',
]);
/** Pages that stay with the owner whatever an employee is given */
export const ALDEEM_OWNER_ONLY_SECTIONS = new Set(['system-sections', 'employee-warehouse-access', 'account-settings', 'account-information']);


/** The settings pages ticked one by one (the «إعدادات أقسام النظام» group) */
export const ALDEEM_SETTINGS_PAGE_IDS: readonly string[] = ALDEEM_SIDEBAR_CATALOG.find(group => group.id === 'system-settings')!.children.map(child => child.id);
/** The tick a page of «إدارة أقسام النظام» opens with: the sales invoice settings under their own id, the POS settings with the POS page */
export function aldeemSettingsTick(id: string) {
  return id === 'sales-invoices' ? 'config-sales-invoices' : id === 'config-pos' ? 'pos-main-settings' : id;
}
/** The sections an employee opens: his viewed pages, never the owner's own, and «إدارة أقسام النظام» once any settings page is his */
export function aldeemEmployeeSections(viewed: Iterable<string>) {
  const ids = [...viewed];
  const open = new Set(['overview', ...ids.filter(id => !ALDEEM_OWNER_ONLY_SECTIONS.has(id))]);
  if (ids.some(id => ALDEEM_SETTINGS_PAGE_IDS.includes(id))) open.add('system-sections');
  return open;
}
