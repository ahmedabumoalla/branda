"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BadgeCheck, Briefcase, Building2, Layers3, Network, PencilLine, Plus, Power, Search, ShieldCheck, Trash2, UsersRound } from "lucide-react";
import { AldeemDialog as Modal } from "./dialog";
import { writeErpOrganization } from "@/app/actions/erp-organization";
import { readAldeemLevelRolesAction, readAldeemOrgDirectoryAction, setAldeemLevelRoleAction } from "@/app/actions/aldeem-people";
import type { OrganizationAction, OrganizationKind } from "@/lib/erp/organization";
import type { AldeemLevelRoles, AldeemOrgDirectory, AldeemOrgUnit as OrganizationUnit } from "@/lib/aldeem/people";
import { usePageCan } from "./page-capability";
import { cachedAldeem, invalidateAldeem, peekAldeem } from "@/lib/aldeem/client-cache";
import { AldeemReportExport } from "@/components/aldeem/report-export";
import type { AldeemReport } from "@/lib/export/aldeem-report";
import s from "./people.module.css";
import f from "./form.module.css";

const SLUG = "khayal-aldeem";
const count = (value: number) => value.toLocaleString("ar-SA");

const copy: Record<OrganizationKind, { title: string; singular: string; eyebrow: string; description: string; add: string; empty: string; icon: typeof Network }> = {
  department: { title: "الأقسام الوظيفية", singular: "القسم", eyebrow: "هيكل المنشأة", description: "أقسام الديم ومديروها ومن يعمل في كل قسم، وكل قسم تضيفه هنا يظهر مباشرة في ملف الموظف", add: "إضافة قسم", empty: "ابدأ بإضافة أول قسم مثل إدارة المستودعات أو المبيعات", icon: Network },
  designation: { title: "التسلسل الوظيفي", singular: "المسمى الوظيفي", eyebrow: "المسميات والارتباط", description: "المسميات الوظيفية وارتباط كل مسمى بقسمه، وتُختار في ملف الموظف حسب القسم", add: "إضافة مسمى وظيفي", empty: "أضف المسميات مثل مسؤول المستودع أو كاشير أول", icon: Briefcase },
  type: { title: "أنواع الوظائف", singular: "نوع الوظيفة", eyebrow: "طبيعة التعاقد", description: "دوام كامل وجزئي وتعاقد وتدريب، وتُستخدم في ملفات الموظفين والتقارير", add: "إضافة نوع وظيفة", empty: "أضف أنواع الوظائف مثل دوام كامل أو دوام جزئي", icon: Layers3 },
  level: { title: "المستويات الوظيفية", singular: "المستوى الوظيفي", eyebrow: "الصلاحيات حسب المستوى", description: "اربط كل مستوى بدور من الأدوار الوظيفية، فيأخذه كل موظف في هذا المستوى لم تحدد له دورًا خاصًا", add: "إضافة مستوى", empty: "أضف المستويات مثل إداري أو مشرف أو تشغيلي", icon: ShieldCheck },
};

type Draft = { id: string | null; revision: number; name: string; abbreviation: string; description: string; active: boolean; parentId: string | null; managerIds: string[] };

export function AldeemOrgDirectory({ kind }: { kind: OrganizationKind }) {
  const text = copy[kind];
  const { can, owner } = usePageCan(({ department: "employee-departments", designation: "employee-designations", type: "employee-types", level: "employee-roles" } as Record<string, string>)[kind] ?? "employee-departments");
  const Icon = text.icon;
  const [data, setData] = useState<AldeemOrgDirectory | null>(() => peekAldeem<AldeemOrgDirectory>(`people:org:${kind}`));
  const [roles, setRoles] = useState<AldeemLevelRoles | null>(() => kind === "level" ? peekAldeem<AldeemLevelRoles>("people:level-roles") : null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<"all" | "active" | "inactive">("all");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [removing, setRemoving] = useState<OrganizationUnit | null>(null);
  const lock = useRef(false);
  const request = useRef<{ key: string; id: string } | null>(null);

  const fetchAll = useCallback(() => Promise.all([cachedAldeem(`people:org:${kind}`, () => readAldeemOrgDirectoryAction(kind)), kind === "level" ? cachedAldeem("people:level-roles", readAldeemLevelRolesAction) : Promise.resolve(null)]), [kind]);
  const apply = useCallback(([org, levelRoles]: Awaited<ReturnType<typeof fetchAll>>) => {
    if (org.ok) setData(org.data); else setError(org.message);
    if (levelRoles) { if (levelRoles.ok) setRoles(levelRoles.data); else setError(levelRoles.message); }
  }, []);
  async function load() { invalidateAldeem("people:org:", "people:level-roles", "people:register"); apply(await fetchAll()); }
  useEffect(() => { let live = true; fetchAll().then(result => { if (live) apply(result); }, () => { if (live) setError("تعذر الاتصال حدّث الصفحة"); }); return () => { live = false; }; }, [fetchAll, apply]);

  async function perform(action: OrganizationAction, done: string) {
    if (lock.current) return false;
    lock.current = true; setBusy(true); setError(""); setNotice("");
    const key = JSON.stringify(action);
    if (request.current?.key !== key) request.current = { key, id: crypto.randomUUID() };
    try {
      const result = await writeErpOrganization(action, request.current.id, SLUG);
      if (!result.ok) { setError(result.message); return false; }
      request.current = null;
      setNotice(done);
      await load();
      return true;
    } catch { setError("تعذر الاتصال حاول مجددًا"); return false; }
    finally { lock.current = false; setBusy(false); }
  }

  async function linkRole(levelId: string, roleId: string) {
    setBusy(true); setError(""); setNotice("");
    try {
      const result = await setAldeemLevelRoleAction(levelId, roleId || null);
      if (!result.ok) { setError(result.message); return; }
      invalidateAldeem("people:level-roles");
      setRoles(result.data);
      setNotice(roleId ? "تم ربط المستوى بالدور وتحدثت صلاحيات موظفيه" : "تم فك ربط المستوى بالدور");
    } catch { setError("تعذر الاتصال حاول مجددًا"); }
    finally { setBusy(false); }
  }
  async function retry() {
    setError("");
    try { await load(); } catch { setError("تعذر الاتصال حدّث الصفحة"); }
  }

  const units = useMemo(() => data?.units ?? [], [data]);
  const departmentName = (id: string | null) => data?.departments.find(unit => unit.id === id)?.name;
  const managerNames = (unit: OrganizationUnit) => unit.heads.map(name => name.trim()).filter(Boolean);
  const visible = units.filter(unit => (filter === "all" || (filter === "active") === unit.active)
    && (!query.trim() || `${unit.name} ${unit.abbreviation} ${unit.description}`.toLowerCase().includes(query.trim().toLowerCase())));
  const linked = units.reduce((sum, unit) => sum + unit.members, 0);

  const open = (unit?: OrganizationUnit) => setDraft(unit
    ? { id: unit.id, revision: unit.revision, name: unit.name, abbreviation: unit.abbreviation, description: unit.description, active: unit.active, parentId: unit.parent_id, managerIds: unit.manager_ids }
    : { id: null, revision: 0, name: "", abbreviation: "", description: "", active: true, parentId: null, managerIds: [] });

  return <div className={s.page} dir="rtl">
    <header className={s.hero}>
      <div className={s.heroText}>
        <span className={s.eyebrow}><Icon size={16} aria-hidden="true" />{text.eyebrow}</span>
        <h1>{text.title}</h1>
        <p>{text.description}</p>
      </div>
      {data?.canWrite && can("create") && <div className={s.heroActions}><button type="button" className={s.heroButton} disabled={busy} onClick={() => open()}><Plus size={18} aria-hidden="true" />{text.add}</button></div>}
    </header>

    <section className={s.stats} aria-label="ملخص">
      <article className={s.stat}><span><Icon size={21} aria-hidden="true" /></span><div><strong>{count(units.length)}</strong><small>إجمالي {text.title}</small></div></article>
      <article className={s.stat}><span><BadgeCheck size={21} aria-hidden="true" /></span><div><strong>{count(units.filter(unit => unit.active).length)}</strong><small>نشط ومتاح للاختيار</small></div></article>
      <article className={s.stat}><span><UsersRound size={21} aria-hidden="true" /></span><div><strong>{count(linked)}</strong><small>موظف مرتبط</small></div></article>
      {kind === "level" && <article className={s.stat}><span><ShieldCheck size={21} aria-hidden="true" /></span><div><strong>{count(Object.keys(roles?.links ?? {}).length)}</strong><small>مستوى مربوط بدور</small></div></article>}
    </section>

    <div className={s.toolbar}>
      <label className={s.search}><Search size={18} aria-hidden="true" /><input type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder={`ابحث في ${text.title}`} aria-label={`ابحث في ${text.title}`} /></label>
      <div className={s.filters} role="group" aria-label="الحالة">{([["all", "الكل"], ["active", "النشط"], ["inactive", "المعطل"]] as const).map(([id, label]) =>
        <button key={id} type="button" aria-pressed={filter === id} onClick={() => setFilter(id)}>{label}</button>)}</div>
      <AldeemReportExport end disabled={!visible.length} build={(): AldeemReport => ({
        title: text.title,
        filters: [filter !== "all" ? `الحالة: ${filter === "active" ? "النشط" : "المعطل"}` : null, query.trim() ? `البحث: ${query.trim()}` : null],
        columns: ["الاسم", "الاختصار", ...(kind === "designation" || kind === "department" ? [kind === "designation" ? "القسم" : "يتبع القسم"] : []), ...(kind === "department" ? ["المعتمد النهائي"] : []), "الوصف", { label: "الموظفون المرتبطون", kind: "number", total: true }, "الحالة"],
        rows: visible.map(unit => [unit.name, unit.abbreviation || null, ...(kind === "designation" || kind === "department" ? [unit.parent_id ? departmentName(unit.parent_id) ?? null : null] : []), ...(kind === "department" ? [managerNames(unit).join("، ") || null] : []), unit.description || null, unit.members, unit.active ? "نشط" : "معطل"]),
      })} />
    </div>
    {notice && <p className={s.notice} role="status">{notice}</p>}
    {error && <p className={s.error} role="alert">{error}{!data && <button type="button" className={s.retry} onClick={() => void retry()}>إعادة المحاولة</button>}</p>}

    {!data && !error ? <div className={s.grid} aria-busy="true">{[0, 1, 2].map(index => <div key={index} className={s.skeleton} />)}</div>
      : visible.length ? <div className={s.grid}>{visible.map(unit => {
        const managers = managerNames(unit);
        return <article key={unit.id} className={s.card} data-inactive={!unit.active}>
          <div className={s.cardHead}>
            <span className={s.badgeIcon} aria-hidden="true">{unit.name.slice(0, 1)}</span>
            <div className={s.cardTitle}><h3>{unit.name}</h3>{unit.description ? <p>{unit.description}</p> : kind === "designation" && unit.parent_id ? <p>يتبع {departmentName(unit.parent_id)}</p> : null}</div>
          </div>
          <div className={s.chips}>
            <span className={s.chip} data-tone={unit.active ? "green" : "muted"}>{unit.active ? "نشط" : "معطل"}</span>
            {unit.abbreviation && <span className={s.chip}>{unit.abbreviation}</span>}
            {kind === "designation" && unit.parent_id && <span className={s.chip} data-tone="gold"><Building2 size={12} aria-hidden="true" />{departmentName(unit.parent_id)}</span>}
            {kind === "department" && unit.parent_id && <span className={s.chip} data-tone="gold">ضمن {departmentName(unit.parent_id)}</span>}
          </div>
          {kind === "department" && <dl className={s.meta}><div><dt>المعتمد النهائي</dt><dd>{managers.length ? managers.join("، ") : "لم يحدد بعد"}</dd></div></dl>}
          {kind === "level" && roles && <label className={s.roleSelect}>الدور المرتبط بهذا المستوى
            <select value={roles.links[unit.id] ?? ""} disabled={busy || !data?.canWrite || !owner} onChange={event => void linkRole(unit.id, event.target.value)}>
              <option value="">بدون دور</option>
              {roles.roles.filter(role => role.active || role.id === roles.links[unit.id]).map(role => <option key={role.id} value={role.id}>{role.name}</option>)}
            </select>
            {!roles.roles.length && <small>أنشئ دورًا من تبويب الأدوار الوظيفية أولًا</small>}
          </label>}
          <div className={s.people}>
            {unit.members ? <><div className={s.avatars} aria-hidden="true">{unit.names.map((name, index) => <span key={index}>{name.slice(0, 1)}</span>)}</div>
              <small>{unit.members === 1 ? unit.names[0] : `${unit.names[0]} و${count(unit.members - 1)} آخرون`}</small></> : <small>لا يوجد موظفون مرتبطون</small>}
          </div>
          {data?.canWrite && (can("update") || can("delete")) && <div className={s.cardActions}>
            {can("update") && <><button type="button" className={s.action} disabled={busy} onClick={() => open(unit)}><PencilLine size={15} aria-hidden="true" />تعديل</button>
            <button type="button" className={s.action} disabled={busy} onClick={() => void perform({ action: "status", data: { id: unit.id, revision: unit.revision, active: !unit.active } }, unit.active ? "تم التعطيل" : "تم التفعيل")}><Power size={15} aria-hidden="true" />{unit.active ? "تعطيل" : "تفعيل"}</button>
            </>}{can("delete") && <button type="button" className={s.action} data-tone="danger" disabled={busy || unit.members > 0} title={unit.members ? "انقل الموظفين المرتبطين أولًا" : undefined} onClick={() => setRemoving(unit)}><Trash2 size={15} aria-hidden="true" />حذف</button>}
          </div>}
        </article>;
      })}</div>
      : data && <div className={s.empty}><span><Icon size={28} aria-hidden="true" /></span><h2>{units.length ? "لا توجد نتائج مطابقة" : `لا توجد ${text.title} بعد`}</h2><p>{units.length ? "غيّر كلمة البحث أو الحالة" : text.empty}</p>
        {!units.length && data.canWrite && can("create") && <button type="button" className={s.primary} onClick={() => open()}><Plus size={17} aria-hidden="true" />{text.add}</button>}</div>}

    <Modal open={!!draft} title={draft?.id ? `تعديل ${text.singular}` : text.add} onClose={() => { if (!busy) setDraft(null); }} size="md">
      {draft && data && <form className={s.form} noValidate onSubmit={async event => {
        event.preventDefault();
        if (!draft.name.trim()) { setError(`اكتب اسم ${text.singular}`); event.currentTarget.querySelector<HTMLInputElement>("input")?.focus(); return; }
        if (await perform({ action: "save", data: { ...draft, kind, name: draft.name.trim() } }, draft.id ? "تم حفظ التعديلات" : `تمت إضافة ${text.singular}`)) setDraft(null);
      }}>
        {error && <p className={s.error} role="alert">{error}</p>}
        <div className={f.grid}>
          <label className={`${f.field} ${kind === "department" ? "" : f.wide}`}><span className={f.label}>الاسم<em data-required="true">مطلوب</em></span><input required aria-required="true" maxLength={150} value={draft.name} onChange={event => setDraft({ ...draft, name: event.target.value })} autoFocus /></label>
          {kind === "department" && <label className={f.field}>الاختصار<input maxLength={30} value={draft.abbreviation} onChange={event => setDraft({ ...draft, abbreviation: event.target.value })} /></label>}
          {(kind === "department" || kind === "designation") && <label className={`${f.field} ${f.wide}`}>{kind === "department" ? "القسم الأعلى" : "القسم الذي يتبعه"}
            <select value={draft.parentId ?? ""} onChange={event => setDraft({ ...draft, parentId: event.target.value || null })}>
              <option value="">{kind === "department" ? "قسم رئيسي" : "متاح لكل الأقسام"}</option>
              {data.departments.filter(unit => unit.id !== draft.id && (unit.active || unit.id === draft.parentId)).map(unit => <option key={unit.id} value={unit.id}>{unit.name}</option>)}
            </select></label>}
          <label className={`${f.field} ${f.wide}`}>الوصف<textarea maxLength={10000} value={draft.description} onChange={event => setDraft({ ...draft, description: event.target.value })} /></label>
          {kind === "department" && data.staff.length > 0 && <div className={`${f.field} ${f.wide}`}>مديرو القسم<small>من يملك حساب دخول في فريق الديم، والموظف بلا مدير مباشر في القسم يُعد معتمدًا نهائيًا لقسمه</small>
            <div className={s.checks}>{data.staff.map(person => <label key={person.id} className={s.check}><input type="checkbox" checked={draft.managerIds.includes(person.id)}
              onChange={event => setDraft({ ...draft, managerIds: event.target.checked ? [...draft.managerIds, person.id] : draft.managerIds.filter(id => id !== person.id) })} />{person.name}</label>)}</div></div>}
          <label className={s.check}><input type="checkbox" checked={draft.active} onChange={event => setDraft({ ...draft, active: event.target.checked })} />نشط ومتاح للاختيار في ملفات الموظفين</label>
        </div>
        <div className={s.formActions}><button className={s.primary} disabled={busy}>{busy ? "جار الحفظ" : "حفظ"}</button><button type="button" className={s.secondary} disabled={busy} onClick={() => setDraft(null)}>إلغاء</button></div>
      </form>}
    </Modal>

    <Modal open={!!removing} title={`حذف ${text.singular}`} onClose={() => { if (!busy) setRemoving(null); }} size="md">
      {removing && <div className={s.form}><p className={s.hint}>سيُحذف «{removing.name}» نهائيًا ولن يظهر في ملفات الموظفين</p>{error && <p className={s.error} role="alert">{error}</p>}
        <div className={s.formActions}><button type="button" className={s.danger} disabled={busy} onClick={async () => { if (await perform({ action: "delete", data: { id: removing.id, revision: removing.revision } }, "تم الحذف")) setRemoving(null); }}><Trash2 size={16} aria-hidden="true" />{busy ? "جار الحذف" : "تأكيد الحذف"}</button>
          <button type="button" className={s.secondary} disabled={busy} onClick={() => setRemoving(null)}>إلغاء</button></div></div>}
    </Modal>
  </div>;
}
