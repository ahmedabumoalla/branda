"use client";

import type { FormEvent } from "react";
import { accountingSections, attendanceLabels, attendanceModules, financeSections, organizationKinds, payrollSections, roleTabs, systemSettingsSections } from "@/lib/erp/module-navigation";
import type { PageAction } from "@/lib/aldeem/page-permissions";
import s from "./operational-workspace.module.css";

const employeeTabs = [["", "الموظفون"], ["documents", "إدارة المستندات"], ["settings", "الإعدادات"]] as const;
const searchLabels: Record<string, string> = {
  "inventory-products": "اسم المنتج أو الكود أو الباركود",
  "inventory-warehouses": "اسم المستودع",
  "inventory-disposal-orders": "رقم إذن الإتلاف",
  "finance-chart-of-accounts": "اسم الحساب أو الكود",
  "finance-cost-centers": "اسم مركز التكلفة أو الكود",
  "finance-journal": "رقم القيد أو البيان",
  "finance-disbursements": "رقم المصروف أو الملاحظة",
  "finance-receipts": "رقم السند أو الملاحظة",
  "employee-management": "البحث في الموظفين",
  "employee-payroll": "اسم العقد أو رقمه",
};

type Tabs = readonly (readonly [string, string])[];
function tabsFor(domain: string): Tabs {
  switch (domain) {
    case "accounting": return accountingSections;
    case "finance": return financeSections.filter(([id]) => id !== "treasury");
    case "employees": return employeeTabs;
    case "attendance": return attendanceModules.map(id => [id, attendanceLabels[id]]);
    case "organization": return [...Object.entries(organizationKinds), ["chart", "الهيكل التنظيمي"]];
    case "payroll": return payrollSections;
    case "roles": return roleTabs;
    case "settings": return Object.entries(systemSettingsSections);
    default: return [];
  }
}

export function OperationalEntryControls({ section, route, title, busy, load, can, limited = false }: {
  section: string;
  can?: (action: PageAction) => boolean;
  limited?: boolean;
  route: string;
  title: string;
  busy: boolean;
  load: (href: string) => Promise<void>;
}) {
  const [, , , domain, activeTab = ""] = route.split("?")[0].split("/");
  const base = "/dashboard/system/" + domain;
  const employee = domain === "employees";
  const attendance = domain === "attendance";
  const searchLabel = searchLabels[section];
  // A limited viewer never sees settings tabs: settings stay with the owner
  const tabs = tabsFor(domain).filter(([id]) => !limited || (id !== "settings" && domain !== "settings"));

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const url = new URL(route, window.location.origin);
    new FormData(event.currentTarget).forEach((value, key) => {
      if (typeof value === "string" && value.trim()) url.searchParams.set(key, value.trim());
    });
    void load(url.pathname + url.search);
  }

  return <div className={s.entryControls} aria-busy={busy}>
    {tabs.length > 0 && <nav aria-label={title} className={s.entryTabs}>{tabs.map(([id, label]) =>
      <button key={id} type="button" aria-current={(domain === "roles" ? id === "roles" : id === activeTab) ? "page" : undefined}
        onClick={() => void load(domain === "roles" ? base + "?tab=" + id : id ? base + "/" + id : base)}>{label}</button>
    )}</nav>}
    {(searchLabel || attendance) && <form className={s.entryFilter} onSubmit={submit}>
      {searchLabel && <label>{searchLabel}<input type="search" name="query" maxLength={120} /></label>}
      {employee && <>
        <label>حالة الموظف<select name="status"><option value="">جميع الحالات</option><option value="active">نشط</option><option value="inactive">غير نشط</option></select></label>
        <label>نوع الملف<select name="kind"><option value="">جميع الملفات</option><option value="user">مستخدم</option><option value="employee">موظف</option></select></label>
      </>}
      {attendance && <><label>من تاريخ<input type="date" name="from" /></label><label>إلى تاريخ<input type="date" name="to" /></label></>}
      <button type="submit">{attendance ? "عرض جدول الورديات" : "بحث"}</button>
    </form>}
    {section === "inventory-products" && (can?.("import") ?? true) && <button type="button" onClick={() => void load(base + "/items/import")}>استيراد المنتجات</button>}
  </div>;
}
