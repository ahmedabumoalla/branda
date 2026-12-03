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
    { id: 'workshop-deliveries', title: 'الإرسال واستلام الفروع' },
  ] },
  { id: 'customers', title: 'العملاء', children: [
    { id: 'customer-management', title: 'إدارة العملاء' }, { id: 'customer-balances', title: 'أرصدة العملاء' }, { id: 'customer-points', title: 'نقاط العملاء' },
  ] },
  { id: 'manufacturing', title: 'المصنع', children: [
    { id: 'manufacturing-monitor', title: 'مراقبة الإنتاج' }, { id: 'manufacturing-operations', title: 'عمليات التصنيع' },
    { id: 'manufacturing-quality', title: 'مركز الجودة' }, { id: 'manufacturing-quality-reports', title: 'تقارير الجودة' },
    { id: 'manufacturing-batches', title: 'تتبع الباتشات' },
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
];

export const ALDEEM_SIDEBAR_SECTION_IDS = ALDEEM_SIDEBAR_CATALOG.flatMap(group => group.children.map(child => child.id));

/** Pages an employee's own sign-in can already open inside the Aldeem interface, with the database enforcing their
 *  permissions. The others still run from the owner's dashboard only and say so on the employee's page */
export const ALDEEM_STAFF_READY_SECTIONS = new Set([
  'overview',
  'inventory-products', 'inventory-warehouses', 'inventory-transfers', 'inventory-disposal-orders',
  'workshop-product-order', 'workshop-branch-requests', 'workshop-deliveries', 'employee-roles',
  'pos-main-settings', 'branch-pos-management', 'pos-active-shifts', 'suppliers-directory', 'discounts-management', 'pos-price-management',
  'purchase-invoices', 'purchase-returns', 'purchase-requests', 'purchase-orders',
  'sales-invoices', 'sales-quotes', 'sales-returns', 'customer-management', 'customer-balances', 'customer-points', 'finance-treasuries',
  'franchise-partners', 'franchise-products', 'franchise-agreements', 'franchise-settlements',
  'producer-receiving', 'producer-sales', 'producer-returns', 'producer-settlements', 'producer-accounts',
  'manufacturing-monitor', 'manufacturing-operations', 'manufacturing-quality', 'manufacturing-quality-reports', 'manufacturing-batches',
  'finance-warehouse-report', 'finance-journal', 'finance-reports', 'finance-disbursements', 'finance-receipts', 'finance-chart-of-accounts', 'finance-cost-centers',
  'employee-management', 'employee-departments', 'employee-designations', 'employee-types', 'employee-schedules', 'employee-payroll', 'employee-organization',
  'branch-management',
]);
/** Pages that stay with the owner whatever an employee is given */
export const ALDEEM_OWNER_ONLY_SECTIONS = new Set(['system-sections', 'employee-warehouse-access', 'account-settings', 'account-information']);
