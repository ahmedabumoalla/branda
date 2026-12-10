"use client";

import { useEffect, useState } from "react";
import { ArrowRight, BadgeCheck, CalendarClock, Clock3, Copy, Crown, FileText, Hash, LogIn, Mail, MapPin, MapPinned, PencilLine, Phone, Power, ReceiptText, RotateCcw, ShoppingBag, Store, UsersRound } from "lucide-react";
import { readAldeemBranchDetailAction } from "@/app/actions/aldeem-people";
import type { AldeemBranchDetail } from "@/lib/aldeem/people";
import type { BranchRecord } from "@/lib/erp/branches";
import { usePageCan } from "./page-capability";
import { BranchAssetsPanel } from "./branch-assets";
import s from "./people.module.css";
import t from "@/components/erp/hr/employee-register.module.css";
import b from "./branch-page.module.css";

const count = (value: number) => value.toLocaleString("ar-SA");
const money = (value: number) => new Intl.NumberFormat("ar-SA", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value);
const dateTime = (value: string) => new Intl.DateTimeFormat("ar-SA", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Riyadh", calendar: "gregory" }).format(new Date(value));
const day = (value: string) => new Intl.DateTimeFormat("ar-SA", { dateStyle: "long", timeZone: "Asia/Riyadh", calendar: "gregory" }).format(new Date(value));
const actions: Record<string, string> = { save: "تحديث بيانات الفرع", settings: "تعديل إعدادات الفروع", members: "تعديل موظفي الفرع", resource: "تخصيص بيانات للفرع", select: "اختيار فرع العمل", delete: "حذف الفرع", manager: "تعيين مدير الفرع", employee_in: "انضمام موظف بالنقل", employee_out: "نقل موظف إلى فرع آخر" };
const eventLine = (event: { action: string; detail?: { name: string | null; branch: string | null } | null }) => {
  const name = event.detail?.name, branch = event.detail?.branch;
  if (event.action === "manager") return name ? `مدير الفرع: ${name}` : "إزالة مدير الفرع";
  if (event.action === "employee_in" && name) return `انضم ${name}${branch ? ` من ${branch}` : ""}`;
  if (event.action === "employee_out" && name) return `انتقل ${name}${branch ? ` إلى ${branch}` : ""}`;
  return actions[event.action] ?? "تحديث على الفرع";
};
const hoursOf = (hours: Record<string, string> | null) => (hours?.summary ?? hours?.default ?? "").trim();

/** One branch, read when it is opened: its card, its people, its last thirty days and its log */
export function AldeemBranchPage({ id, version, busy, onBack, onEdit, onToggle, onOpenEmployee }: {
  id: string; version: number; busy: boolean;
  onBack: () => void; onEdit: (branch: BranchRecord) => void; onToggle: (branch: BranchRecord) => void; onOpenEmployee: (employeeId: string) => void;
}) {
  const [data, setData] = useState<AldeemBranchDetail | null>(null);
  const { can } = usePageCan("branch-management");
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    readAldeemBranchDetailAction(id).then(result => { if (!live) return; if (result.ok) { setData(result.data); setError(""); } else setError(result.message); }, () => { if (live) setError("تعذر الاتصال حدّث الصفحة"); });
    return () => { live = false; };
  }, [id, version, attempt]);

  const back = <button type="button" className={b.back} onClick={onBack}><ArrowRight size={17} aria-hidden="true" />رجوع إلى الفروع</button>;
  if (error) return <div className={s.page} dir="rtl">{back}<p className={s.error} role="alert">{error}<button type="button" className={s.retry} onClick={() => { setError(""); setAttempt(value => value + 1); }}>إعادة المحاولة</button></p></div>;
  if (!data) return <div className={s.page} dir="rtl">{back}<div className={s.skeleton} style={{ height: 200 }} role="status" aria-label="جار تجهيز صفحة الفرع" aria-busy="true" /></div>;

  const branch = data.branch, details = branch.details, hours = hoursOf(branch.hours);
  const editable = data.canWrite && can("update");
  const located = branch.lat !== null && branch.lng !== null;
  const mapUrl = located ? `https://www.google.com/maps?q=${branch.lat},${branch.lng}` : null;
  const fullAddress = [branch.city, branch.address].filter(Boolean).join("، ");
  const activeTeam = data.team.filter(person => person.active).length;
  const facts: [typeof Hash, string, React.ReactNode][] = ([
    [Hash, "كود الفرع", details.code],
    [Crown, "مدير الفرع", branch.manager?.name],
    [MapPin, "المدينة", branch.city],
    [MapPinned, "العنوان", branch.address],
    [Phone, "الهاتف", branch.phone ? <a href={`tel:${branch.phone}`} dir="ltr">{branch.phone}</a> : null],
    [Mail, "البريد الإلكتروني", details.email ? <a href={`mailto:${details.email}`} dir="ltr">{details.email}</a> : null],
    [Clock3, "ساعات العمل", hours],
    [FileText, "الرقم الضريبي", details.tax_number ? <bdi>{details.tax_number}</bdi> : null],
    [FileText, "السجل التجاري", details.registration ? <bdi>{details.registration}</bdi> : null],
    [MapPinned, "الموقع على الخريطة", mapUrl ? <a href={mapUrl} target="_blank" rel="noopener noreferrer">فتح في الخرائط</a> : null],
    [CalendarClock, "تاريخ الإضافة", day(branch.created_at)],
  ] as [typeof Hash, string, React.ReactNode][]).filter(([, , value]) => value !== null && value !== undefined && value !== "");
  const missing = [!branch.city && "المدينة", !branch.address && "العنوان", !branch.phone && "الهاتف", !hours && "ساعات العمل", !located && "الموقع على الخريطة"].filter(Boolean) as string[];

  return <div className={s.page} dir="rtl">
    <div className={b.topbar}>
      {back}
      <div className={b.tools}>
        {fullAddress && <button type="button" className={s.action} disabled={!fullAddress} onClick={() => { navigator.clipboard?.writeText(fullAddress).then(() => setCopied(true), () => undefined); }}><Copy size={15} aria-hidden="true" />{copied ? "تم نسخ العنوان" : "نسخ العنوان"}</button>}
        {mapUrl && <a className={s.action} href={mapUrl} target="_blank" rel="noopener noreferrer"><MapPinned size={15} aria-hidden="true" />الخريطة</a>}
        {branch.phone && <a className={s.action} href={`tel:${branch.phone}`}><Phone size={15} aria-hidden="true" />اتصال</a>}
        {editable && <button type="button" className={s.action} disabled={busy} onClick={() => onEdit(branch)}><PencilLine size={15} aria-hidden="true" />تعديل</button>}
        {editable && !branch.is_primary && <button type="button" className={s.action} disabled={busy} onClick={() => onToggle(branch)}><Power size={15} aria-hidden="true" />{branch.active ? "تعطيل الفرع" : "تفعيل الفرع"}</button>}
      </div>
    </div>

    <header className={s.hero}>
      <div className={s.heroText}>
        <span className={s.eyebrow}><Store size={16} aria-hidden="true" />{branch.is_primary ? "الفرع الرئيسي" : "فرع من فروع الديم"}</span>
        <h1>{branch.name}</h1>
        <p>{fullAddress || "لم يُسجل عنوان لهذا الفرع بعد"}</p>
        <div className={b.heroChips}>
          <span className={b.heroChip} data-tone={branch.active ? "green" : "muted"}><BadgeCheck size={14} aria-hidden="true" />{branch.active ? "نشط" : "معطل"}</span>
          {branch.is_primary && <span className={b.heroChip} data-tone="gold"><Crown size={14} aria-hidden="true" />رئيسي</span>}
          {details.code && <span className={b.heroChip}><Hash size={14} aria-hidden="true" /><bdi>{details.code}</bdi></span>}
        </div>
      </div>
    </header>

    <section className={s.stats} aria-label="ملخص الفرع">
      <article className={s.stat}><span><UsersRound size={21} aria-hidden="true" /></span><div><strong>{count(activeTeam)}</strong><small>موظف نشط في الفرع</small></div></article>
      <article className={s.stat}><span><ReceiptText size={21} aria-hidden="true" /></span><div><strong>{count(data.activity.sales)}</strong><small>فاتورة مبيعات آخر ٣٠ يومًا</small></div></article>
      <article className={s.stat}><span><ShoppingBag size={21} aria-hidden="true" /></span><div><strong>{money(data.activity.salesTotal)}</strong><small>قيمة المبيعات آخر ٣٠ يومًا ر س</small></div></article>
      <article className={s.stat}><span><RotateCcw size={21} aria-hidden="true" /></span><div><strong>{count(data.activity.refunds)}</strong><small>مرتجع بقيمة {money(data.activity.refundsTotal)} ر س</small></div></article>
    </section>
    {data.activity.documents === 0 && <p className={b.hint}>لا توجد مستندات مسجلة على هذا الفرع خلال آخر ٣٠ يومًا</p>}

    {editable && missing.length > 0 && <p className={b.complete}>أكمل بيانات الفرع: {missing.join("، ")}<button type="button" onClick={() => onEdit(branch)}>إكمال البيانات</button></p>}

    <div className={b.columns}>
      <section className={b.panel} aria-labelledby="branch-facts">
        <h2 id="branch-facts">بيانات الفرع</h2>
        <dl className={b.facts}>{facts.map(([Icon, label, value]) => <div key={label}><dt><Icon size={15} aria-hidden="true" />{label}</dt><dd>{value}</dd></div>)}</dl>
        {details.note && <p className={b.note}>{details.note}</p>}
      </section>

      <section className={b.panel} aria-labelledby="branch-log">
        <h2 id="branch-log">سجل الفرع</h2>
        {data.events.length ? <ol className={b.timeline}>{data.events.map(event => <li key={event.id}>
          <strong>{eventLine(event)}</strong><span>{event.actor} · {dateTime(event.created_at)}</span>
        </li>)}</ol> : <p className={b.hint}>لا توجد تغييرات مسجلة</p>}
      </section>
    </div>

    <BranchAssetsPanel branchId={branch.id} branchName={branch.name} />
    <section className={t.records} aria-labelledby="branch-team">
      <header className={t.caption}><h2 id="branch-team">فريق الفرع</h2><span>{count(data.team.length)}</span></header>
      {data.team.length ? <div className={t.tableWrap}><table className={t.registerTable} style={{ minWidth: 760 }}>
        <thead><tr><th>الموظف</th><th>القسم والمسمى</th><th>الجوال</th><th>المدير المباشر</th><th>الدخول</th><th>الحالة</th></tr></thead>
        <tbody>{data.team.map(person => <tr key={person.id} className={data.canWrite ? t.row : undefined} onClick={data.canWrite ? () => onOpenEmployee(person.id) : undefined}>
          <td>{data.canWrite ? <button type="button" className={t.person} onClick={() => onOpenEmployee(person.id)}><span className={t.avatar} aria-hidden="true">{person.name.slice(0, 1)}</span><span><strong>{person.name}</strong><small dir="ltr">{person.code}</small></span></button>
            : <span className={t.person}><span className={t.avatar} aria-hidden="true">{person.name.slice(0, 1)}</span><span><strong>{person.name}</strong><small dir="ltr">{person.code}</small></span></span>}</td>
          <td><span className={t.stack}><strong>{person.department ?? "—"}</strong><small>{person.designation ?? "—"}</small></span></td>
          <td dir="ltr" className={t.phone}>{person.mobile || "—"}</td>
          <td>{person.manager || "—"}</td>
          <td>{person.login ? <span className={t.status} data-active="true"><LogIn size={12} aria-hidden="true" /> مفعّل</span> : <span className={t.status}>غير مفعّل</span>}</td>
          <td><span className={t.status} data-active={person.active}>{person.active ? "نشط" : "غير نشط"}</span></td>
        </tr>)}</tbody>
      </table></div> : <div className={s.empty}><span><UsersRound size={28} aria-hidden="true" /></span><h2>لا يوجد موظفون في هذا الفرع</h2><p>اختر هذا الفرع في ملف الموظف من «معلومات العمل» ليظهر هنا</p></div>}
    </section>
  </div>;
}
