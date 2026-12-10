"use client";

import { useEffect, useRef, useState } from "react";
import { BadgeCheck, Crown, PencilLine, Plus, Power, Search, Store, Trash2, UsersRound } from "lucide-react";
import { AldeemDialog as Modal } from "./dialog";
import { AldeemBranchForm } from "./branch-form";
import { actBranches } from "@/app/actions/erp-branches";
import { readAldeemBranchDirectoryAction, setAldeemBranchManagerAction } from "@/app/actions/aldeem-people";
import type { AldeemBranchDirectory } from "@/lib/aldeem/people";
import { branchEditorValue, type BranchCommand, type BranchInput, type BranchRecord } from "@/lib/erp/branches";
import { usePageCan } from "./page-capability";
import { cachedAldeem, invalidateAldeem, peekAldeem } from "@/lib/aldeem/client-cache";
import { AldeemReportExport } from "@/components/aldeem/report-export";
import s from "./people.module.css";
import t from "@/components/erp/hr/employee-register.module.css";
import { AldeemBranchPage } from "./branch-page";
import { writeAldeemLocation } from "@/lib/aldeem/location";

const SLUG = "khayal-aldeem";
const count = (value: number) => value.toLocaleString("ar-SA");
const staffLabel = (value: number) => value === 1 ? "موظف واحد" : value === 2 ? "موظفان" : value <= 10 ? `${count(value)} موظفين` : `${count(value)} موظفًا`;

/** «إدارة الفروع»: every branch of the account, who works there, and adding or editing a branch in place */
export function AldeemBranchDirectory() {
  const { can } = usePageCan("branch-management");
  const [data, setData] = useState<AldeemBranchDirectory | null>(() => peekAldeem<AldeemBranchDirectory>("people:branches"));
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [query, setQuery] = useState("");
  const [draft, setDraft] = useState<BranchInput | null>(null);
  const [removing, setRemoving] = useState<BranchRecord | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  const lock = useRef(false);
  const request = useRef<{ key: string; id: string } | null>(null);

  const apply = (result: Awaited<ReturnType<typeof readAldeemBranchDirectoryAction>>) => { if (result.ok) setData(result.data); else setError(result.message); };
  async function load() { invalidateAldeem("people:branch"); apply(await cachedAldeem("people:branches", readAldeemBranchDirectoryAction)); }
  useEffect(() => { let live = true; cachedAldeem("people:branches", readAldeemBranchDirectoryAction).then(result => { if (live) apply(result); }, () => { if (live) setError("تعذر الاتصال حدّث الصفحة"); }); return () => { live = false; }; }, []);

  async function perform(command: BranchCommand, done: string) {
    if (lock.current) return false;
    lock.current = true; setBusy(true); setError(""); setNotice("");
    const key = JSON.stringify(command);
    if (request.current?.key !== key) request.current = { key, id: crypto.randomUUID() };
    try {
      const result = await actBranches(SLUG, command, request.current.id);
      if (!result.ok) { setError(result.message); return false; }
      request.current = null; setNotice(done); setVersion(value => value + 1); await load(); return true;
    } catch { setError("تعذر الاتصال حاول مجددًا"); return false; }
    finally { lock.current = false; setBusy(false); }
  }

  const branches = data?.branches ?? [];
  const team = (branch: BranchRecord) => data?.team[branch.id] ?? { count: 0, names: [] };
  const visible = branches.filter(branch => !query.trim() || `${branch.name} ${branch.city ?? ""} ${branch.address ?? ""} ${branch.details.code ?? ""}`.toLowerCase().includes(query.trim().toLowerCase()));
  const staffed = Object.values(data?.team ?? {}).reduce((sum, row) => sum + row.count, 0);

  const dialogs = <>
    {draft && <AldeemBranchForm key={draft.id} initial={draft} editing={branches.some(branch => branch.id === draft.id)} busy={busy} error={error}
      staff={data?.staff} manager={branches.find(branch => branch.id === draft.id)?.manager?.id ?? null}
      onClose={() => setDraft(null)}
      onSave={async (value, managerId) => {
        const editing = branches.some(branch => branch.id === value.id);
        const before = branches.find(branch => branch.id === value.id)?.manager?.id ?? null;
        if (!await perform({ action: "save", payload: value }, editing ? "تم حفظ بيانات الفرع" : "تمت إضافة الفرع")) return;
        // The manager is saved after the branch exists; a failure keeps the form open with its message
        if (data?.staff && managerId !== before) {
          setBusy(true);
          const result = await setAldeemBranchManagerAction(value.id, managerId).catch(() => ({ ok: false as const, message: "تعذر حفظ مدير الفرع حاول مجددًا" }));
          setBusy(false);
          if (!result.ok) { setError(result.message); await load(); return; }
          setNotice(managerId ? "تم حفظ بيانات الفرع ومديره" : "تم حفظ بيانات الفرع وإزالة مديره"); setVersion(current => current + 1); await load();
        }
        setDraft(null);
      }} />}

    <Modal open={!!removing} title="حذف الفرع" onClose={() => { if (!busy) setRemoving(null); }} size="md">
      {removing && <div className={s.form}><p className={s.hint}>سيُحذف فرع «{removing.name}» ولن يظهر في ملفات الموظفين ونقاط البيع</p>{error && <p className={s.error} role="alert">{error}</p>}
        <div className={s.formActions}><button type="button" className={s.danger} disabled={busy} onClick={async () => { if (await perform({ action: "delete", payload: { id: removing.id, revision: removing.erp_revision } }, "تم حذف الفرع")) setRemoving(null); }}><Trash2 size={16} aria-hidden="true" />{busy ? "جار الحذف" : "تأكيد الحذف"}</button>
          <button type="button" className={s.secondary} disabled={busy} onClick={() => setRemoving(null)}>إلغاء</button></div></div>}
    </Modal>
  </>;
  if (openId) return <><AldeemBranchPage id={openId} version={version} busy={busy} onBack={() => setOpenId(null)}
    onEdit={branch => setDraft(branchEditorValue(branch))}
    onToggle={branch => void perform({ action: "save", payload: { ...branchEditorValue(branch), active: !branch.active } }, branch.active ? "تم تعطيل الفرع" : "تم تفعيل الفرع")}
    onOpenEmployee={employeeId => { writeAldeemLocation("section", "employee-management"); writeAldeemLocation("route", `/dashboard/system/employees/${employeeId}`); }} />
    {notice && <div className={s.page} style={{ paddingTop: 0 }}><p className={s.notice} role="status">{notice}</p></div>}{dialogs}</>;
  return <div className={s.page} dir="rtl">
    <header className={s.hero}>
      <div className={s.heroText}>
        <span className={s.eyebrow}><Store size={16} aria-hidden="true" />شبكة فروع الديم</span>
        <h1>إدارة الفروع</h1>
        <p>كل فروع المنشأة بعناوينها وأرقامها ومن يعمل فيها، والفرع الذي تضيفه هنا يظهر فورًا في ملف الموظف ونقاط البيع</p>
      </div>
      {data?.canWrite && can("create") && <div className={s.heroActions}><button type="button" className={s.heroButton} disabled={busy} onClick={() => setDraft(branchEditorValue())}><Plus size={18} aria-hidden="true" />إضافة فرع</button></div>}
    </header>

    <section className={s.stats} aria-label="ملخص الفروع">
      <article className={s.stat}><span><Store size={21} aria-hidden="true" /></span><div><strong>{count(branches.length)}</strong><small>إجمالي الفروع</small></div></article>
      <article className={s.stat}><span><BadgeCheck size={21} aria-hidden="true" /></span><div><strong>{count(branches.filter(branch => branch.active).length)}</strong><small>فرع نشط</small></div></article>
      <article className={s.stat}><span><UsersRound size={21} aria-hidden="true" /></span><div><strong>{count(staffed)}</strong><small>موظف موزع على الفروع</small></div></article>
    </section>

    <div className={s.toolbar}>
      <label className={s.search}><Search size={18} aria-hidden="true" /><input type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder="ابحث باسم الفرع أو المدينة أو الكود" aria-label="ابحث في الفروع" /></label>
      <AldeemReportExport end disabled={!visible.length} build={() => ({
        title: "فروع المنشأة", filters: [query.trim() ? `البحث: ${query.trim()}` : null],
        columns: ["الفرع", "الكود", "مدير الفرع", "المدينة", "العنوان", "الهاتف", { label: "الموظفون", kind: "number", total: true }, "الحالة", "الفرع الرئيسي"],
        rows: visible.map(branch => [branch.name, branch.details.code || null, branch.manager?.name || null, branch.city || null, branch.address || null, branch.phone || null, team(branch).count, branch.active ? "نشط" : "معطل", branch.is_primary ? "نعم" : "لا"]),
      })} />
    </div>
    {notice && <p className={s.notice} role="status">{notice}</p>}
    {error && <p className={s.error} role="alert">{error}{!data && <button type="button" className={s.retry} onClick={() => { setError(""); void load().catch(() => setError("تعذر الاتصال حدّث الصفحة")); }}>إعادة المحاولة</button>}</p>}

    {!data && !error ? <div className={s.skeleton} style={{ height: 220 }} role="status" aria-label="جار تجهيز الفروع" aria-busy="true" />
      : visible.length ? <section className={t.records}>
        <header className={t.caption}><h2>فروع المنشأة</h2><span aria-label="عدد الفروع">{count(visible.length)}</span></header>
        <div className={t.tableWrap}><table className={t.registerTable}>
          <thead><tr><th>الفرع</th><th>المدينة</th><th>العنوان</th><th>الهاتف</th><th>الموظفون</th><th>الحالة</th><th><span className={t.srOnly}>إجراءات</span></th></tr></thead>
          <tbody>{visible.map(branch => {
            const people = team(branch);
            return <tr key={branch.id} className={t.row} onClick={event => { if (!(event.target as Element).closest("button,a")) setOpenId(branch.id); }}>
              <td><button type="button" className={t.person} onClick={() => setOpenId(branch.id)}><span className={t.avatar} aria-hidden="true"><Store size={17} /></span>
                <span><strong>{branch.name}</strong>{branch.details.code ? <small dir="ltr">{branch.details.code}</small> : null}{branch.manager ? <small>المدير: {branch.manager.name}</small> : null}</span></button></td>
              <td>{branch.city || "—"}</td>
              <td>{branch.address || "—"}</td>
              <td dir="ltr" className={t.phone}>{branch.phone || "—"}</td>
              <td>{people.count ? <span className={s.team}><span className={s.avatars} aria-hidden="true">{people.names.slice(0, 3).map((name, index) => <span key={index}>{name.trim().slice(0, 1)}</span>)}{people.count > 3 && <span>+{count(people.count - 3)}</span>}</span>
                <span><strong>{staffLabel(people.count)}</strong><small title={people.names.join("، ")}>{people.names.map(name => name.trim()).slice(0, 2).join("، ")}{people.count > 2 ? " وغيرهم" : ""}</small></span></span>
                : <span className={s.teamEmpty}>لا يوجد موظفون</span>}</td>
              <td><span className={s.chips}><span className={t.status} data-active={branch.active}>{branch.active ? "نشط" : "معطل"}</span>{branch.is_primary && <span className={s.chip} data-tone="gold"><Crown size={12} aria-hidden="true" />رئيسي</span>}</span></td>
              <td>{data?.canWrite && <div className={t.rowActions}>
                {can("update") && <button type="button" className={s.action} disabled={busy} onClick={() => setDraft(branchEditorValue(branch))}><PencilLine size={15} aria-hidden="true" />تعديل</button>}
                {!branch.is_primary && can("update") && <button type="button" className={s.action} disabled={busy} onClick={() => void perform({ action: "save", payload: { ...branchEditorValue(branch), active: !branch.active } }, branch.active ? "تم تعطيل الفرع" : "تم تفعيل الفرع")}><Power size={15} aria-hidden="true" />{branch.active ? "تعطيل" : "تفعيل"}</button>}
                {!branch.is_primary && can("delete") && <button type="button" className={s.action} data-tone="danger" disabled={busy || people.count > 0} title={people.count ? "انقل موظفي الفرع أولًا" : undefined} onClick={() => setRemoving(branch)}><Trash2 size={15} aria-hidden="true" />حذف</button>}
              </div>}</td>
            </tr>;
          })}</tbody>
        </table></div>
      </section>
      : data && <div className={s.empty}><span><Store size={28} aria-hidden="true" /></span><h2>{branches.length ? "لا توجد نتائج مطابقة" : "لا توجد فروع بعد"}</h2><p>{branches.length ? "غيّر كلمة البحث" : "أضف أول فرع للمنشأة ليظهر في ملفات الموظفين ونقاط البيع"}</p>
        {!branches.length && data.canWrite && can("create") && <button type="button" className={s.primary} onClick={() => setDraft(branchEditorValue())}><Plus size={17} aria-hidden="true" />إضافة فرع</button>}</div>}

    {dialogs}
  </div>;
}
