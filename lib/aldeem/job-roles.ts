// Ready-made Aldeem job roles: each is a set of page buttons from lib/aldeem/page-permissions.ts. An employee linked to a role
// gets its ticks plus any personal ticks; editing a role updates every employee linked to it. The database seeds these once
// (migration 20261203170000_aldeem_job_roles) and the owner can edit, copy or add roles afterwards
import { actionsOf, ALDEEM_PAGE_PERMISSIONS, type PageAction, type PageActions } from "./page-permissions";
import type { AldeemPortalRole } from "./people";

export type JobRoleSeed = { key: string; name: string; description: string; portalRole: AldeemPortalRole; actions: PageActions };
export type JobRole = { id: string; name: string; description: string; portalRole: AldeemPortalRole; actions: PageActions; active: boolean; employees: number; revision: number; seeded: boolean };

const ALL = "*" as const;
type Pick = Record<string, PageAction[] | typeof ALL>;
const pages = (prefix: string) => Object.keys(ALDEEM_PAGE_PERMISSIONS).filter(id => id.startsWith(prefix));
function build(pick: Pick): PageActions {
  const out: PageActions = {};
  for (const [section, wanted] of Object.entries(pick)) {
    const offered = actionsOf(section);
    if (!offered.length) continue;
    const list = wanted === ALL ? offered : offered.filter(action => action === "view" || wanted.includes(action));
    if (list.length) out[section] = Array.from(new Set<PageAction>(["view", ...list])).filter(action => offered.includes(action));
  }
  return out;
}
const each = (ids: string[], value: PageAction[] | typeof ALL): Pick => Object.fromEntries(ids.map(id => [id, value]));
const view = (ids: string[]): Pick => each(ids, ["view"]);

const salesPages = pages("sales-"), purchasePages = pages("purchase-"), financePages = [...pages("finance-")];
const inventoryPages = pages("inventory-"), workshopPages = pages("workshop-"), customerPages = pages("customer-");
const producerPages = pages("producer-"), franchisePages = pages("franchise-"), manufacturingPages = pages("manufacturing-");
const peoplePages = ["employee-management", "employee-departments", "employee-designations", "employee-types", "employee-organization", "employee-schedules", "employee-payroll"];
const posPages = ["pos-main-settings", "branch-pos-management", "pos-active-shifts", "pos-price-management"];
const everything = Object.keys(ALDEEM_PAGE_PERMISSIONS);

export const ALDEEM_JOB_ROLE_SEEDS: JobRoleSeed[] = [
  { key: "general-manager", name: "مدير عام", portalRole: "manager", description: "كل صفحات النظام وأزرارها عدا إعدادات المالك", actions: build(each(everything, ALL)) },
  { key: "branch-manager", name: "مدير فرع", portalRole: "manager", description: "تشغيل الفرع كاملًا: المبيعات ونقاط البيع والورديات وطلبات المعمل والتحويلات وفريق الفرع",
    actions: build({ overview: ["view"], ...each(salesPages, ALL), ...each(posPages, ALL), "inventory-products": ["view"], "inventory-warehouses": ["view"],
      "inventory-transfers": ["create", "approve", "update"], "workshop-product-order": ["create"], "workshop-deliveries": ["update"],
      ...each(customerPages, ALL), "employee-management": ["view"], "employee-schedules": ["create", "update", "approve"], "branch-management": ["view"], "finance-receipts": ["view"] }) },
  { key: "cashier-supervisor", name: "مشرف كاشير", portalRole: "cashier", description: "يشغل الكاشير ويعتمد تعديل الفواتير والمرتجعات والورديات ويطلب من المعمل",
    actions: build({ "sales-invoices": ["create", "update", "pay"], "sales-returns": ["return"], "sales-quotes": ["create"], "branch-pos-management": ALL, "pos-active-shifts": ALL,
      "customer-management": ["create", "update"], "customer-points": ["create"], "workshop-product-order": ["create"], "workshop-deliveries": ["update"] }) },
  { key: "cashier", name: "كاشير", portalRole: "cashier", description: "البيع من نقطة البيع وإضافة العملاء وتسجيل النقاط",
    actions: build({ "branch-pos-management": ["create"], "sales-invoices": ["create"], "customer-management": ["create"], "customer-points": ["create"] }) },
  { key: "accountant", name: "محاسب", portalRole: "accountant", description: "القيود والسندات والتقارير والاطلاع على المبيعات والمشتريات والمخزون",
    actions: build({ overview: ["view"], ...each(financePages, ["create", "update"]), ...view(salesPages), "sales-returns": ["view"], ...view(purchasePages), "finance-warehouse-report": ["view"], ...view(["inventory-products", "inventory-warehouses"]) }) },
  { key: "finance-manager", name: "مدير مالي", portalRole: "accountant", description: "المالية كاملة مع الاعتماد وتعديل وحذف المستندات المالية",
    actions: build({ overview: ["view"], ...each(financePages, ALL), ...each(salesPages, ALL), ...each(purchasePages, ALL), "finance-warehouse-report": ["view"], ...view(inventoryPages), ...view(["employee-payroll"]) }) },
  { key: "storekeeper", name: "أمين مستودع", portalRole: "warehouse", description: "الأصناف والوارد والصادر والتحويلات وأوامر الإتلاف دون الاعتماد",
    actions: build({ "inventory-products": ["create", "update", "import"], "inventory-warehouses": ["view"], "inventory-transfers": ["create", "update"], "inventory-disposal-orders": ["create"], "finance-warehouse-report": ["view"] }) },
  { key: "warehouse-supervisor", name: "مشرف مستودعات", portalRole: "warehouse", description: "المستودعات كاملة مع اعتماد التحويلات والجرد والإتلاف",
    actions: build({ ...each(inventoryPages, ALL), "finance-warehouse-report": ["view"], ...each(workshopPages, ALL), ...view(purchasePages) }) },
  { key: "workshop-manager", name: "مسؤول المعمل", portalRole: "warehouse", description: "قبول طلبات الفروع وتجهيزها وإرسالها ومتابعة الاستلام",
    actions: build({ "workshop-branch-requests": ALL, "workshop-deliveries": ALL, ...view(["inventory-products", "inventory-warehouses"]) }) },
  { key: "workshop-staff", name: "موظف المعمل", portalRole: "warehouse", description: "تجهيز طلبات الفروع وإرسالها دون قبولها أو رفضها",
    actions: build({ "workshop-branch-requests": ["update"], "workshop-deliveries": ["view"] }) },
  { key: "purchasing", name: "مسؤول المشتريات", portalRole: "warehouse", description: "طلبات وأوامر وفواتير ومرتجعات الشراء والموردون",
    actions: build({ ...each(purchasePages, ["create", "update", "return"]), ...view(["inventory-products", "inventory-warehouses"]), "inventory-transfers": ["view"] }) },
  { key: "hr", name: "مسؤول الموارد البشرية", portalRole: "auditor", description: "ملفات الموظفين والأقسام والمسميات والجداول والرواتب",
    actions: build({ ...each(peoplePages, ALL), "branch-management": ["view"] }) },
  { key: "branches-admin", name: "مسؤول الفروع", portalRole: "manager", description: "بيانات الفروع وإضافتها وتعديلها", actions: build({ "branch-management": ALL, ...view(posPages) }) },
  { key: "customer-care", name: "مسؤول العملاء والولاء", portalRole: "cashier", description: "ملفات العملاء وأرصدتهم ونقاط الولاء", actions: build(each(customerPages, ALL)) },
  { key: "producers", name: "مسؤول الأسر المنتجة", portalRole: "auditor", description: "مبيعات الأسر المنتجة ومرتجعاتها وتسوياتها وحساباتها", actions: build(each(producerPages, ALL)) },
  { key: "franchise", name: "مسؤول الفرنشايز", portalRole: "auditor", description: "الشركاء والمنتجات والاتفاقيات والتسويات", actions: build(each(franchisePages, ALL)) },
  { key: "manufacturing", name: "مسؤول التصنيع والجودة", portalRole: "warehouse", description: "متابعة التصنيع والعمليات والجودة والتشغيلات", actions: build({ ...each(manufacturingPages, ALL), ...view(["inventory-products"]) }) },
  { key: "auditor", name: "مدقق", portalRole: "auditor", description: "اطلاع على كل الصفحات دون أي إضافة أو تعديل", actions: build(view(everything)) },
];
