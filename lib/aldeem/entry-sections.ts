// The sections a cashier-role employee enters after signing in (user's word of 2026-12-09: one cashier can also run the
// branch's workshop requests and supervise the showroom, with a clear choice of section and a switch between them).
// Each section is a set of existing Aldeem pages; an employee sees a section when he holds «عرض» on any of its pages,
// from his job role or his personal ticks. The database checks the same ticks on every call: this only decides what shows
import { ALDEEM_SETTINGS_PAGE_IDS, ALDEEM_SIDEBAR_CATALOG, aldeemEmployeeSections } from "./sidebar-catalog";
import type { PageActions } from "./page-permissions";

export type AldeemEntrySectionId = "pos" | "workshop" | "showroom";
export type AldeemEntryPage = { id: string; title: string };
export type AldeemEntrySection = { id: AldeemEntrySectionId; title: string; hint: string; pages: AldeemEntryPage[] };

export const ALDEEM_ENTRY_SECTIONS: readonly AldeemEntrySection[] = [
  { id: "pos", title: "نقطة البيع", hint: "البيع من نقاط بيع فرعك وفتح ورديتك وإغلاقها", pages: [{ id: "branch-pos-management", title: "نقاط البيع" }] },
  { id: "workshop", title: "طلبات المعمل", hint: "طلب منتجات المعمل لفرعك وتأكيد استلامها أو تجهيز طلبات الفروع وإرسالها", pages: [
    { id: "workshop-product-order", title: "طلب من المعمل" }, { id: "workshop-deliveries", title: "الإرسال واستلام الفرع" }, { id: "workshop-branch-requests", title: "تجهيز طلبات الفروع" },
    { id: "workshop-courier", title: "مندوب التوصيل" },
  ] },
  // «إشراف المعرض»: the showroom supervisor follows the open shifts, sets each point's prices, receives the productive
  // families' goods at the branch and handles invoice returns
  { id: "showroom", title: "إشراف المعرض", hint: "متابعة الورديات النشطة وأسعار نقاط البيع واستلام منتجات الأسر ومرتجعات الفواتير", pages: [
    { id: "pos-active-shifts", title: "الورديات النشطة" }, { id: "pos-price-management", title: "أسعار نقاط البيع" },
    { id: "producer-receiving", title: "استلام منتجات الأسر" }, { id: "sales-returns", title: "مرتجعات الفواتير" },
  ] },
];

/** Pages the cashier uses from inside the point of sale (an invoice, a new customer, a stamp): they never open a section on their own */
export const ALDEEM_POS_INNER_PAGES: readonly string[] = ["sales-invoices", "sales-quotes", "customer-management", "customer-points", "customer-balances"];

export type AldeemOtherPage = { id: string; title: string; group: string; href: string };
export type AldeemEntryPlan = { sections: AldeemEntrySection[]; others: AldeemOtherPage[]; direct: boolean };

/** The employee's own pages that sit outside the sections open in his limited dashboard on that page */
function dashboardHref(id: string) {
  const query = new URLSearchParams({ pages: "1" });
  if (ALDEEM_SETTINGS_PAGE_IDS.includes(id)) { query.set("aldeem.section", "system-sections"); query.set("aldeem.settingsSection", id === "config-sales-invoices" ? "sales-invoices" : id); }
  else query.set("aldeem.section", id);
  return `/finance/khayal-aldeem/team?${query}`;
}

/** What a cashier-role employee sees after signing in. direct: only the point of sale, so he lands in it as before */
export function aldeemEntryPlan(actions: PageActions): AldeemEntryPlan {
  const viewed = aldeemEmployeeSections(Object.keys(actions));
  const sections = ALDEEM_ENTRY_SECTIONS.map(section => ({ ...section, pages: section.pages.filter(page => viewed.has(page.id)) })).filter(section => section.pages.length);
  const inSections = new Set(ALDEEM_ENTRY_SECTIONS.flatMap(section => section.pages.map(page => page.id)));
  const others = ALDEEM_SIDEBAR_CATALOG.flatMap(group => group.children
    .filter(child => child.id !== "overview" && child.id !== "system-sections" && viewed.has(child.id) && !inSections.has(child.id))
    .map(child => ({ id: child.id, title: child.title, group: group.title, href: dashboardHref(child.id) })));
  // An inner page held only to sell (view and create) stays inside the point of sale; with more buttons, or without the point
  // of sale to hold it, it is a page of its own
  const pos = sections.some(section => section.id === "pos");
  const own = others.filter(page => !pos || !ALDEEM_POS_INNER_PAGES.includes(page.id) || (actions[page.id] ?? []).some(action => action !== "view" && action !== "create"));
  return { sections, others: own, direct: sections.length === 1 && sections[0].id === "pos" && !own.length };
}
