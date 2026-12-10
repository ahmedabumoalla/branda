"use client";

import { useEffect, useRef, useState } from "react";
import { BadgeCheck, Copy, KeyRound, PencilLine, Plus, Power, Search, ShieldCheck, Trash2, UsersRound } from "lucide-react";
import { AldeemDialog } from "./dialog";
import { PageActionsEditor } from "./page-actions-editor";
import { deleteAldeemJobRoleAction, readAldeemJobRolesAction, saveAldeemJobRoleAction } from "@/app/actions/aldeem-people";
import { ALDEEM_PORTAL_ROLES, portalRoleTitle, type AldeemPortalRole } from "@/lib/aldeem/people";
import { actionsOf, type PageActions } from "@/lib/aldeem/page-permissions";
import type { JobRole } from "@/lib/aldeem/job-roles";
import { cachedAldeem, invalidateAldeem, peekAldeem } from "@/lib/aldeem/client-cache";
import { AldeemReportExport } from "@/components/aldeem/report-export";
import s from "./people.module.css";
import f from "./form.module.css";

const count = (value: number) => value.toLocaleString("ar-SA");
type Draft = { id?: string; revision?: number; name: string; description: string; portalRole: AldeemPortalRole; active: boolean; actions: PageActions };
type Can = { create: boolean; update: boolean; delete: boolean; owner: boolean; myRole?: AldeemPortalRole | null };
/** The finance roles the viewer may put on a role, as the database allows: the owner and a manager any, anyone else
 *  «عرض ومتابعة» or his own finance role; an edited role keeps showing its saved one, which may stay unchanged */
const portalChoices = (can: Can | undefined, keep?: AldeemPortalRole) => ALDEEM_PORTAL_ROLES.filter(item =>
  !can || can.owner || can.myRole === "manager" || item.id === "auditor" || item.id === can.myRole || item.id === keep);
const portalFor = (can: Can | undefined, role: AldeemPortalRole) => portalChoices(can).some(item => item.id === role) ? role : "auditor";
const buttonsOf = (actions: PageActions) => Object.entries(actions).reduce((sum, [id, list]) => sum + list.filter(action => action !== "view" && actionsOf(id).includes(action)).length, 0);

/** «الأدوار الوظيفية»: named sets of pages and buttons; linking an employee to a role gives them its buttons, and editing the
 *  role updates every linked employee. Anyone with this page\'s ticks may manage roles, but only with buttons they hold */
export function AldeemJobRoles() {
  const [data, setData] = useState<{ roles: JobRole[]; can: Can } | null>(() => peekAldeem<{ roles: JobRole[]; can: Can }>("people:job-roles"));
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [removing, setRemoving] = useState<JobRole | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);
  const [version, setVersion] = useState(0);
  const lock = useRef(false);

  useEffect(() => {
    let live = true;
    cachedAldeem("people:job-roles", readAldeemJobRolesAction).then(result => { if (live) { if (result.ok) setData(result.data); else setError(result.message); } }, () => { if (live) setError("تعذر الاتصال"); });
    return () => { live = false; };
  }, [version]);

  const roles = (data?.roles ?? []).filter(role => !query.trim() || role.name.includes(query.trim()) || role.description.includes(query.trim()));
  const linked = (data?.roles ?? []).reduce((sum, role) => sum + role.employees, 0);

  async function save() {
    if (!draft || lock.current) return;
    lock.current = true; setBusy(true); setMessage(null);
    try {
      const result = await saveAldeemJobRoleAction({ ...draft, name: draft.name.trim(), description: draft.description.trim() });
      if (!result.ok) { setMessage({ text: result.message, error: true }); return; }
      setDraft(null); invalidateAldeem("people:job-roles"); setVersion(value => value + 1);
      setMessage({ text: "تم حفظ الدور وتحدثت صلاحيات الموظفين المرتبطين به", error: false });
    } catch { setMessage({ text: "تعذر الاتصال حاول مجددًا", error: true }); }
    finally { lock.current = false; setBusy(false); }
  }
  async function toggle(role: JobRole) {
    if (lock.current) return;
    lock.current = true; setBusy(true); setMessage(null);
    try {
      const result = await saveAldeemJobRoleAction({ id: role.id, revision: role.revision, name: role.name, description: role.description, portalRole: role.portalRole, active: !role.active, actions: role.actions });
      if (!result.ok) setMessage({ text: result.message, error: true }); else { invalidateAldeem("people:job-roles"); setVersion(value => value + 1); }
    } catch { setMessage({ text: "تعذر الاتصال حاول مجددًا", error: true }); }
    finally { lock.current = false; setBusy(false); }
  }
  async function remove() {
    if (!removing || lock.current) return;
    lock.current = true; setBusy(true); setMessage(null);
    try {
      const result = await deleteAldeemJobRoleAction(removing.id, removing.revision);
      if (!result.ok) { setMessage({ text: result.message, error: true }); return; }
      setRemoving(null); invalidateAldeem("people:job-roles"); setVersion(value => value + 1);
    } catch { setMessage({ text: "تعذر الاتصال حاول مجددًا", error: true }); }
    finally { lock.current = false; setBusy(false); }
  }

  return <div className={s.page} dir="rtl">
    <header className={s.hero}>
      <div className={s.heroText}>
        <span className={s.eyebrow}><KeyRound size={16} aria-hidden="true" />الموظفين</span>
        <h1>الأدوار الوظيفية</h1>
        <p>كل دور مجموعة صفحات وأزرار جاهزة، تربط الموظف بدوره من نافذة صلاحياته فتُفتح له أزراره، وأي تعديل على الدور يصل لكل موظفيه فورًا</p>
      </div>
      {data?.can.create && <div className={s.heroActions}><button type="button" className={s.heroButton} disabled={busy}
        onClick={() => setDraft({ name: "", description: "", portalRole: "auditor", active: true, actions: {} })}><Plus size={18} aria-hidden="true" />دور جديد</button></div>}
    </header>

    <section className={s.stats} aria-label="ملخص الأدوار">
      <article className={s.stat}><span><KeyRound size={21} aria-hidden="true" /></span><div><strong>{data ? count(data.roles.length) : "—"}</strong><small>دور وظيفي</small></div></article>
      <article className={s.stat}><span><BadgeCheck size={21} aria-hidden="true" /></span><div><strong>{data ? count(data.roles.filter(role => role.active).length) : "—"}</strong><small>دور فعّال</small></div></article>
      <article className={s.stat}><span><UsersRound size={21} aria-hidden="true" /></span><div><strong>{data ? count(linked) : "—"}</strong><small>موظف مرتبط بدور</small></div></article>
    </section>

    <div className={s.toolbar}><label className={s.search}><Search size={18} aria-hidden="true" /><input type="search" value={query} placeholder="ابحث باسم الدور أو وصفه" aria-label="بحث في الأدوار" onChange={event => setQuery(event.target.value)} /></label>
      <AldeemReportExport end disabled={!roles.length} build={() => ({
        title: "الأدوار الوظيفية", filters: [query.trim() ? `البحث: ${query.trim()}` : null],
        columns: ["الدور", "الوصف", "نوع الدخول", { label: "الصفحات", kind: "number" }, { label: "الأزرار", kind: "number" }, { label: "الموظفون", kind: "number", total: true }, "الحالة"],
        rows: roles.map(role => [role.name, role.description || null, portalRoleTitle(role.portalRole), Object.keys(role.actions).length, buttonsOf(role.actions), role.employees, role.active ? "فعّال" : "معطل"]),
      })} /></div>
    {error && <p className={s.error} role="alert">{error}{!data && <button type="button" className={s.retry} onClick={() => { setError(""); invalidateAldeem("people:job-roles"); setVersion(value => value + 1); }}>إعادة المحاولة</button>}</p>}
    {message && !draft && !removing && <p className={message.error ? s.error : s.notice} role={message.error ? "alert" : "status"}>{message.text}</p>}

    {!data && !error ? <div className={s.skeleton} role="status" aria-label="جار تحميل الأدوار" aria-busy="true" />
      : roles.length ? <div className={s.grid}>{roles.map(role => {
        const pages = Object.keys(role.actions).length, buttons = buttonsOf(role.actions);
        return <article key={role.id} className={s.card} data-inactive={!role.active || undefined}>
          <div className={s.cardHead}><span className={s.badgeIcon} aria-hidden="true">{role.name.slice(0, 1)}</span>
            <div className={s.cardTitle}><h3>{role.name}</h3><p>{role.description || "بدون وصف"}</p></div></div>
          <div className={s.chips}>
            <span className={s.chip}><ShieldCheck size={12} aria-hidden="true" />{portalRoleTitle(role.portalRole)}</span>
            <span className={s.chip}>{count(pages)} صفحة</span><span className={s.chip}>{count(buttons)} زر</span>
            <span className={s.chip} data-tone={role.employees ? "green" : "muted"}><UsersRound size={12} aria-hidden="true" />{count(role.employees)} موظف</span>
            {!role.active && <span className={s.chip} data-tone="muted">معطل</span>}
          </div>
          {(data?.can.update || data?.can.create || data?.can.delete) && <div className={s.cardActions}>
            {data?.can.update && <button type="button" className={s.action} disabled={busy} onClick={() => setDraft({ id: role.id, revision: role.revision, name: role.name, description: role.description, portalRole: role.portalRole, active: role.active, actions: role.actions })}><PencilLine size={15} aria-hidden="true" />تعديل</button>}
            {data?.can.create && <button type="button" className={s.action} disabled={busy} onClick={() => setDraft({ name: `${role.name} نسخة`, description: role.description, portalRole: portalFor(data?.can, role.portalRole), active: true, actions: role.actions })}><Copy size={15} aria-hidden="true" />نسخ</button>}
            {data?.can.update && <button type="button" className={s.action} disabled={busy} onClick={() => void toggle(role)}><Power size={15} aria-hidden="true" />{role.active ? "تعطيل" : "تفعيل"}</button>}
            {data?.can.delete && <button type="button" className={s.action} data-tone="danger" disabled={busy || role.employees > 0} title={role.employees ? "انقل موظفي الدور أولًا أو عطّله" : undefined} onClick={() => setRemoving(role)}><Trash2 size={15} aria-hidden="true" />حذف</button>}
          </div>}
        </article>;
      })}</div>
      : data && <div className={s.empty}><span><KeyRound size={28} aria-hidden="true" /></span><h2>{data.roles.length ? "لا توجد نتائج مطابقة" : "لا توجد أدوار بعد"}</h2><p>{data.roles.length ? "غيّر كلمة البحث" : "أضف دورًا وحدد صفحاته وأزراره"}</p></div>}

    {draft && <AldeemDialog open title={draft.id ? `تعديل ${draft.name}` : "دور وظيفي جديد"} subtitle="الصفحات والأزرار التي يحصل عليها كل موظف مرتبط بالدور" icon={<KeyRound size={20} />} size="xl"
      onClose={() => { if (!busy) setDraft(null); }}
      footer={<div className={s.formActions}>
        <button type="button" className={s.secondary} disabled={busy} onClick={() => setDraft(null)}>إلغاء</button>
        <button type="button" className={s.primary} disabled={busy || !draft.name.trim()} onClick={() => void save()}>{busy ? "جار الحفظ" : "حفظ الدور"}</button>
      </div>}>
      <div className={f.form}>
        {message?.error && <p className={s.error} role="alert">{message.text}</p>}
        <div className={f.grid}>
          <label className={f.field}><span className={f.label}>اسم الدور<em data-required="true">مطلوب</em></span><input value={draft.name} aria-required="true" maxLength={80} onChange={event => setDraft({ ...draft, name: event.target.value })} placeholder="مثل كاشير الفرع" /></label>
          <label className={f.field}><span className={f.label}>دوره في المالية</span>
            <select value={draft.portalRole} onChange={event => setDraft({ ...draft, portalRole: event.target.value as AldeemPortalRole })}>{portalChoices(data?.can, data?.roles.find(role => role.id === draft.id)?.portalRole).map(item => <option key={item.id} value={item.id}>{item.title}</option>)}</select></label>
          <label className={`${f.field} ${f.wide}`}><span className={f.label}>الوصف<em>اختياري</em></span><input value={draft.description} maxLength={300} onChange={event => setDraft({ ...draft, description: event.target.value })} placeholder="ما الذي يعمله صاحب هذا الدور" /></label>
        </div>
        <PageActionsEditor value={draft.actions} onChange={actions => setDraft({ ...draft, actions })} disabled={busy} />
      </div>
    </AldeemDialog>}

    {removing && <AldeemDialog open title={`حذف ${removing.name}`} icon={<Trash2 size={20} />} size="md" onClose={() => { if (!busy) setRemoving(null); }}
      footer={<div className={s.formActions}><button type="button" className={s.secondary} disabled={busy} onClick={() => setRemoving(null)}>تراجع</button>
        <button type="button" className={s.danger} disabled={busy} onClick={() => void remove()}><Trash2 size={16} aria-hidden="true" />{busy ? "جار الحذف" : "تأكيد الحذف"}</button></div>}>
      <div className={s.deleteBody}>
        <p className={s.hint}>يُحذف الدور نهائيًا ولا يؤثر على أي موظف لأنه غير مرتبط بأحد</p>
        {message?.error && <p className={s.error} role="alert">{message.text}</p>}
      </div>
    </AldeemDialog>}
  </div>;
}
