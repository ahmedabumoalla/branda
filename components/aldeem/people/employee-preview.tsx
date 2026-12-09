"use client";

import Link from "next/link";

import { useEffect, useState } from "react";
import { Eye, ShieldAlert } from "lucide-react";
import { readAldeemEmployeePreviewAction } from "@/app/actions/aldeem-people";
import { ALDEEM_SIDEBAR_CATALOG, aldeemEmployeeSections } from "@/lib/aldeem/sidebar-catalog";
import { normalizeActions, type PageActions } from "@/lib/aldeem/page-permissions";
import { portalRoleTitle } from "@/lib/aldeem/people";
import { hrName } from "@/lib/erp/hr";
import p from "./employee-portal.module.css";
import s from "./people.module.css";

export type EmployeePreview = { id: string; name: string; role: string; loginActive: boolean; allowed: Set<string>; actions?: PageActions };

/** The owner's «الدخول بالنيابة»: the employee's ticked pages, read once when the preview opens */
export function useEmployeePreview(employeeId: string | null) {
  const [preview, setPreview] = useState<EmployeePreview | null>(null);
  useEffect(() => {
    if (!employeeId || !/^[0-9a-f-]{36}$/i.test(employeeId)) return;
    let live = true;
    readAldeemEmployeePreviewAction(employeeId).then(result => {
      if (!live || !result.ok) return;
      const employee = result.data.employee;
      const actions = normalizeActions((result.data.actions ?? employee.pageActions) as PageActions | null, employee.sidebarSections);
      setPreview({ id: employee.id, name: hrName(employee), role: result.data.role, loginActive: result.data.loginActive,
        // The warehouse rights matrix stays with the owner; «إدارة أقسام النظام» opens with any of its ticked settings pages
        allowed: aldeemEmployeeSections(Object.keys(actions)), actions });
    }, () => undefined);
    return () => { live = false; };
  }, [employeeId]);
  return employeeId ? preview : null;
}

const exitHref = (id: string) => `/dashboard?aldeem.section=employee-management&aldeem.route=${encodeURIComponent(`/dashboard/system/employees/${id}`)}`;

export function EmployeePreviewBanner({ preview }: { preview: EmployeePreview }) {
  return <div className={p.banner} role="status"><Eye size={18} aria-hidden="true" />
    <div><strong>أنت تشاهد لوحة {preview.name} كما تظهر له · {portalRoleTitle(preview.role)}</strong>
      <span>القائمة الجانبية حسب صلاحياته{preview.loginActive ? "" : " · دخوله لم يُفعّل بعد"} · البيانات تُقرأ بصلاحياتك كمالك فتجنب الحفظ أثناء المعاينة</span></div>
    <Link href={exitHref(preview.id)}>إنهاء العرض بالنيابة</Link>
  </div>;
}

export function EmployeePreviewBlocked({ preview, onOpen }: { preview: EmployeePreview; onOpen: (section: string) => void }) {
  const first = ALDEEM_SIDEBAR_CATALOG.flatMap(group => group.children).find(child => preview.allowed.has(child.id));
  return <div className={s.page} dir="rtl"><div className={s.empty}><span><ShieldAlert size={28} aria-hidden="true" /></span>
    <h2>هذه الصفحة غير متاحة لـ {preview.name}</h2>
    <p>{first ? "اختر من القائمة الجانبية صفحة من الصفحات المسموحة له" : "لم تُفتح له أي صفحة بعد حددها من زر الصلاحيات في ملفه"}</p>
    {first ? <button type="button" className={s.primary} onClick={() => onOpen(first.id)}>فتح {first.title}</button>
      : <Link className={s.primary} href={exitHref(preview.id)}>الرجوع إلى ملفه</Link>}
  </div></div>;
}
