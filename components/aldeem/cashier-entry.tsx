"use client";

import { useState } from "react";
import { LogOut, Monitor } from "lucide-react";
import { logoutFinanceAction } from "@/app/actions/finance-access";
import { AldeemCapabilityProvider } from "@/components/aldeem/people/page-capability";
import { AldeemPosManagement } from "@/components/dashboard/aldeem-pos-management";
import type { AldeemEmployeeSelf } from "@/lib/aldeem/people";
import { normalizeActions, type PageActions } from "@/lib/aldeem/page-permissions";
import s from "./cashier-entry.module.css";

/**
 * User's word of 2026-12-05: a cashier never enters the dashboard. After signing in they land here: their points of
 * sale, opening and closing a shift, and the cashier itself, with nothing else around it. The database checks the
 * same ticks on every call; this page only shows what the employee may use
 */
export function AldeemCashierEntry({ employee }: { employee: AldeemEmployeeSelf }) {
  const [leaving, setLeaving] = useState(false);
  const name = [employee.employee.firstName, employee.employee.lastName].filter(Boolean).join(" ") || "الكاشير";
  return <AldeemCapabilityProvider value={{ actions: normalizeActions((employee.actions ?? employee.employee.pageActions) as PageActions | null, employee.employee.sidebarSections) ?? {}, owner: false, previewId: null }}>
    <div className={s.shell} dir="rtl">
      <header className={s.bar}>
        <div className={s.who}><span className={s.badge}><Monitor size={20} aria-hidden="true" /></span><span><strong>{name}</strong><small>الكاشير · خيال الديم{employee.branch ? ` · ${employee.branch}` : ""}</small></span></div>
        <button type="button" className={s.out} disabled={leaving} onClick={() => { setLeaving(true); void logoutFinanceAction().finally(() => window.location.replace("/finance/khayal-aldeem/login?access=employee")); }}>
          <LogOut size={16} aria-hidden="true" />{leaving ? "جار الخروج" : "تسجيل الخروج"}</button>
      </header>
      <main className={s.body}><AldeemPosManagement section="branch-pos-management" /></main>
    </div>
  </AldeemCapabilityProvider>;
}
