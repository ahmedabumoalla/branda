// Every Aldeem page and every action button on it, with exactly what each grants underneath:
// - keys: Branda Finance action keys (sales, purchases, inventory, finance, accounting, loyalty, reports, shifts)
// - erp:  ERP system domains and operations, enforced by the database for every ERP page
// The owner ticks actions per page in «الصلاحيات»; the database turns the ticks into the employee's personal role and
// action keys (migration 20261203080000_aldeem_page_permissions, generated from this file). Nothing is granted that is
// not listed here, so a button that is not listed cannot be used by an employee.
export const PAGE_ACTION_LABELS = {
  view: "عرض", create: "إضافة", update: "تعديل", delete: "حذف", import: "استيراد", approve: "اعتماد", pay: "تحصيل وسداد", return: "مرتجع",
  price: "تعديل الأسعار", warehouse: "تحديد المستودع", item: "إضافة صنف جديد",
} as const;
export type PageAction = keyof typeof PAGE_ACTION_LABELS;
// page: a button enforced by Aldeem's own database functions, granting no finance key or ERP domain by itself
export type PageGrant = { keys?: string[]; erp?: [string, "read" | "create" | "update" | "delete" | "approve" | "files" | "settings"][]; page?: true };
export type PagePermissionMap = Record<string, Partial<Record<PageAction, PageGrant>>>;

const finance = (readKeys: string[], domain: string, keyPrefix: string): Partial<Record<PageAction, PageGrant>> => ({
  view: { keys: readKeys, erp: [[domain, "read"]] },
  create: { keys: [`${keyPrefix}.create`], erp: [[domain, "create"]] },
  update: { keys: [`${keyPrefix}.update`], erp: [[domain, "update"]] },
  delete: { keys: [`${keyPrefix}.delete`], erp: [[domain, "delete"]] },
  approve: { keys: [`${keyPrefix}.approve`], erp: [[domain, "approve"]] },
});
const erpOnly = (domain: string, actions: ("create" | "update" | "delete" | "approve")[]): Partial<Record<PageAction, PageGrant>> => Object.fromEntries([
  ["view", { erp: [[domain, "read"]] }],
  ...actions.map(action => [action, { erp: [[domain, action], ...(action === "update" && domain === "hr" ? [[domain, "files"]] : [])] }]),
]);
const purchases: Partial<Record<PageAction, PageGrant>> = {
  view: { keys: ["purchases.read", "suppliers.read"], erp: [["purchases", "read"]] },
  create: { keys: ["purchases.create"], erp: [["purchases", "create"]] },
  update: { keys: ["purchases.update"], erp: [["purchases", "update"]] },
  delete: { keys: ["purchases.delete"], erp: [["purchases", "delete"]] },
  approve: { keys: ["purchases.approve"], erp: [["purchases", "approve"]] },
  // Aldeem's own purchase buttons, checked by a guard on the purchase documents: a purchase price other than the item's
  // saved one, a receiving warehouse outside the employee's branch, and a new item created from the purchase screen
  warehouse: { page: true },
  item: { keys: ["inventory.create"], erp: [["inventory", "create"]] },
};
const pricedPurchases: Partial<Record<PageAction, PageGrant>> = { ...purchases, price: { page: true } };
const pos: Partial<Record<PageAction, PageGrant>> = {
  view: { keys: ["pos.read", "shifts.read"] }, create: { keys: ["pos.create", "shifts.create"] }, update: { keys: ["shifts.update"] }, approve: { keys: ["shifts.approve"] },
};
const accounting: Partial<Record<PageAction, PageGrant>> = {
  view: { keys: ["accounting.read"], erp: [["accounting", "read"]] }, create: { keys: ["accounting.create"], erp: [["accounting", "create"]] },
  update: { keys: ["accounting.update"], erp: [["accounting", "update"]] }, delete: { keys: ["accounting.delete"], erp: [["accounting", "delete"]] },
};
const manufacturing: Partial<Record<PageAction, PageGrant>> = { view: { keys: ["inventory.read"], erp: [["manufacturing", "read"]] }, create: { erp: [["manufacturing", "create"]] }, update: { erp: [["manufacturing", "update"]] } };

export const ALDEEM_PAGE_PERMISSIONS: PagePermissionMap = {
  "overview": { view: { keys: ["reports.read"], erp: [["reports", "read"]] } },
  "sales-invoices": { view: { keys: ["sales.read"] }, create: { keys: ["sales.create"] }, update: { keys: ["sales.update"] }, pay: { keys: ["sales.pay"] }, delete: { keys: ["sales.delete"] } },
  "sales-quotes": { view: { keys: ["sales.read"] }, create: { keys: ["sales.create"] }, update: { keys: ["sales.update"] } },
  "sales-returns": { view: { keys: ["sales.read"] }, return: { keys: ["sales.return"] } },
  "purchase-invoices": pricedPurchases, "purchase-requests": purchases, "purchase-orders": pricedPurchases,
  // Suppliers: directory, accounts and balances, products, payments
  "suppliers-directory": {
    view: { keys: ["suppliers.read", "purchases.read"], erp: [["purchases", "read"]] }, create: { keys: ["suppliers.create"] }, update: { keys: ["suppliers.update"] },
    delete: { keys: ["suppliers.delete"] }, pay: { keys: ["suppliers.pay"] },
  },
  // Discounts: supplier discounts on purchases, branch, branch-staff and branch-supplier discounts; approve activates a discount
  "discounts-management": { view: { page: true }, create: { page: true }, update: { page: true }, delete: { page: true }, approve: { page: true } },
  "purchase-returns": { view: { keys: ["purchases.read"], erp: [["purchases", "read"]] }, return: { keys: ["purchases.return"] } },
  // POS settings (counters, sellers, networks, offers, directories, VAT corrections): update changes or approves them
  "pos-main-settings": { view: { keys: ["pos.read"] }, update: { page: true } }, "branch-pos-management": pos, "pos-active-shifts": pos, "pos-price-management": { view: { keys: ["pos.read"] }, update: { page: true } },
  "inventory-products": {
    view: { keys: ["inventory.read"], erp: [["inventory", "read"]] }, create: { keys: ["inventory.create"], erp: [["inventory", "create"]] },
    update: { keys: ["inventory.update"], erp: [["inventory", "update"]] }, delete: { keys: ["inventory.delete"], erp: [["inventory", "delete"]] },
    import: { keys: ["inventory.create"], erp: [["inventory", "create"]] },
  },
  "inventory-warehouses": { view: { keys: ["inventory.read"], erp: [["inventory", "read"]] } },
  // Transfers and supply requests: create = a new order, approve = approve or reject, update = dispatch and receive.
  // Each also needs the matching right on the warehouse itself in «صلاحيات المستودعات»
  "inventory-transfers": {
    view: { keys: ["inventory.read"], erp: [["inventory", "read"]] }, create: { keys: ["inventory.create"] },
    update: { keys: ["inventory.update"] }, approve: { keys: ["inventory.approve"] },
  },
  "inventory-disposal-orders": { view: { keys: ["inventory.read"], erp: [["inventory", "read"]] }, create: { keys: ["inventory.create"], erp: [["inventory", "create"]] }, approve: { keys: ["inventory.approve"], erp: [["inventory", "approve"]] } },
  // Productive families: receiving their goods (at a branch or the cashier), their sales and returns, settlements and accounts
  "producer-receiving": { view: { page: true }, create: { page: true } },
  "producer-sales": { view: { keys: ["sales.read"] }, create: { page: true } }, "producer-returns": { view: { keys: ["sales.read"] }, return: { page: true } },
  "producer-settlements": { view: { keys: ["sales.read"] }, approve: { page: true }, pay: { page: true } }, "producer-accounts": { view: { keys: ["sales.read"] }, create: { page: true }, update: { page: true } },
  "franchise-partners": { view: { keys: ["sales.read"] }, create: { page: true }, update: { page: true } }, "franchise-products": { view: { keys: ["sales.read"] }, create: { page: true }, update: { page: true } },
  "franchise-agreements": { view: { keys: ["sales.read"] }, create: { page: true }, update: { page: true } }, "franchise-settlements": { view: { keys: ["sales.read"] }, pay: { page: true } },
  // The workshop runs on transfers from a workshop warehouse: the branch requests (create), the workshop accepts or rejects (approve)
  // and prepares and sends (update), the branch confirms receipt (update on deliveries). Each also needs the warehouse right
  "workshop-product-order": { view: { keys: ["inventory.read"], erp: [["inventory", "read"]] }, create: { keys: ["inventory.create"] } },
  "workshop-branch-requests": { view: { keys: ["inventory.read"], erp: [["inventory", "read"]] }, approve: { keys: ["inventory.approve"] }, update: { keys: ["inventory.update"] } },
  "workshop-deliveries": { view: { keys: ["inventory.read"], erp: [["inventory", "read"]] }, update: { keys: ["inventory.update"] } },
  "customer-management": { view: { keys: ["loyalty.read"], erp: [["customers", "read"]] }, create: { erp: [["customers", "create"]] }, update: { erp: [["customers", "update"]] } },
  "customer-balances": { view: { keys: ["loyalty.read"], erp: [["customers", "read"]] } },
  "customer-points": { view: { keys: ["loyalty.read"] }, create: { keys: ["loyalty.stamp", "loyalty.redeem"] }, update: { page: true } },
  "manufacturing-monitor": manufacturing, "manufacturing-operations": manufacturing, "manufacturing-quality": { ...manufacturing, approve: { page: true } }, "manufacturing-quality-reports": { view: manufacturing.view }, "manufacturing-batches": { view: manufacturing.view },
  "finance-warehouse-report": { view: { keys: ["inventory.read", "reports.read"], erp: [["inventory", "read"], ["reports", "read"]] } },
  "finance-treasuries": { view: { keys: ["finance.read"], erp: [["finance", "read"]] }, create: { keys: ["finance.create"], erp: [["finance", "create"]] }, approve: { keys: ["finance.approve"], erp: [["finance", "approve"]] } },
  "finance-journal": { ...accounting, approve: { keys: ["accounting.approve"], erp: [["accounting", "approve"]] } },
  "finance-reports": { view: { keys: ["accounting.read", "reports.read"], erp: [["accounting", "read"], ["reports", "read"]] } },
  "finance-disbursements": finance(["finance.read"], "finance", "finance"), "finance-receipts": finance(["finance.read"], "finance", "finance"),
  "finance-chart-of-accounts": accounting, "finance-cost-centers": accounting,
  "employee-management": erpOnly("hr", ["create", "update", "delete"]),
  "employee-departments": erpOnly("organization", ["create", "update", "delete"]), "employee-designations": erpOnly("organization", ["create", "update", "delete"]),
  "employee-types": erpOnly("organization", ["create", "update", "delete"]), "employee-organization": erpOnly("organization", []),
  "employee-schedules": erpOnly("attendance", ["create", "update", "approve"]), "employee-payroll": erpOnly("payroll", ["create", "update", "approve"]),
  "branch-management": erpOnly("branches", ["create", "update", "delete"]),
  // Job roles and employee permissions: a holder grants only buttons they hold themselves and never edits their own access
  "employee-roles": { view: { page: true }, create: { page: true }, update: { page: true }, delete: { page: true } },
};

export type PageActions = Record<string, PageAction[]>;
/** The actions a page offers, in a fixed order */
export const actionsOf = (section: string) => (Object.keys(PAGE_ACTION_LABELS) as PageAction[]).filter(action => ALDEEM_PAGE_PERMISSIONS[section]?.[action]);
/** An employee's ticks, with a page counted only when its view is ticked; old records fall back to view on their pages */
export function normalizeActions(pageActions: PageActions | null | undefined, sidebarSections: string[] | null | undefined): PageActions {
  const source: PageActions = pageActions ?? Object.fromEntries((sidebarSections ?? []).map(id => [id, ["view"] as PageAction[]]));
  return Object.fromEntries(Object.entries(source).map(([section, actions]) => [section, actionsOf(section).filter(action => actions.includes(action))]).filter(([, actions]) => actions.includes("view")));
}
/** What the employee can do on a page, for hiding buttons they may not use */
export function pageCan(actions: PageActions | null, section: string, action: PageAction) {
  return !actions || (actions[section] ?? []).includes(action);
}

const FLAG_ACTIONS: Record<string, (can: (action: PageAction) => boolean) => boolean> = {
  canCreate: can => can("create"), canUpdate: can => can("update"), canFiles: can => can("update"), canDelete: can => can("delete"),
  canApprove: can => can("approve"), canPay: can => can("pay"), canWrite: can => can("create") || can("update") || can("delete"),
  canSettings: () => false, canConfigure: () => false,
};
const plain = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
/** Narrows the permission flags a page read carries (canCreate, canWrite, canApprove...) to the employee's ticks on that page,
 *  and adds canImport. Only ever turns a flag off. Two levels deep: the page props and their snapshot or initial data */
export function capPageFlags<T>(props: T, can: (action: PageAction) => boolean, depth = 0): T {
  if (!plain(props)) return props;
  const out: Record<string, unknown> = { ...props };
  for (const [key, rule] of Object.entries(FLAG_ACTIONS)) if (typeof out[key] === "boolean") out[key] = out[key] && rule(can);
  if (typeof out.canCreate === "boolean") out.canImport = out.canCreate && can("import");
  if (depth < 1) for (const [key, value] of Object.entries(out)) if (plain(value)) out[key] = capPageFlags(value, can, depth + 1);
  return out as T;
}
