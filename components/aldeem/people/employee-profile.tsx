"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import {
  AlertTriangle, ArrowRight, BadgeCheck, Eye, Briefcase, Building2, CalendarDays, CheckCircle2, Clock3, FileText, Flag, Globe2, History, IdCard,
  KeyRound, ListChecks, LogIn, Mail, MapPin, MessageCircle, PencilLine, Phone, Printer, ShieldCheck, Trash2, UserRound, UsersRound,
} from "lucide-react";
import { useRouter } from "@/components/erp/navigation";
import { EmployeeDocuments } from "@/components/erp/hr/employee-documents";
import { EmployeePrint } from "@/components/erp/hr/employee-print";
import { readAldeemPortalStateAction } from "@/app/actions/aldeem-people";
import { hrIdExpiry, hrIdTypes, hrMissingDocuments, hrName, type HrAction, type HrEmployee, type HrSnapshot } from "@/lib/erp/hr";
import { portalRoleTitle, type AldeemPortalState } from "@/lib/aldeem/people";
import { AccessDialog } from "./employee-register";
import { AldeemDialog } from "./dialog";
import { usePageCan } from "./page-capability";
import s from "./people.module.css";
import e from "./employee-profile.module.css";

const root = "/dashboard/system/employees";
const count = (value: number) => value.toLocaleString("ar-SA");
const regions = new Intl.DisplayNames(["ar"], { type: "region" });
const longDate = (value: string) => new Intl.DateTimeFormat("ar-SA", { dateStyle: "long", calendar: "gregory", timeZone: "UTC" }).format(new Date(value + "T00:00:00Z"));
const stamp = (value: string) => new Intl.DateTimeFormat("ar-SA", { dateStyle: "medium", timeStyle: "short", calendar: "gregory", timeZone: "Asia/Riyadh" }).format(new Date(value));
const actionNames: Record<string, string> = { save_employee: "تحديث بيانات الموظف", delete_employee: "حذف الموظف", save_document: "حفظ مستند", delete_document: "حذف مستند", start_flow: "تشغيل مسار مهام", photo: "تحديث الصورة" };

function span(from: string, to: string) {
  const a = new Date(from + "T00:00:00Z"), b = new Date(to + "T00:00:00Z");
  let months = (b.getUTCFullYear() - a.getUTCFullYear()) * 12 + b.getUTCMonth() - a.getUTCMonth();
  if (b.getUTCDate() < a.getUTCDate()) months--;
  return Math.max(0, months);
}
function service(from: string, to: string) {
  const months = span(from, to), years = Math.floor(months / 12), rest = months % 12;
  if (!months) return "أقل من شهر";
  const y = years ? (years === 1 ? "سنة" : years === 2 ? "سنتان" : `${count(years)} سنوات`) : "";
  const m = rest ? (rest === 1 ? "شهر" : rest === 2 ? "شهران" : `${count(rest)} أشهر`) : "";
  return [y, m].filter(Boolean).join(" و");
}
const whatsapp = (mobile: string) => { const digits = mobile.replace(/\D/g, ""); const intl = digits.startsWith("05") ? "966" + digits.slice(1) : digits.startsWith("5") && digits.length === 9 ? "966" + digits : digits; return intl.length >= 10 ? `https://wa.me/${intl}` : null; };
const addressText = (address: HrEmployee["address"]) => [address.short, [address.building, address.street].filter(Boolean).join(" "), address.district, address.city, address.postal].filter(Boolean).join("، ");

type Fact = [ReactNode, string, ReactNode];
function Facts({ rows }: { rows: Fact[] }) {
  const shown = rows.filter(([, , value]) => value !== null && value !== undefined && value !== "" && value !== false);
  if (!shown.length) return <p className={e.muted}>لا توجد بيانات مسجلة</p>;
  return <dl className={e.facts}>{shown.map(([icon, label, value]) => <div key={label}><dt>{icon}{label}</dt><dd>{value}</dd></div>)}</dl>;
}

/** The Aldeem employee file: one clear page for who they are, where they work, their papers and their history */
export function AldeemEmployeeProfile({ employee, data, slug, today, busy, error, perform }: {
  employee: HrEmployee; data: HrSnapshot; slug: string; today: string; busy: boolean; error: string;
  perform: (input: HrAction, destination?: (id: string) => string) => Promise<boolean>;
}) {
  const router = useRouter();
  const [tab, setTab] = useState<"overview" | "documents" | "tasks" | "activity">("overview");
  const [portal, setPortal] = useState<AldeemPortalState>({});
  const [access, setAccess] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [flow, setFlow] = useState<"onboarding" | "offboarding" | null>(null);
  const [printing, setPrinting] = useState(false);
  const [reload, setReload] = useState(0);
  // Sign-in, permissions and «الدخول بالنيابة» stay with the owner; editing follows the ticks on «إدارة الموظفين»
  const { can, owner } = usePageCan("employee-management");
  const editable = data.canWrite && can("update");
  useEffect(() => {
    if (!data.canWrite || !owner) return;
    let live = true;
    readAldeemPortalStateAction().then(result => { if (live && result.ok) setPortal(result.data); }, () => undefined);
    return () => { live = false; };
  }, [data.canWrite, owner, reload]);

  const unit = (id: string | null) => data.organization.find(row => row.id === id)?.name ?? null;
  const department = unit(employee.departmentId), designation = unit(employee.designationId);
  const branch = data.branches.find(row => row.id === employee.branchId)?.name ?? null;
  const manager = data.managers.find(row => row.id === employee.managerId)?.name?.trim() || null;
  const login = portal[employee.id];
  const paper = hrIdTypes[employee.idType as keyof typeof hrIdTypes];
  const expiry = hrIdExpiry(employee, today);
  const missingDocs = hrMissingDocuments(data.documentTypes, data.documents);
  const wa = employee.mobile ? whatsapp(employee.mobile) : null;
  const missing = useMemo(() => [!employee.mobile && "رقم الجوال", !employee.departmentId && "القسم", !employee.designationId && "المسمى الوظيفي",
    !employee.branchId && "الفرع", !employee.idType && "نوع الإثبات", !employee.officialId && "رقم الإثبات", !employee.idExpiry && "تاريخ انتهاء الإثبات"].filter(Boolean) as string[], [employee]);
  const ageYears = employee.birthDate ? Math.floor(span(employee.birthDate, today) / 12) : null;
  const edit = () => router.push(`${root}/${employee.id}/edit`);
  const flowsAvailable = (["onboarding", "offboarding"] as const).filter(kind => data.settings[`${kind}Enabled`] && !data.flows.some(item => item.kind === kind));

  return <div className={s.page} dir="rtl">
    <div className={e.topbar}>
      <button type="button" className={e.back} onClick={() => router.push(root)}><ArrowRight size={17} aria-hidden="true" />سجل الموظفين</button>
      <div className={e.tools}>
        {editable && <button type="button" className={s.primary} onClick={edit}><PencilLine size={16} aria-hidden="true" />تعديل الملف</button>}
        {data.canWrite && owner && <button type="button" className={s.secondary} onClick={() => setAccess(true)}><KeyRound size={16} aria-hidden="true" />الصلاحيات والدخول</button>}
        {data.canWrite && owner && <a className={s.secondary} href={`/dashboard?preview=${employee.id}`} title="افتح صفحة الموظف كما تظهر له"><Eye size={16} aria-hidden="true" />الدخول بالنيابة</a>}
        <button type="button" className={s.secondary} onClick={() => setPrinting(true)}><Printer size={16} aria-hidden="true" />طباعة</button>
        {editable && flowsAvailable.map(kind => <button key={kind} type="button" className={s.secondary} disabled={busy} onClick={() => setFlow(kind)}><Flag size={16} aria-hidden="true" />{kind === "onboarding" ? "بدء التهيئة" : "بدء المغادرة"}</button>)}
        {data.canWrite && can("delete") && <button type="button" className={e.danger} disabled={busy} onClick={() => setRemoving(true)} aria-label="حذف الموظف"><Trash2 size={16} aria-hidden="true" /></button>}
      </div>
    </div>

    <header className={`${s.hero} ${e.hero}`}>
      <div className={e.identity}>
        <span className={e.portrait} aria-hidden="true">{employee.firstName.slice(0, 1)}</span>
        <div className={s.heroText}>
          <span className={s.eyebrow}><UserRound size={16} aria-hidden="true" />ملف الموظف</span>
          <h1>{hrName(employee)}</h1>
          <p>{[designation, department, branch].filter(Boolean).join(" · ") || "لم تُحدد بيانات العمل بعد"}</p>
          <div className={e.chips}>
            <span className={e.chip}><bdi>{employee.code}</bdi></span>
            <span className={e.chip} data-tone={employee.active ? "green" : "muted"}><BadgeCheck size={13} aria-hidden="true" />{employee.active ? "نشط" : "غير نشط"}</span>
            {data.canWrite && owner && <span className={e.chip} data-tone={login?.active ? "green" : "muted"}><LogIn size={13} aria-hidden="true" />{login?.active ? `الدخول مفعّل · ${portalRoleTitle(login.role)}` : "الدخول غير مفعّل"}</span>}
            {unit(employee.typeId) && <span className={e.chip}>{unit(employee.typeId)}</span>}
            {unit(employee.levelId) && <span className={e.chip} data-tone="gold">{unit(employee.levelId)}</span>}
          </div>
        </div>
      </div>
      {(employee.mobile || employee.email) && <div className={e.contact}>
        {employee.mobile && <a href={`tel:${employee.mobile}`}><Phone size={16} aria-hidden="true" />اتصال</a>}
        {wa && <a href={wa} target="_blank" rel="noopener noreferrer"><MessageCircle size={16} aria-hidden="true" />واتساب</a>}
        {employee.email && <a href={`mailto:${employee.email}`}><Mail size={16} aria-hidden="true" />بريد</a>}
      </div>}
    </header>

    {error && <p className={s.error} role="alert">{error}</p>}
    {expiry && expiry.state !== "valid" && <p className={e.alert} data-tone={expiry.state} role="status"><AlertTriangle size={18} aria-hidden="true" />
      {expiry.state === "expired" ? `انتهت ${paper ?? "وثيقة الإثبات"} منذ ${count(-expiry.days)} يوم` : expiry.days === 0 ? `تنتهي ${paper ?? "وثيقة الإثبات"} اليوم` : `تنتهي ${paper ?? "وثيقة الإثبات"} بعد ${count(expiry.days)} يوم في ${longDate(employee.idExpiry!)}`}
      {editable && <button type="button" onClick={edit}>تحديث الإثبات</button>}</p>}
    {editable && missing.length > 0 && <p className={e.alert} data-tone="info" role="status"><ListChecks size={18} aria-hidden="true" />يكتمل الملف بإضافة: {missing.join("، ")}<button type="button" onClick={edit}>إكمال الملف</button></p>}

    <section className={s.stats} aria-label="ملخص الموظف">
      <article className={s.stat}><span><CalendarDays size={21} aria-hidden="true" /></span><div><strong className={e.statText}>{service(employee.joinDate, employee.endDate && employee.endDate < today ? employee.endDate : today)}</strong><small>مدة الخدمة منذ {longDate(employee.joinDate)}</small></div></article>
      <article className={s.stat}><span><IdCard size={21} aria-hidden="true" /></span><div><strong className={e.statText}>{expiry ? expiry.state === "expired" ? "منتهٍ" : `${count(expiry.days)} يوم` : "—"}</strong><small>{paper ? `المتبقي على ${paper}` : "لم يُسجل الإثبات"}</small></div></article>
      <article className={s.stat}><span><FileText size={21} aria-hidden="true" /></span><div><strong>{count(data.documents.length)}</strong><small>{missingDocs.length ? `مستند · ناقص ${count(missingDocs.length)} مطلوب` : "مستند مسجل"}</small></div></article>
      <article className={s.stat}><span><ShieldCheck size={21} aria-hidden="true" /></span><div><strong className={e.statText}>{manager ?? "نفسه"}</strong><small>{manager ? "يعتمد طلباته" : `المعتمد النهائي لقسم ${department ?? "—"}`}</small></div></article>
    </section>

    <nav className={s.tabs} aria-label="أقسام الملف">{([["overview", "نظرة عامة", UserRound], ["documents", "الصورة والمستندات", FileText], ["tasks", "مسارات المهام", ListChecks], ["activity", "سجل النشاط", History]] as const).map(([id, label, Icon]) =>
      <button key={id} type="button" aria-current={tab === id ? "page" : undefined} onClick={() => setTab(id)}><Icon size={16} aria-hidden="true" />{label}</button>)}</nav>

    {tab === "overview" && <div className={e.columns}>
      <section className={e.panel}><h2><Briefcase size={18} aria-hidden="true" />العمل</h2><Facts rows={[
        [<Building2 key="i" size={14} />, "القسم", department], [<Briefcase key="i" size={14} />, "المسمى الوظيفي", designation],
        [<MapPin key="i" size={14} />, "الفرع", branch], [<UsersRound key="i" size={14} />, "المدير المباشر", manager],
        [<Clock3 key="i" size={14} />, "نوع الوظيفة", unit(employee.typeId)], [<ShieldCheck key="i" size={14} />, "المستوى الوظيفي", unit(employee.levelId)],
        [<CalendarDays key="i" size={14} />, "تاريخ المباشرة", longDate(employee.joinDate)], [<CalendarDays key="i" size={14} />, "تاريخ المغادرة", employee.endDate ? longDate(employee.endDate) : null],
      ]} /><p className={e.rule}><CheckCircle2 size={15} aria-hidden="true" />{manager ? `أي إجراء يغيّر بيانات من هذا الموظف ينتظر اعتماد ${manager}` : `هو المعتمد النهائي لطلبات موظفي ${department ?? "قسمه"}`}</p></section>

      <section className={e.panel}><h2><IdCard size={18} aria-hidden="true" />الهوية والإثبات</h2><Facts rows={[
        [<Globe2 key="i" size={14} />, "الجنسية", employee.country ? regions.of(employee.country) : null], [<IdCard key="i" size={14} />, "نوع الإثبات", paper],
        [<IdCard key="i" size={14} />, paper ? `رقم ${paper}` : "رقم الإثبات", employee.officialId ? <bdi>{employee.officialId}</bdi> : null],
        [<CalendarDays key="i" size={14} />, "تاريخ الانتهاء", employee.idExpiry ? longDate(employee.idExpiry) : null],
        [<MapPin key="i" size={14} />, "مصدر الإقامة", employee.idType === "iqama" ? employee.idIssuePlace : null], [<Briefcase key="i" size={14} />, "المهنة في الإقامة", employee.idType === "iqama" ? employee.idProfession : null],
        [<CalendarDays key="i" size={14} />, "تاريخ الميلاد", employee.birthDate ? `${longDate(employee.birthDate)} · ${count(ageYears ?? 0)} سنة` : null],
        [<UserRound key="i" size={14} />, "النوع", employee.gender === "male" ? "ذكر" : employee.gender === "female" ? "أنثى" : null],
      ]} /></section>

      <section className={e.panel}><h2><Phone size={18} aria-hidden="true" />التواصل والعناوين</h2><Facts rows={[
        [<Phone key="i" size={14} />, "الجوال", employee.mobile ? <a href={`tel:${employee.mobile}`} dir="ltr">{employee.mobile}</a> : null],
        [<Phone key="i" size={14} />, "الهاتف", employee.phone ? <a href={`tel:${employee.phone}`} dir="ltr">{employee.phone}</a> : null],
        [<Mail key="i" size={14} />, "البريد الإلكتروني", employee.email ? <a href={`mailto:${employee.email}`} dir="ltr">{employee.email}</a> : null],
        [<Mail key="i" size={14} />, "البريد الشخصي", employee.personalEmail ? <a href={`mailto:${employee.personalEmail}`} dir="ltr">{employee.personalEmail}</a> : null],
        [<MapPin key="i" size={14} />, "العنوان الحالي", addressText(employee.address)], [<MapPin key="i" size={14} />, "العنوان الدائم", addressText(employee.permanentAddress)],
      ]} /></section>

      {employee.note && <section className={e.panel}><h2><FileText size={18} aria-hidden="true" />ملاحظات</h2><p className={e.note}>{employee.note}</p></section>}
    </div>}

    {tab === "documents" && <section className={e.panel}><EmployeeDocuments slug={slug} employee={employee} data={data} busy={busy} perform={perform} error={error} /></section>}

    {tab === "tasks" && <section className={e.panel}>{data.flows.length ? <ul className={e.list}>{data.flows.map(item => <li key={item.id}>
      <Flag size={16} aria-hidden="true" /><div><strong>{item.kind === "onboarding" ? "مسار التهيئة" : "مسار المغادرة"}</strong><small>بدأ {stamp(item.createdAt)}</small></div>
      <button type="button" className={s.action} onClick={() => router.push(`/dashboard/system/tasks/flows/${item.flowId}`)}>فتح المسار</button></li>)}</ul>
      : <div className={s.empty}><span><ListChecks size={28} aria-hidden="true" /></span><h2>لا توجد مسارات مهام</h2><p>{flowsAvailable.length ? "ابدأ مسار التهيئة أو المغادرة من أعلى الصفحة" : "فعّل قوالب التهيئة والمغادرة من إعدادات الموظفين"}</p></div>}</section>}

    {tab === "activity" && <section className={e.panel}>{data.events.length ? <ol className={e.timeline}>{data.events.map(item => <li key={item.id}>
      <strong>{actionNames[item.action] ?? "تحديث على الملف"}</strong><span>{stamp(item.created_at)}</span></li>)}</ol>
      : <p className={e.muted}>لا يوجد نشاط مسجل</p>}</section>}

    {access && <AccessDialog row={{ id: employee.id, code: employee.code, name: hrName(employee), mobile: employee.mobile, departmentId: employee.departmentId, designationId: employee.designationId,
      branchId: employee.branchId, managerId: employee.managerId, idType: employee.idType, idExpiry: employee.idExpiry, active: employee.active, userId: employee.userId, login: login ? { active: login.active, role: login.role ?? "auditor" } : null }}
      department={department ?? "—"} manager={manager ?? ""} onClose={() => setAccess(false)} onChanged={() => setReload(value => value + 1)} />}

    {printing && <AldeemDialog open title="طباعة ملف الموظف" subtitle="اختر قالب الطباعة أو حمّل الملف بصيغة PDF" icon={<Printer size={22} />} onClose={() => setPrinting(false)}>
      <EmployeePrint employee={employee} data={data} slug={slug} />
    </AldeemDialog>}

    {removing && <AldeemDialog open title="حذف الموظف" subtitle={hrName(employee)} icon={<Trash2 size={22} />} onClose={() => { if (!busy) setRemoving(false); }}
      footer={<><button type="button" className={e.dangerWide} disabled={busy} onClick={async () => { if (await perform({ action: "delete_employee", data: { id: employee.id, revision: employee.revision } }, () => root)) setRemoving(false); }}>{busy ? "جار الحذف" : "تأكيد الحذف"}</button>
        <button type="button" className={s.secondary} disabled={busy} onClick={() => setRemoving(false)}>إلغاء</button></>}>
      <p className={e.muted}>يُحذف ملف الموظف نهائيًا، ويجب أولًا إزالة ارتباطاته مثل المستندات والعقود ومسارات المهام. إذا ترك الموظف العمل فالأفضل تسجيل تاريخ المغادرة وتعطيله بدل الحذف</p>
      {error && <p className={s.error} role="alert">{error}</p>}
    </AldeemDialog>}

    {flow && <AldeemDialog open title={flow === "onboarding" ? "بدء مسار التهيئة" : "بدء مسار المغادرة"} subtitle="اختر المسؤول عن متابعة المهام" icon={<Flag size={22} />} onClose={() => { if (!busy) setFlow(null); }}>
      <form className={e.flow} onSubmit={async event => { event.preventDefault(); const assignee = String(new FormData(event.currentTarget).get("assignee") ?? ""); if (assignee && await perform({ action: "start_flow", data: { id: employee.id, revision: employee.revision, kind: flow, assigneeId: assignee } })) { setFlow(null); setTab("tasks"); } }}>
        <label>المسؤول عن المسار<select name="assignee" required defaultValue=""><option value="" disabled>اختر المسؤول</option>{data.staff.map(person => <option key={person.id} value={person.id}>{person.name}</option>)}</select></label>
        {error && <p className={s.error} role="alert">{error}</p>}
        <div className={s.formActions}><button className={s.primary} disabled={busy}>{busy ? "جار البدء" : "بدء المسار"}</button><button type="button" className={s.secondary} onClick={() => setFlow(null)}>إلغاء</button></div>
      </form>
    </AldeemDialog>}
  </div>;
}
