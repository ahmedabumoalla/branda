"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { BellRing, CheckCircle2, Mail, Copy, Eye, KeyRound, LogIn, PencilLine, Plus, RefreshCw, Search, ShieldCheck, Trash2, UserRoundX, UsersRound } from "lucide-react";
import { withMaintenance } from "@/lib/platform/maintenance-workspace";
import { AldeemDialog as Modal } from "./dialog";
import { EmployeeDeleteDialog } from "./employee-delete";
import { EmployeeDetails } from "@/components/erp/hr/employee-details";
import { enableAldeemEmployeePortalAction, readAldeemEmployeePageAccessAction, readAldeemEmployeeProfileAction, readAldeemEmployeeRegisterAction, revokeAldeemEmployeePortalAction, saveAldeemEmployeeAccessAction, setAldeemEmployeeEmailLoginAction } from "@/app/actions/aldeem-people";
import type { EmployeePageAccess } from "@/lib/data/aldeem-people";
import type { JobRole } from "@/lib/aldeem/job-roles";
import { PageActionsEditor } from "./page-actions-editor";
import { hrIdExpiry, hrIdTypes, hrName } from "@/lib/erp/hr";
import { ALDEEM_EMPLOYEE_LOGIN, ALDEEM_PORTAL_ROLES, portalRoleTitle, type AldeemEmployeeProfile, type AldeemEmployeeRegister, type AldeemPortalRole, type AldeemRegisterRow } from "@/lib/aldeem/people";
import { normalizeActions, type PageAction, type PageActions } from "@/lib/aldeem/page-permissions";
import { aldeemEntryPlan } from "@/lib/aldeem/entry-sections";
import { usePageCan } from "./page-capability";
import { cachedAldeem, invalidateAldeem, peekAldeem } from "@/lib/aldeem/client-cache";
import p from "./people.module.css";
import styles from "@/components/erp/hr/employee-register.module.css";
import { AldeemReportExport } from "@/components/aldeem/report-export";
import { collectPages, type AldeemReport } from "@/lib/export/aldeem-report";

const SLUG = "khayal-aldeem";
const count = (value: number) => value.toLocaleString("ar-SA");
const riyadhToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Riyadh" }).format(new Date());
type Filter = { query: string; status: "" | "active" | "inactive"; kind: "" | "user" | "employee"; page: number };

/** «إدارة الموظفين»: the table reads only its own columns; an employee's file loads when their window opens */
export function AldeemLeanEmployeeRegister({ open }: { open: (route: string) => void }) {
  const [filter, setFilter] = useState<Filter>({ query: "", status: "", kind: "", page: 1 });
  const [data, setData] = useState<AldeemEmployeeRegister | null>(() => peekAldeem<AldeemEmployeeRegister>(`people:register:${JSON.stringify({ query: "", status: "", kind: "", page: 1 })}`));
  const [error, setError] = useState("");
  const [previewId, setPreviewId] = useState<string | null>(null);
  const [loginCopied, setLoginCopied] = useState(false);
  // One link for every employee: each one signs in and sees only the pages and buttons of his own permissions
  const copyLogin = async () => {
    const link = window.location.origin + ALDEEM_EMPLOYEE_LOGIN;
    try { await navigator.clipboard.writeText(link); } catch { window.prompt("انسخ رابط دخول الموظفين", link); return; }
    setLoginCopied(true);
    window.setTimeout(() => setLoginCopied(false), 2500);
  };
  const [accessId, setAccessId] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<AldeemRegisterRow | null>(null);
  const [reload, setReload] = useState(0);
  const today = riyadhToday();
  const { can, owner } = usePageCan("employee-management");
  // «الصلاحيات»: the owner with the register, or a delegate holding «الأدوار الوظيفية» update, as the database allows the save
  const roles = usePageCan("employee-roles");
  const canAccess = owner ? !!data?.canWrite : roles.can("update");

  useEffect(() => {
    let live = true;
    cachedAldeem(`people:register:${JSON.stringify(filter)}`, () => readAldeemEmployeeRegisterAction(filter)).then(result => {
      if (!live) return;
      if (result.ok) { setData(result.data); setError(""); } else setError(result.message);
    }, () => { if (live) setError("تعذر الاتصال حدّث الصفحة"); });
    return () => { live = false; };
  }, [filter, reload]);

  function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setFilter({ query: String(form.get("query") ?? "").trim().slice(0, 120), status: String(form.get("status") ?? "") as Filter["status"], kind: String(form.get("kind") ?? "") as Filter["kind"], page: 1 });
  }
  const rows = data?.rows ?? [];
  const papers = rows.map(row => ({ row, expiry: hrIdExpiry({ idExpiry: row.idExpiry }, today) })).filter(item => item.expiry && item.expiry.state !== "valid");
  const pages = Math.max(1, Math.ceil((data?.total ?? 0) / 50));
  const unit = (id: string | null) => (id && data?.units[id]) || "—";
  // Every page of the search applied on screen, read with the same reader and rights as the register
  async function report(): Promise<AldeemReport> {
    const applied = filter;
    let units: Record<string, string> = {}, branches: Record<string, string> = {}, managers: Record<string, string> = {};
    const all = await collectPages(async offset => {
      const page = Math.floor(offset / 50) + 1;
      const result = await readAldeemEmployeeRegisterAction({ ...applied, page });
      if (!result.ok) throw new Error(result.message);
      units = { ...units, ...result.data.units }; branches = { ...branches, ...result.data.branches }; managers = { ...managers, ...result.data.managers };
      return { rows: result.data.rows, more: page * 50 < result.data.total };
    });
    const name = (map: Record<string, string>, id: string | null) => (id && map[id]?.trim()) || null;
    return { title: "سجل الموظفين", filters: [applied.query ? `البحث: ${applied.query}` : null, applied.status ? `الحالة: ${applied.status === "active" ? "نشط" : "غير نشط"}` : null, applied.kind ? `النوع: ${applied.kind === "employee" ? "موظف دون دخول" : "مستخدم"}` : null],
      columns: ["الكود", "الموظف", "الجوال", "القسم", "المسمى", "الدور الوظيفي", "الفرع", "المدير المباشر", { label: "انتهاء الإثبات", kind: "date" }, "الدخول", "الحالة"],
      rows: all.rows.map(row => [row.code, row.name, row.mobile || null, name(units, row.departmentId), name(units, row.designationId), row.jobRole || null, name(branches, row.branchId), name(managers, row.managerId), row.idExpiry || null, row.login?.active ? portalRoleTitle(row.login.role) : "غير مفعّل", row.active ? "نشط" : "غير نشط"]) };
  }
  const access = rows.find(row => row.id === accessId) ?? null;

  return <div className={p.page} dir="rtl">
    <header className={p.hero}>
      <div className={p.heroText}>
        <span className={p.eyebrow}><UsersRound size={16} aria-hidden="true" />فريق الديم</span>
        <h1>إدارة الموظفين</h1>
        <p>ملفات الموظفين وأقسامهم ومديروهم وإثباتاتهم، ومن هنا تفتح لكل موظف صفحته الخاصة وتحدد ما يظهر له</p>
      </div>
      <div className={p.heroActions}>
        {data?.canWrite && can("create") && <button type="button" className={p.heroButton} onClick={() => open("/dashboard/system/employees/create")}><Plus size={18} aria-hidden="true" />إضافة موظف</button>}
        <button type="button" className={p.heroGhost} onClick={() => void copyLogin()} title={ALDEEM_EMPLOYEE_LOGIN}>{loginCopied ? <CheckCircle2 size={17} aria-hidden="true" /> : <LogIn size={17} aria-hidden="true" />}{loginCopied ? "نُسخ الرابط أرسله للموظفين" : "رابط دخول الموظفين"}</button>
        <button type="button" className={p.heroGhost} onClick={() => { invalidateAldeem("people:register"); setReload(value => value + 1); }}><RefreshCw size={17} aria-hidden="true" />تحديث</button>
      </div>
    </header>

    <section className={p.stats} aria-label="ملخص الفريق">
      <article className={p.stat}><span><UsersRound size={21} aria-hidden="true" /></span><div><strong>{data ? count(data.total) : "—"}</strong><small>موظف في السجل</small></div></article>
      <article className={p.stat}><span><CheckCircle2 size={21} aria-hidden="true" /></span><div><strong>{data ? count(rows.filter(row => row.active).length) : "—"}</strong><small>نشط في هذه الصفحة</small></div></article>
      <article className={p.stat}><span><LogIn size={21} aria-hidden="true" /></span><div><strong>{data ? count(rows.filter(row => row.login?.active).length) : "—"}</strong><small>مفعّل له الدخول لصفحته</small></div></article>
      <article className={p.stat}><span><BellRing size={21} aria-hidden="true" /></span><div><strong>{data ? count(papers.length) : "—"}</strong><small>إثبات ينتهي خلال ستين يومًا</small></div></article>
    </section>

    <form className={`${p.toolbar} ${styles.searchBar}`} onSubmit={search}>
      <label className={p.search}><Search size={18} aria-hidden="true" /><input name="query" type="search" maxLength={120} defaultValue={filter.query} placeholder="ابحث بالاسم أو الكود أو الجوال" aria-label="ابحث في الموظفين" /></label>
      <div className={styles.searchFields}>
        <select name="status" defaultValue={filter.status} aria-label="الحالة"><option value="">كل الحالات</option><option value="active">نشط</option><option value="inactive">غير نشط</option></select>
        <select name="kind" defaultValue={filter.kind} aria-label="النوع"><option value="">كل الملفات</option><option value="employee">موظف دون دخول</option><option value="user">مستخدم</option></select>
        <button className={p.primary}>بحث</button>
        <AldeemReportExport disabled={!rows.length} build={report} />
      </div>
    </form>
    {error && <p className={p.error} role="alert">{error}<button type="button" className={p.retry} onClick={() => { invalidateAldeem("people:register"); setReload(value => value + 1); }}><RefreshCw size={14} aria-hidden="true" />إعادة المحاولة</button></p>}

    {papers.length > 0 && <section className={styles.paperAlert} role="status" aria-label="تنبيه انتهاء الإثبات">
      <BellRing size={18} aria-hidden="true" />
      <div><strong>إثبات هوية ينتهي قريبًا أو انتهى · {count(papers.length)}</strong>
        <ul>{papers.map(({ row, expiry }) => <li key={row.id}><button type="button" onClick={() => setPreviewId(row.id)}>{row.name}</button>
          <span>{hrIdTypes[row.idType as keyof typeof hrIdTypes] ?? "الإثبات"} {expiry!.state === "expired" ? `منتهٍ منذ ${count(-expiry!.days)} يوم` : expiry!.days === 0 ? "ينتهي اليوم" : `ينتهي بعد ${count(expiry!.days)} يوم`}</span></li>)}</ul>
      </div>
    </section>}

    <section className={styles.records}>
      <header className={styles.caption}><h2>سجل الموظفين</h2><span aria-label="عدد نتائج البحث">{data ? count(data.total) : "—"}</span></header>
      {!data && !error ? <div className={p.grid} style={{ padding: 16 }} role="status" aria-label="جار تجهيز سجل الموظفين" aria-busy="true"><div className={p.skeleton} style={{ height: 64 }} /><div className={p.skeleton} style={{ height: 64 }} /></div>
        : !data ? <div className={p.empty} style={{ border: 0, borderRadius: 0 }}><span><UsersRound size={28} aria-hidden="true" /></span><h2>تعذر عرض سجل الموظفين</h2><p>استخدم إعادة المحاولة أعلاه</p></div>
        : <div className={styles.tableWrap}><table className={styles.registerTable}>
          <thead><tr><th>الموظف</th><th>الجوال</th><th>القسم والمسمى</th><th>الدور الوظيفي</th><th>الفرع</th><th>المدير المباشر</th><th>الإثبات</th><th>الدخول</th><th>الحالة</th><th><span className={styles.srOnly}>إجراءات</span></th></tr></thead>
          <tbody>{rows.map(row => {
            const expiry = hrIdExpiry({ idExpiry: row.idExpiry }, today);
            return <tr key={row.id} className={styles.row} onClick={event => { if (!(event.target as Element).closest("button,a")) setPreviewId(row.id); }}>
              <td><button type="button" className={styles.person} onClick={() => setPreviewId(row.id)}>
                <span className={styles.avatar} aria-hidden="true">{row.name.slice(0, 1)}</span>
                <span><strong>{row.name}</strong><small dir="ltr">{row.code}</small></span>
              </button></td>
              <td dir="ltr" className={styles.phone}>{row.mobile || "—"}</td>
              <td><span className={styles.stack}><strong>{unit(row.departmentId)}</strong><small>{unit(row.designationId)}</small></span></td>
              <td>{row.jobRole ? <span className={styles.status} data-active="true">{row.jobRole}</span> : <span className={styles.status}>بدون دور</span>}</td>
              <td>{(row.branchId && data?.branches[row.branchId]) || "—"}</td>
              <td>{(row.managerId && data?.managers[row.managerId]?.trim()) || "—"}</td>
              <td>{expiry ? <span className={styles.paper} data-state={expiry.state}>{expiry.state === "expired" ? "منتهٍ" : expiry.state === "soon" ? `${count(expiry.days)} يوم` : row.idExpiry}</span> : "—"}</td>
              <td>{row.login?.active ? <span className={styles.status} data-active="true">{portalRoleTitle(row.login.role)}</span> : <span className={styles.status}>غير مفعّل</span>}</td>
              <td><span className={styles.status} data-active={row.active}>{row.active ? "نشط" : "غير نشط"}</span></td>
              <td><div className={styles.rowActions}>
                <button type="button" className={p.action} onClick={() => setPreviewId(row.id)} aria-label={`عرض ${row.name}`}><Eye size={15} aria-hidden="true" />عرض</button>
                {canAccess && <button type="button" className={p.action} onPointerEnter={() => void cachedAldeem(`people:access:${row.id}`, () => readEmployeeAccess(row.id))} onClick={() => setAccessId(row.id)} aria-label={`صلاحيات ${row.name}`}><KeyRound size={15} aria-hidden="true" />الصلاحيات</button>}
                {data?.canWrite && can("delete") && <button type="button" className={`${p.action} ${p.actionDanger}`} onClick={() => setDeleting(row)} aria-label={`حذف ${row.name}`}><Trash2 size={15} aria-hidden="true" />حذف</button>}
              </div></td>
            </tr>;
          })}</tbody>
        </table>
        {!rows.length && <div className={p.empty} style={{ border: 0, borderRadius: 0 }}><span><UsersRound size={28} aria-hidden="true" /></span><h2>لم يتم العثور على موظفين</h2><p>أضف موظفًا أو غيّر خيارات البحث</p></div>}</div>}
      <div className={styles.pager}>
        {filter.page > 1 && <button type="button" className={p.action} onClick={() => setFilter(current => ({ ...current, page: current.page - 1 }))}>السابق</button>}
        {filter.page < pages && <button type="button" className={p.action} onClick={() => setFilter(current => ({ ...current, page: current.page + 1 }))}>التالي</button>}
        <span>الصفحة {count(filter.page)} من {count(pages)}</span>
      </div>
    </section>

    {previewId && <EmployeeWindow key={previewId} id={previewId} canWrite={!!data?.canWrite && can("update")} owner={owner} access={canAccess} login={rows.find(row => row.id === previewId)?.login ?? null} today={today}
      onClose={() => setPreviewId(null)} onOpen={route => { setPreviewId(null); open(route); }} onAccess={() => { setAccessId(previewId); setPreviewId(null); }} />}
    {access && <AccessDialog key={access.id} row={access} department={unit(access.departmentId)} manager={(access.managerId && data?.managers[access.managerId]?.trim()) || ""}
      onClose={() => setAccessId(null)} onChanged={() => { invalidateAldeem("people:"); setReload(value => value + 1); }} />}
    {deleting && <EmployeeDeleteDialog key={deleting.id} id={deleting.id} name={deleting.name} onClose={() => setDeleting(null)}
      onDeleted={() => { setDeleting(null); invalidateAldeem("people:"); setReload(value => value + 1); }} />}
  </div>;
}

/** The employee's window: their file is read only now, when it is opened */
function EmployeeWindow({ id, canWrite, owner, access, login, today, onClose, onOpen, onAccess }: { id: string; canWrite: boolean; owner: boolean; access: boolean; login: AldeemRegisterRow["login"]; today: string; onClose: () => void; onOpen: (route: string) => void; onAccess: () => void }) {
  const [profile, setProfile] = useState<AldeemEmployeeProfile | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let live = true;
    // The owner usually goes on to the permissions: read them meanwhile, so that window opens ready
    if (access) void cachedAldeem(`people:access:${id}`, () => readEmployeeAccess(id));
    readAldeemEmployeeProfileAction(id).then(result => { if (!live) return; if (result.ok) setProfile(result.data); else setError(result.message); }, () => { if (live) setError("تعذر الاتصال"); });
    return () => { live = false; };
  }, [id, access]);
  // One header carries the name, code and status; the actions stay at the bottom of the window
  const employee = profile?.employee;
  const unitName = (unitId: string | null | undefined) => (unitId && profile?.data.organization.find(unit => unit.id === unitId)?.name) || "";
  const subtitle = employee ? [employee.code, unitName(employee.designationId), employee.active ? "نشط" : "غير نشط"].filter(Boolean).join(" · ") : undefined;
  return <Modal open title={employee ? hrName(employee) : "ملف الموظف"} subtitle={subtitle} icon={employee ? <span className={p.windowInitial}>{employee.firstName.trim().slice(0, 1)}</span> : <UsersRound size={22} />} onClose={onClose} size="lg"
    footer={profile && <div className={p.windowActions}>
      <button type="button" className={p.primary} onClick={() => onOpen(`/dashboard/system/employees/${id}`)}>فتح الملف الكامل</button>
      {canWrite && <button type="button" className={p.secondary} onClick={() => onOpen(`/dashboard/system/employees/${id}/edit`)}><PencilLine size={15} aria-hidden="true" />تعديل</button>}
      {access && <button type="button" className={p.secondary} onClick={onAccess}><KeyRound size={15} aria-hidden="true" />{owner ? "الصلاحيات ودخول الموظف" : "الصلاحيات"}</button>}
    </div>}>
    <div className={p.employeeWindow}>
      {error && <p className={p.error} role="alert">{error}</p>}
      {!profile && !error && <div className={p.skeleton} style={{ height: 220 }} aria-busy="true" />}
      {profile && <>
        {login?.active && <p className={p.notice}>الدخول لصفحته مفعّل بدور {portalRoleTitle(login.role)}</p>}
        <EmployeeDetails employee={profile.employee} data={profile.data} slug={SLUG} today={today} />
      </>}
    </div>
  </Modal>;
}

/** The permissions read as its own request, so it never waits behind the page's other server actions; it gives up after 15 s */
type AccessBundle = { access: EmployeePageAccess; roles: JobRole[] | null };
export async function readEmployeeAccess(id: string): Promise<{ ok: true; data: AccessBundle } | { ok: false; message: string }> {
  try {
    const response = await fetch(withMaintenance(`/api/aldeem/people/access?employee=${encodeURIComponent(id)}`), { cache: "no-store", signal: AbortSignal.timeout(15_000) });
    return await response.json();
  } catch { return { ok: false, message: "تعذر الاتصال أعد فتح الصلاحيات" }; }
}

/** «الصلاحيات»: the employee's job role, extra buttons on top of it, and (for the owner) their own sign-in.
 *  The database turns role + ticks into the employee's personal role and action keys; without a role of their own the level's role applies */
export function AccessDialog({ row, department, manager, onClose, onChanged }: { row: AldeemRegisterRow; department: string; manager: string; onClose: () => void; onChanged: () => void }) {
  const { owner } = usePageCan("employee-roles");
  const [access, setAccess] = useState<EmployeePageAccess | null>(null);
  const [roles, setRoles] = useState<JobRole[]>([]);
  const [roleId, setRoleId] = useState<string>("");
  const [actions, setActions] = useState<PageActions>({});
  const [login, setLogin] = useState(row.login);
  const [role, setRole] = useState<AldeemPortalRole>(row.login?.role ?? "auditor");
  const [working, setWorking] = useState(false);
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);
  const [copied, setCopied] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [emailOpen, setEmailOpen] = useState(false);
  const apply = useCallback((data: EmployeePageAccess) => {
    setAccess(data);
    setRoleId(data.role?.id ?? "");
    setActions(normalizeActions(data.actions as PageActions, null));
  }, []);
  useEffect(() => {
    let live = true;
    // Reopening the same employee's permissions shows them at once; a save clears the «people:» reads
    cachedAldeem(`people:access:${row.id}`, () => readEmployeeAccess(row.id)).then(result => {
      if (!live) return;
      if (!result.ok) { setMessage({ text: result.message, error: true }); return; }
      apply(result.data.access);
      if (result.data.roles) setRoles(result.data.roles);
    }, () => { if (live) setMessage({ text: "تعذر الاتصال", error: true }); });
    return () => { live = false; };
  }, [row.id, apply]);

  const chosen = roles.find(item => item.id === roleId) ?? null;
  // Without a role of their own the employee takes their level's role
  const fromLevel = !roleId && !!access?.levelRoleActions;
  const locked = (chosen?.actions ?? (roleId && access?.role?.id === roleId ? access.role.actions : fromLevel ? access?.levelRoleActions : {}) ?? {}) as PageActions;
  // Ticks already given by the role are not stored again as personal ticks
  const extra = (): PageActions => Object.fromEntries(Object.entries(actions).map(([section, list]) => {
    const fromRole = locked[section] ?? [];
    const own = list.filter(action => !fromRole.includes(action) || action === "view");
    return [section, own.length === 1 && own[0] === "view" && fromRole.includes("view") ? [] : own];
  }).filter(([, list]) => (list as PageAction[]).length));

  async function saveAccess() {
    if (!access) return false;
    const result = await saveAldeemEmployeeAccessAction(row.id, roleId || null, normalizeActions(extra(), null), access.revision);
    if (!result.ok) {
      // A stale revision is never sent again: read the file as it is now, so the next save goes through on purpose
      if (result.message.includes("تغير ملف الموظف")) {
        invalidateAldeem(`people:access:${row.id}`);
        const fresh = await readAldeemEmployeePageAccessAction(row.id);
        if (fresh.ok) { apply(fresh.data); setMessage({ text: "تغير ملف الموظف من مكان آخر وعُرضت صلاحياته المحفوظة الآن راجعها ثم احفظ", error: true }); return false; }
      }
      setMessage({ text: result.message, error: true }); return false;
    }
    const fresh = await readAldeemEmployeePageAccessAction(row.id);
    if (fresh.ok) apply(fresh.data);
    return true;
  }
  async function run(action: "pages" | "enable" | "revoke") {
    setWorking(true); setMessage(null);
    try {
      if (action !== "revoke" && !(await saveAccess())) return;
      if (action === "pages") { setMessage({ text: "تم حفظ الدور والصلاحيات وتحدّث دوره الخاص في النظام", error: false }); onChanged(); return; }
      const result = action === "enable" ? await enableAldeemEmployeePortalAction(row.id, role) : await revokeAldeemEmployeePortalAction(row.id);
      if (!result.ok) { setMessage({ text: result.message, error: true }); return; }
      const state = result.data[row.id];
      setLogin(state ? { active: state.active, role: state.role ?? role } : null);
      setMessage({ text: action === "enable" ? "تم تفعيل دخول الموظف ويستطيع الدخول برمز يصله على واتساب" : "تم إيقاف دخول الموظف", error: false });
      onChanged();
    } catch { setMessage({ text: "تعذر الاتصال حاول مجددًا", error: true }); }
    finally { setWorking(false); }
  }
  const busy = working || !access;
  const self = !!access?.self;
  // A cashier enters the sections his role and personal ticks open together: the role's ticks plus the ones added here
  const cashier = (chosen?.portalRole ?? (login?.active ? login.role : role)) === "cashier";
  const entry = cashier && access ? aldeemEntryPlan(normalizeActions(Object.fromEntries([...new Set([...Object.keys(locked), ...Object.keys(actions)])].map(section => [section, [...new Set([...(locked[section] ?? []), ...(actions[section] ?? [])])]])) as PageActions, null)) : null;
  // A cashier login with inventory ticks still starts in the point of sale: the inventory pages wait for him under «صفحاتي الأخرى» on the entry screen
  const stockPages = entry ? entry.others.filter(page => page.id.startsWith("inventory-")) : [];
  // A strong password made in the owner's browser, shown once for the owner to hand over
  const generate = () => {
    const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";
    const bytes = crypto.getRandomValues(new Uint8Array(12));
    let value = Array.from(bytes, byte => alphabet[byte % alphabet.length]).join("");
    if (!/\d/.test(value)) value = value.slice(0, 11) + String(bytes[0] % 10);
    setPassword(value);
  };
  async function saveEmail() {
    setWorking(true); setMessage(null);
    try {
      if (!(await saveAccess())) return;
      const result = await setAldeemEmployeeEmailLoginAction(row.id, email, password, role);
      if (!result.ok) { setMessage({ text: result.message, error: true }); return; }
      const state = result.data[row.id];
      setLogin(state ? { active: state.active, role: state.role ?? role } : null);
      setMessage({ text: "تم حفظ البريد وكلمة المرور، يدخل الموظف من رابط الدخول بخيار البريد وكلمة المرور", error: false });
      onChanged();
    } catch { setMessage({ text: "تعذر الاتصال حاول مجددًا", error: true }); }
    finally { setWorking(false); }
  }

  return <Modal open title={`صلاحيات ${row.name}`} onClose={() => { if (!working) onClose(); }} size="xl">
    <div className={styles.access}>
      {owner && <section className={styles.portalCard} data-active={!!login?.active}>
        <header><span aria-hidden="true">{login?.active ? <ShieldCheck size={22} /> : <LogIn size={22} />}</span>
          <div><h3>دخول الموظف لصفحته</h3><p>{login?.active ? `مفعّل بدور ${portalRoleTitle(login.role)} على الجوال ${row.mobile}` : row.mobile ? `يدخل برمز تحقق يصله على واتساب ${row.mobile}` : "أضف رقم جوال للموظف أو حدد له بريدًا وكلمة مرور"}</p></div></header>
        <div className={styles.roles} role="radiogroup" aria-label="دوره في المالية">{ALDEEM_PORTAL_ROLES.map(item =>
          <label key={item.id} data-checked={role === item.id}><input type="radio" name="portal-role" checked={role === item.id} disabled={busy} onChange={() => setRole(item.id)} /><strong>{item.title}</strong><small>{item.hint}</small></label>)}</div>
        <p className={styles.approval}>{manager ? `أي تعديل أو حذف أو مرتجع ينتظر اعتماد مديره المباشر ${manager}` : `بدون مدير مباشر يكون هو المعتمد النهائي لطلبات موظفي ${department !== "—" ? department : "قسمه"}`}</p>
        <div className={styles.emailLogin} data-open={emailOpen}>
          <button type="button" className={styles.emailToggle} aria-expanded={emailOpen} onClick={() => setEmailOpen(value => !value)}><Mail size={16} aria-hidden="true" />الدخول بالبريد وكلمة مرور تحددها له<span>للكاشير والموظف بلا واتساب</span></button>
          {emailOpen && <div className={styles.emailFields}>
            <label>البريد الإلكتروني<input type="email" dir="ltr" autoComplete="off" maxLength={160} value={email} disabled={busy} onChange={event => setEmail(event.target.value)} placeholder="cashier@example.com" /></label>
            <label>كلمة المرور<span className={styles.passwordRow}><input type="text" dir="ltr" autoComplete="new-password" maxLength={72} value={password} disabled={busy} onChange={event => setPassword(event.target.value)} placeholder="8 خانات على الأقل" />
              <button type="button" className={p.secondary} disabled={busy} onClick={generate}><KeyRound size={15} aria-hidden="true" />توليد</button></span></label>
            {email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) && <small className={p.fieldError} role="alert">اكتب بريدًا إلكترونيًا صحيحًا</small>}
            {password.length > 0 && password.length < 8 && <small className={p.fieldError} role="alert">كلمة المرور 8 خانات على الأقل</small>}
            <p className={styles.emailHint}>تظهر كلمة المرور هنا مرة واحدة فقط، سلّمها للموظف ولا تُرسل في رسالة من برندة</p>
            <button type="button" className={p.primary} disabled={busy || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) || password.length < 8} onClick={() => void saveEmail()}>{working ? "جار الحفظ" : "حفظ بيانات الدخول"}</button>
          </div>}
        </div>
        <div className={p.formActions}>
          {login?.active
            ? <><button type="button" className={p.primary} disabled={busy || !row.mobile} onClick={() => void run("enable")}>{working ? "جار الحفظ" : "حفظ دوره في المالية"}</button>
              <button type="button" className={p.secondary} disabled={busy} onClick={() => void run("revoke")}><UserRoundX size={16} aria-hidden="true" />إيقاف الدخول</button>
              <button type="button" className={p.secondary} onClick={() => {
                const link = window.location.origin + ALDEEM_EMPLOYEE_LOGIN;
                const manual = () => setMessage({ text: `تعذر النسخ انسخ الرابط يدويًا ${link}`, error: true });
                if (!navigator.clipboard) { manual(); return; }
                navigator.clipboard.writeText(link).then(() => setCopied(true), manual);
              }}><Copy size={15} aria-hidden="true" />{copied ? "تم نسخ رابط الدخول" : "نسخ رابط الدخول"}</button></>
            : <button type="button" className={p.primary} disabled={busy || !row.mobile || !row.active} onClick={() => void run("enable")}><LogIn size={16} aria-hidden="true" />{working ? "جار التفعيل" : "تفعيل الدخول برمز الجوال"}</button>}
        </div>
        <a className={styles.previewLink} href={`/dashboard?preview=${row.id}`}><Eye size={15} aria-hidden="true" />الدخول بالنيابة لمعاينة صفحته حسب الصلاحيات المحفوظة</a>
      </section>}
      {message && <p className={message.error ? p.error : p.notice} role={message.error ? "alert" : "status"}>{message.text}</p>}

      <form className={styles.access} onSubmit={event => { event.preventDefault(); void run("pages"); }}>
        <div className={styles.accessHead}><h3>الدور الوظيفي والأزرار المسموحة</h3>
          <p>اختر دوره الوظيفي لتُفتح له أزراره، ثم أضف أي زر خاص به فوق الدور. ما لا يُحدد لا يظهر له ولا يقبله النظام منه{access?.levelRole ? ` · إن لم تختر له دورًا يأخذ دور مستواه ${access.levelRole}` : ""}</p></div>
        {self && <p className={p.error} role="status">لا يعدل الموظف صلاحياته بنفسه، يعدلها المالك أو من يملك هذا الحق</p>}
        <label className={styles.jobRole}>الدور الوظيفي
          <select value={roleId} disabled={busy || self} onChange={event => {
            setRoleId(event.target.value);
            const next = roles.find(item => item.id === event.target.value);
            if (next && !login?.active) setRole(next.portalRole);
          }}>
            <option value="">{access?.levelRole ? `دور المستوى: ${access.levelRole}` : "بدون دور، صلاحيات خاصة فقط"}</option>
            {roles.filter(item => item.active || item.id === roleId).map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
          {chosen?.description && <small>{chosen.description}</small>}
        </label>
        {entry && <p className={styles.approval} role="status">{entry.sections.length ? `يدخل الكاشير إلى ${entry.sections.map(section => section.title).join(" و")}${entry.others.length ? " وصفحاته الأخرى" : ""}${entry.direct ? " مباشرة" : " ويختار القسم بعد الدخول ويتنقل بينها من شريط الأقسام"}` : entry.others.length ? `يدخل إلى صفحاته ${entry.others.map(page => page.title).join(" و")} من صفحة الدخول دون نقطة بيع` : "لم تُحدد له صفحة نقطة البيع ولا أقسام أخرى بعد"} ·لجعله مسؤول طلبات المعمل أو مشرف المعرض أضف أزرار صفحاتها فوق دوره هنا وتبقى عند تعديل الدور</p>}
        {stockPages.length > 0 && <p className={p.notice} role="note" data-testid="cashier-stock-notice">هذا حساب كاشير يدخل على نقطة البيع بدل لوحة التحكم وتظهر له {stockPages.map(page => `«${page.title}»`).join(" و")} من «صفحاتي الأخرى» في مساحة عمله</p>}
        {!access ? <div className={p.skeleton} style={{ height: 160 }} aria-busy="true" />
          : <PageActionsEditor value={actions} onChange={setActions} locked={locked} lockedLabel={fromLevel ? "من دور المستوى" : "من الدور"} disabled={busy || self} />}
        <div className={p.formActions}><button className={p.primary} disabled={busy || self}>{working ? "جار الحفظ" : "حفظ الدور والصلاحيات"}</button></div>
      </form>
    </div>
  </Modal>;
}
