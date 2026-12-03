"use client";

import { useEffect, useMemo, useState } from 'react';
import { BellRing, CheckCircle2, Copy, Eye, FileUp, KeyRound, LogIn, PencilLine, Plus, RefreshCw, Search, ShieldCheck, UserRoundX, UsersRound } from 'lucide-react';
import Link, { useRouter } from '@/components/erp/navigation';
import { Modal } from '@/components/dashboard/ui/modal';
import { hrEmployeeSchema, hrIdExpiry, hrIdTypes, hrName, type HrAction, type HrEmployee, type HrQuery, type HrSnapshot } from '@/lib/erp/hr';
import { ALDEEM_SIDEBAR_CATALOG } from '@/lib/aldeem/sidebar-catalog';
import { ALDEEM_EMPLOYEE_LOGIN, ALDEEM_PORTAL_ROLES, portalRoleTitle, type AldeemPortalRole, type AldeemPortalState } from '@/lib/aldeem/people';
import { enableAldeemEmployeePortalAction, readAldeemPortalStateAction, revokeAldeemEmployeePortalAction } from '@/app/actions/aldeem-people';
import { EmployeeDetails, EmployeeIdentity } from './employee-details';
import p from '@/components/aldeem/people/people.module.css';
import styles from './employee-register.module.css';

const root = '/dashboard/system/employees';
const count = (value: number) => value.toLocaleString('ar-SA');

/** The Aldeem employee register: one organized table, each employee opening in a window over it */
export function AldeemEmployeeRegister({ data, query, today, busy, perform, onImport, onRefresh }: {
  data: HrSnapshot; query: HrQuery; today: string; busy: boolean;
  perform: (input: HrAction) => Promise<boolean>;
  onImport: () => void; onRefresh: () => void;
}) {
  const router = useRouter();
  const [previewId, setPreviewId] = useState<string | null>(null);
  const [accessId, setAccessId] = useState<string | null>(null);
  const [portal, setPortal] = useState<AldeemPortalState>({});
  const preview = data.employees.find(employee => employee.id === previewId) ?? null;
  const access = data.employees.find(employee => employee.id === accessId) ?? null;
  const unit = (id: string | null) => data.organization.find(row => row.id === id)?.name || '—';
  const manager = (id: string | null) => data.managers.find(row => row.id === id)?.name?.trim() || '—';
  const papers = useMemo(() => data.employees.map(employee => ({ employee, expiry: hrIdExpiry(employee, today) }))
    .filter(row => row.expiry && row.expiry.state !== 'valid'), [data.employees, today]);
  const pages = Math.max(1, Math.ceil(data.total / 50));
  useEffect(() => {
    if (!data.canWrite) return;
    let live = true;
    void readAldeemPortalStateAction().then(result => { if (live && result.ok) setPortal(result.data); });
    return () => { live = false; };
  }, [data]);
  const signedIn = data.employees.filter(employee => portal[employee.id]?.active).length;

  return <div className={p.page} dir="rtl" style={{ padding: 0 }}>
    <header className={p.hero}>
      <div className={p.heroText}>
        <span className={p.eyebrow}><UsersRound size={16} aria-hidden="true"/>فريق الديم</span>
        <h1>إدارة الموظفين</h1>
        <p>ملفات الموظفين وأقسامهم ومديروهم وإثباتاتهم، ومن هنا تفتح لكل موظف صفحته الخاصة وتحدد ما يظهر له</p>
      </div>
      <div className={p.heroActions}>
        {data.canWrite && <Link className={p.heroButton} href={root + '/create'}><Plus size={18} aria-hidden="true"/>إضافة موظف</Link>}
        {data.canWrite && <button type="button" className={p.heroGhost} onClick={onImport}><FileUp size={17} aria-hidden="true"/>استيراد</button>}
        <button type="button" className={p.heroGhost} onClick={onRefresh}><RefreshCw size={17} aria-hidden="true"/>تحديث</button>
      </div>
    </header>

    <section className={p.stats} aria-label="ملخص الفريق">
      <article className={p.stat}><span><UsersRound size={21} aria-hidden="true"/></span><div><strong>{count(data.total)}</strong><small>موظف في السجل</small></div></article>
      <article className={p.stat}><span><CheckCircle2 size={21} aria-hidden="true"/></span><div><strong>{count(data.employees.filter(employee => employee.active).length)}</strong><small>نشط في هذه الصفحة</small></div></article>
      <article className={p.stat}><span><LogIn size={21} aria-hidden="true"/></span><div><strong>{count(signedIn)}</strong><small>مفعّل له الدخول لصفحته</small></div></article>
      <article className={p.stat}><span><BellRing size={21} aria-hidden="true"/></span><div><strong>{count(papers.length)}</strong><small>إثبات ينتهي خلال ستين يومًا</small></div></article>
    </section>

    <form className={`${p.toolbar} ${styles.searchBar}`} action={root}>
      <label className={p.search}><Search size={18} aria-hidden="true"/><input name="query" type="search" maxLength={120} defaultValue={query.query} placeholder="ابحث بالاسم أو الكود أو البريد" aria-label="ابحث في الموظفين"/></label>
      <div className={styles.searchFields}>
        <select name="status" defaultValue={query.status} aria-label="الحالة"><option value="">كل الحالات</option><option value="active">نشط</option><option value="inactive">غير نشط</option></select>
        <select name="kind" defaultValue={query.kind} aria-label="النوع"><option value="">كل الملفات</option><option value="employee">موظف دون دخول</option><option value="user">مستخدم</option></select>
        <button className={p.primary}>بحث</button>
        <Link className={p.secondary} href={root}>إعادة تعيين</Link>
      </div>
    </form>

    {papers.length > 0 && <section className={styles.paperAlert} role="status" aria-label="تنبيه انتهاء الإثبات">
      <BellRing size={18} aria-hidden="true"/>
      <div><strong>إثبات هوية ينتهي قريبًا أو انتهى · {count(papers.length)}</strong>
        <ul>{papers.map(({ employee, expiry }) => <li key={employee.id}><button type="button" onClick={() => setPreviewId(employee.id)}>{hrName(employee)}</button>
          <span>{hrIdTypes[employee.idType as keyof typeof hrIdTypes] ?? 'الإثبات'} {expiry!.state === 'expired' ? `منتهٍ منذ ${count(-expiry!.days)} يوم` : expiry!.days === 0 ? 'ينتهي اليوم' : `ينتهي بعد ${count(expiry!.days)} يوم`}</span></li>)}</ul>
      </div>
    </section>}

    <section className={styles.records}>
      <header className={styles.caption}><h2>سجل الموظفين</h2><span aria-label="عدد نتائج البحث">{count(data.total)}</span></header>
      <div className={styles.tableWrap}><table className={styles.registerTable}>
        <thead><tr><th>الموظف</th><th>الجوال</th><th>القسم والمسمى</th><th>الفرع</th><th>المدير المباشر</th><th>الإثبات</th><th>الدخول</th><th>الحالة</th><th><span className={styles.srOnly}>إجراءات</span></th></tr></thead>
        <tbody>{data.employees.map(employee => {
          const expiry = hrIdExpiry(employee, today), login = portal[employee.id];
          return <tr key={employee.id} className={styles.row} onClick={event => { if (!(event.target as Element).closest('button,a')) setPreviewId(employee.id); }}>
            <td><button type="button" className={styles.person} onClick={() => setPreviewId(employee.id)}>
              <span className={styles.avatar} aria-hidden="true">{employee.firstName.slice(0, 1)}</span>
              <span><strong>{hrName(employee)}</strong><small dir="ltr">{employee.code}</small></span>
            </button></td>
            <td dir="ltr" className={styles.phone}>{employee.mobile || '—'}</td>
            <td><span className={styles.stack}><strong>{unit(employee.departmentId)}</strong><small>{unit(employee.designationId)}</small></span></td>
            <td>{data.branches.find(branch => branch.id === employee.branchId)?.name || '—'}</td>
            <td>{manager(employee.managerId)}</td>
            <td>{expiry ? <span className={styles.paper} data-state={expiry.state}>{expiry.state === 'expired' ? 'منتهٍ' : expiry.state === 'soon' ? `${count(expiry.days)} يوم` : employee.idExpiry}</span> : '—'}</td>
            <td>{login?.active ? <span className={styles.status} data-active="true">{portalRoleTitle(login.role)}</span> : <span className={styles.status}>غير مفعّل</span>}</td>
            <td><span className={styles.status} data-active={employee.active}>{employee.active ? 'نشط' : 'غير نشط'}</span></td>
            <td><div className={styles.rowActions}>
              <button type="button" className={p.action} onClick={() => setPreviewId(employee.id)} aria-label={`عرض ${hrName(employee)}`}><Eye size={15} aria-hidden="true"/>عرض</button>
              {data.canWrite && <button type="button" className={p.action} onClick={() => setAccessId(employee.id)} aria-label={`صلاحيات ${hrName(employee)}`}><KeyRound size={15} aria-hidden="true"/>الصلاحيات</button>}
            </div></td>
          </tr>;
        })}</tbody>
      </table>
      {!data.employees.length && <div className={p.empty}><span><UsersRound size={28} aria-hidden="true"/></span><h2>لم يتم العثور على موظفين</h2><p>أضف موظفًا أو غيّر خيارات البحث</p></div>}</div>
      <div className={styles.pager}>{[query.page - 1, query.page + 1].map((page, index) => {
        const params = new URLSearchParams({ query: query.query, status: query.status, kind: query.kind, page: String(page) });
        return page > 0 && page <= pages ? <Link key={index} className={p.action} href={`${root}?${params}`}>{index === 0 ? 'السابق' : 'التالي'}</Link> : null;
      })}<span>{count(data.total)} موظف · الصفحة {count(query.page)} من {count(pages)}</span></div>
    </section>

    <Modal open={!!preview} title={preview ? hrName(preview) : 'ملف الموظف'} onClose={() => setPreviewId(null)} panelClassName={styles.previewDialog}>
      {preview && <div className={styles.preview}>
        <EmployeeIdentity employee={preview} onBack={() => setPreviewId(null)} backLabel="إغلاق"/>
        {portal[preview.id]?.active && <p className={p.notice}>الدخول لصفحته مفعّل بدور {portalRoleTitle(portal[preview.id].role)}</p>}
        <EmployeeDetails employee={preview} data={data} slug="khayal-aldeem" today={today}/>
        <div className={p.formActions}>
          <button type="button" className={p.primary} onClick={() => { setPreviewId(null); router.push(`${root}/${preview.id}`); }}>فتح الملف الكامل</button>
          {data.canWrite && <button type="button" className={p.secondary} onClick={() => { setPreviewId(null); router.push(`${root}/${preview.id}/edit`); }}><PencilLine size={15} aria-hidden="true"/>تعديل</button>}
          {data.canWrite && <button type="button" className={p.secondary} onClick={() => { setPreviewId(null); setAccessId(preview.id); }}><KeyRound size={15} aria-hidden="true"/>الصلاحيات ودخول الموظف</button>}
        </div>
      </div>}
    </Modal>

    {access && <AccessDialog key={access.id} employee={access} manager={manager(access.managerId)} department={unit(access.departmentId)} busy={busy}
      login={portal[access.id]} onPortal={setPortal} onClose={() => setAccessId(null)}
      onSave={async sections => {
        const parsed = hrEmployeeSchema.strip().safeParse(access);
        if (!parsed.success) return false;
        return perform({ action: 'save_employee', data: { ...parsed.data, sidebarSections: sections } });
      }}/>}
  </div>;
}

/** «الصلاحيات»: the employee's own sign-in, and which pages of the Aldeem sidebar it opens */
function AccessDialog({ employee, manager, department, busy, login, onPortal, onClose, onSave }: {
  employee: HrEmployee; manager: string; department: string; busy: boolean; login?: AldeemPortalState[string];
  onPortal: (state: AldeemPortalState) => void; onClose: () => void; onSave: (sections: string[]) => Promise<boolean>;
}) {
  const [selected, setSelected] = useState<Set<string>>(() => new Set(employee.sidebarSections ?? []));
  const [role, setRole] = useState<AldeemPortalRole>(login?.role ?? 'auditor');
  const [working, setWorking] = useState(false);
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);
  const [copied, setCopied] = useState(false);
  const toggle = (ids: string[], on: boolean) => setSelected(current => {
    const next = new Set(current);
    for (const id of ids) { if (on) next.add(id); else next.delete(id); }
    return next;
  });
  const allIds = ALDEEM_SIDEBAR_CATALOG.flatMap(group => group.children.map(child => child.id));
  const locked = busy || working;

  async function portal(action: 'enable' | 'revoke') {
    setWorking(true); setMessage(null);
    try {
      if (action === 'enable' && !(await onSave([...selected]))) { setMessage({ text: 'تعذر حفظ الصفحات المختارة قبل تفعيل الدخول', error: true }); return; }
      const result = action === 'enable' ? await enableAldeemEmployeePortalAction(employee.id, role) : await revokeAldeemEmployeePortalAction(employee.id);
      if (!result.ok) { setMessage({ text: result.message, error: true }); return; }
      onPortal(result.data);
      setMessage({ text: action === 'enable' ? 'تم تفعيل دخول الموظف ويستطيع الدخول برمز يصله على واتساب' : 'تم إيقاف دخول الموظف', error: false });
    } catch { setMessage({ text: 'تعذر الاتصال حاول مجددًا', error: true }); }
    finally { setWorking(false); }
  }

  return <Modal open title={`صلاحيات ${hrName(employee)}`} onClose={() => { if (!locked) onClose(); }} panelClassName={styles.accessDialog}>
    <div className={styles.access}>
      <section className={styles.portalCard} data-active={!!login?.active}>
        <header><span aria-hidden="true">{login?.active ? <ShieldCheck size={22}/> : <LogIn size={22}/>}</span>
          <div><h3>دخول الموظف لصفحته</h3><p>{login?.active ? `مفعّل بدور ${portalRoleTitle(login.role)} على الجوال ${employee.mobile}` : employee.mobile ? `يدخل برمز تحقق يصله على واتساب ${employee.mobile}` : 'أضف رقم جوال للموظف في بيانات التواصل لتفعيل دخوله'}</p></div></header>
        <div className={styles.roles} role="radiogroup" aria-label="دوره في المالية">{ALDEEM_PORTAL_ROLES.map(item =>
          <label key={item.id} data-checked={role === item.id}><input type="radio" name="portal-role" checked={role === item.id} disabled={locked} onChange={() => setRole(item.id)}/><strong>{item.title}</strong><small>{item.hint}</small></label>)}</div>
        <p className={styles.approval}>{manager !== '—' ? `أي إجراء يغيّر بيانات ينتظر اعتماد مديره المباشر ${manager}` : `بدون مدير مباشر يكون هو المعتمد النهائي لطلبات موظفي ${department !== '—' ? department : 'قسمه'}`}</p>
        <div className={p.formActions}>
          {login?.active
            ? <><button type="button" className={p.primary} disabled={locked || !employee.mobile} onClick={() => void portal('enable')}>{working ? 'جار الحفظ' : 'حفظ الدور والصفحات'}</button>
              <button type="button" className={p.secondary} disabled={locked} onClick={() => void portal('revoke')}><UserRoundX size={16} aria-hidden="true"/>إيقاف الدخول</button></>
            : <button type="button" className={p.primary} disabled={locked || !employee.mobile || !employee.active} onClick={() => void portal('enable')}><LogIn size={16} aria-hidden="true"/>{working ? 'جار التفعيل' : 'تفعيل دخول الموظف'}</button>}
          {login?.active && <button type="button" className={p.secondary} onClick={() => { void navigator.clipboard?.writeText(window.location.origin + ALDEEM_EMPLOYEE_LOGIN).then(() => setCopied(true)); }}><Copy size={15} aria-hidden="true"/>{copied ? 'تم نسخ رابط الدخول' : 'نسخ رابط الدخول'}</button>}
        </div>
        {message && <p className={message.error ? p.error : p.notice} role={message.error ? 'alert' : 'status'}>{message.text}</p>}
      </section>

      <form className={styles.access} onSubmit={async event => { event.preventDefault(); setMessage(null); if (await onSave([...selected])) setMessage({ text: 'تم حفظ الصفحات وتحدثت صلاحياته', error: false }); }}>
        <div className={styles.accessHead}><h3>ما يظهر له في القائمة الجانبية</h3><p>كل صفحة تختارها تمنحه صلاحية العمل فيها، والحذف والاعتماد والإعدادات تبقى للمالك</p></div>
        <div className={styles.accessGroups}>{ALDEEM_SIDEBAR_CATALOG.map(group => {
          const ids = group.children.map(child => child.id);
          const all = ids.every(id => selected.has(id)), some = ids.some(id => selected.has(id));
          return <fieldset key={group.id} className={styles.accessGroup} data-on={some}>
            <legend><label><input type="checkbox" checked={all} ref={input => { if (input) input.indeterminate = some && !all; }} onChange={event => toggle(ids, event.target.checked)}/>{group.title}</label></legend>
            {group.children.length > 1 && <div>{group.children.map(child => <label key={child.id}>
              <input type="checkbox" checked={selected.has(child.id)} onChange={event => toggle([child.id], event.target.checked)}/>{child.title}
            </label>)}</div>}
          </fieldset>;
        })}</div>
        <div className={p.formActions}>
          <button className={p.primary} disabled={locked}>{busy ? 'جار الحفظ' : 'حفظ الصفحات'}</button>
          <button type="button" className={p.secondary} disabled={locked} onClick={() => toggle(allIds, selected.size === 0)}>{selected.size === 0 ? 'تحديد الكل' : 'إلغاء تحديد الكل'}</button>
          <span className={styles.counter}>{count(selected.size)} صفحة مختارة</span>
        </div>
      </form>
    </div>
  </Modal>;
}
