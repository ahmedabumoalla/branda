"use client";

import Link from "next/link";

import { BadgeCheck, Boxes, Building2, ChevronLeft, ClipboardCheck, Clock3, Factory, HandHeart, Landmark, LayoutGrid, MapPin, MonitorSmartphone, Palette, Receipt, Settings, ShieldCheck, ShoppingCart, Store, UserRound, UsersRound, Wrench, type LucideIcon } from "lucide-react";
import { ALDEEM_SIDEBAR_CATALOG, ALDEEM_STAFF_READY_SECTIONS } from "@/lib/aldeem/sidebar-catalog";
import { portalRoleTitle, type AldeemEmployeeSelf } from "@/lib/aldeem/people";
import { hrIdExpiry, hrIdTypes } from "@/lib/erp/hr";
import { normalizeActions, type PageActions } from "@/lib/aldeem/page-permissions";
import { AldeemSelfService } from "./employee-self";
import s from "./people.module.css";

// Each group of pages carries its own mark instead of a bare first letter
const GROUP_ICONS: Record<string, LucideIcon> = {
  sales: Receipt, purchases: ShoppingCart, pos: MonitorSmartphone, inventory: Boxes, producers: HandHeart, finance: Landmark,
  employees: UsersRound, branches: Building2, settings: Settings, manufacturing: Factory, workshop: Wrench, franchise: Store, customers: UsersRound, design: Palette,
};

const riyadhToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Riyadh" }).format(new Date());

/** The employee's home: who they are in the team, who approves their work, and the pages opened for them */
export function AldeemEmployeeHome({ self, onOpen }: { self: AldeemEmployeeSelf; onOpen: (section: string) => void }) {
  const employee = self.employee;
  const allowed = new Set(Object.keys(normalizeActions((self.actions ?? employee.pageActions) as PageActions | null, employee.sidebarSections)));
  const groups = ALDEEM_SIDEBAR_CATALOG.map(group => ({ ...group, children: group.children.filter(child => child.id !== "overview" && allowed.has(child.id)) })).filter(group => group.children.length);
  const expiry = hrIdExpiry(employee, riyadhToday());
  const paper = hrIdTypes[employee.idType as keyof typeof hrIdTypes] ?? "وثيقة الإثبات";
  return <div className={s.page} dir="rtl">
    <header className={s.hero}>
      <div className={s.heroText}>
        <span className={s.eyebrow}><UserRound size={16} aria-hidden="true" />مساحة فريق الديم</span>
        <h1>أهلًا {employee.firstName}</h1>
        <p>{[self.designation, self.department, self.branch].filter(Boolean).join(" · ") || "صفحتك الخاصة في الديم"}</p>
      </div>
      <div className={s.heroActions}><Link className={s.heroGhost} href="/finance/khayal-aldeem/approvals"><ClipboardCheck size={17} aria-hidden="true" />الطلبات والاعتمادات</Link></div>
    </header>
    {expiry && expiry.state !== "valid" && <p className={s.error} role="status">{expiry.state === "expired" ? `انتهت ${paper} راجع الإدارة لتجديدها` : `تنتهي ${paper} بعد ${expiry.days.toLocaleString("ar-SA")} يوم راجع الإدارة قبل الانتهاء`}</p>}
    <section className={s.stats} aria-label="بياناتي">
      <article className={s.stat}><span><ShieldCheck size={21} aria-hidden="true" /></span><div><strong style={{ fontSize: 19 }}>{self.jobRole ?? portalRoleTitle(self.role)}</strong><small>{self.jobRole ? "دورك الوظيفي" : "دورك في الحساب"}</small></div></article>
      <article className={s.stat}><span><BadgeCheck size={21} aria-hidden="true" /></span><div><strong style={{ fontSize: 19 }}>{self.manager?.trim() || "أنت المعتمد النهائي"}</strong><small>{self.manager?.trim() ? "يعتمد طلباتك" : `لطلبات موظفي ${self.department ?? "قسمك"}`}</small></div></article>
      <article className={s.stat}><span><Building2 size={21} aria-hidden="true" /></span><div><strong style={{ fontSize: 19 }}>{self.department ?? "—"}</strong><small>القسم</small></div></article>
      {self.reports > 0
        ? <article className={s.stat}><span><UsersRound size={21} aria-hidden="true" /></span><div><strong>{self.reports.toLocaleString("ar-SA")}</strong><small>موظف تحت إدارتك</small></div></article>
        : <article className={s.stat}><span><MapPin size={21} aria-hidden="true" /></span><div><strong style={{ fontSize: 19 }}>{self.branch ?? "كل الفروع"}</strong><small>فرعك</small></div></article>}
    </section>
    <AldeemSelfService />
    {groups.length ? <>
      <h2 className={s.homeHeading}>صفحاتك</h2>
      <div className={s.homeGrid}>{groups.map(group => { const Icon = GROUP_ICONS[group.id] ?? LayoutGrid; return <article key={group.id} className={s.homeCard}>
        <div className={s.homeCardHead}><span className={s.homeIcon} aria-hidden="true"><Icon size={21} /></span><div><h3>{group.title}</h3><p>{group.children.length.toLocaleString("ar-SA")} صفحة</p></div></div>
        <div className={s.homeLinks}>{group.children.map(child => <button key={child.id} type="button" className={s.homeLink} onClick={() => onOpen(child.id)}>
          <span>{child.title}</span>{!ALDEEM_STAFF_READY_SECTIONS.has(child.id) ? <Clock3 size={14} aria-label="تعمل حاليًا من لوحة المالك" /> : <ChevronLeft size={16} aria-hidden="true" />}</button>)}</div>
      </article>; })}</div>
    </>
      : <div className={s.empty}><span><ShieldCheck size={28} aria-hidden="true" /></span><h2>لم تُفتح لك صفحات بعد</h2><p>يحدد مدير الحساب الصفحات التي تظهر لك من زر الصلاحيات في ملفك</p></div>}
  </div>;
}

/** A page given to the employee that still runs from the owner's dashboard only */
export function AldeemEmployeePendingPage({ title }: { title: string }) {
  return <div className={s.page} dir="rtl"><div className={s.empty}><span><Clock3 size={28} aria-hidden="true" /></span><h2>{title}</h2>
    <p>هذه الشاشة تعمل حاليًا من لوحة مالك الحساب، وتُفتح في صفحتك بنفس الصلاحيات المحددة لك فور تجهيزها</p></div></div>;
}
