"use client";

import { useState } from "react";
import { ShieldCheck, UsersRound } from "lucide-react";
import { AldeemOrgDirectory } from "./org-directory";
import { AldeemBranchDirectory } from "./branch-directory";
import { AldeemEmployeesSection } from "./employees-section";
import { AldeemWarehouseAccess } from "./warehouse-access";
import { AldeemJobRoles } from "./job-roles";
import { usePageCan } from "./page-capability";
import s from "./people.module.css";

import { ALDEEM_PEOPLE_SECTIONS } from "@/lib/aldeem/people-sections";
export { ALDEEM_PEOPLE_SECTIONS, isAldeemPeopleSection } from "@/lib/aldeem/people-sections";

/** The Aldeem people pages: each opens its records at once in the Aldeem design */
export function AldeemPeopleSection({ section }: { section: typeof ALDEEM_PEOPLE_SECTIONS[number] }) {
  const [tab, setTab] = useState<"jobs" | "levels">("jobs");
  const { owner } = usePageCan("employee-roles");
  if (section === "employee-management") return <AldeemEmployeesSection />;
  if (section === "employee-departments") return <AldeemOrgDirectory kind="department" />;
  if (section === "employee-designations") return <AldeemOrgDirectory kind="designation" />;
  if (section === "employee-types") return <AldeemOrgDirectory kind="type" />;
  if (section === "branch-management") return <AldeemBranchDirectory />;
  if (section === "employee-warehouse-access") return <AldeemWarehouseAccess />;
  // Delegates manage job roles only; levels stay with the owner. The technical ERP roles are the database's own
  // translation of each employee's ticks (one per employee) and are not edited by hand, so they have no tab
  if (!owner) return <AldeemJobRoles />;
  return <div dir="rtl">
    <div className={s.page} style={{ paddingBottom: 0 }}>
      <nav className={s.tabs} aria-label="الأدوار الوظيفية">
        <button type="button" aria-current={tab === "jobs" ? "page" : undefined} onClick={() => setTab("jobs")}><UsersRound size={16} aria-hidden="true" />الأدوار الوظيفية</button>
        <button type="button" aria-current={tab === "levels" ? "page" : undefined} onClick={() => setTab("levels")}><ShieldCheck size={16} aria-hidden="true" />المستويات الوظيفية</button>
      </nav>
    </div>
    {tab === "jobs" ? <AldeemJobRoles key="jobs" /> : <AldeemOrgDirectory key="levels" kind="level" />}
  </div>;
}
