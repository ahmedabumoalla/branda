"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowUpLeft, CheckCircle2, KeyRound, LogIn, Search, ShieldCheck, UsersRound, Warehouse } from "lucide-react";
import { readAldeemWarehouseAccessAction } from "@/app/actions/aldeem-people";
import { savePackAction } from "@/app/actions/aldeem-packaging";
import { stockRights, type Right } from "@/lib/aldeem/packaging";
import { portalRoleTitle, type AldeemWarehouseAccess } from "@/lib/aldeem/people";
import { writeAldeemLocation } from "@/lib/aldeem/location";
import { AldeemDialog } from "./dialog";
import { AldeemReportExport } from "@/components/aldeem/report-export";
import type { AldeemReport } from "@/lib/export/aldeem-report";
import { cachedAldeem, invalidateAldeem, peekAldeem } from "@/lib/aldeem/client-cache";
import s from "./people.module.css";
import t from "@/components/erp/hr/employee-register.module.css";
import w from "./warehouse-access.module.css";

const count = (value: number) => value.toLocaleString("ar-SA");
const ORDER = Object.keys(stockRights) as Right[];
const HINTS: Record<Right, string> = {
  view: "يرى الأصناف والأرصدة وتنبيهات إعادة الطلب",
  receipt: "يسجل الكميات الواردة من الموردين",
  issue: "يسجل الكميات المصروفة للفروع أو المستهلكة",
  count: "يسجل العد الفعلي ويرسله للاعتماد",
  approve: "يعتمد فروقات الجرد أو يلغيها",
  items: "يضيف أصناف المستودع ومورديها",
  report: "يطلع على قيمة المخزون وحركته المالية",
  transfer: "ينشئ أوامر التحويل من هذا المستودع ويجهزها ويرسلها",
  request: "يطلب التوريد إلى هذا المستودع ويؤكد الاستلام مع حق الوارد",
};
const SHORT: Record<Right, string> = { view: "اطلاع", receipt: "وارد", issue: "صادر", count: "جرد", approve: "اعتماد", items: "أصناف", report: "تقارير", transfer: "تحويل", request: "توريد" };
const PRESETS: { id: string; title: string; hint: string; rights: Right[] }[] = [
  { id: "none", title: "بلا صلاحية", hint: "لا يظهر له المستودع", rights: [] },
  { id: "view", title: "اطلاع فقط", hint: "يرى المخزون دون تسجيل", rights: ["view"] },
  { id: "keeper", title: "أمين مستودع", hint: "وارد وصادر وجرد وتحويل", rights: ["view", "receipt", "issue", "count", "transfer"] },
  { id: "branch", title: "مستلم الفرع", hint: "يطلب التوريد ويستلمه", rights: ["view", "receipt", "request"] },
  { id: "supervisor", title: "مشرف المستودع", hint: "التشغيل كاملًا مع الاعتماد", rights: ["view", "receipt", "issue", "count", "approve", "items", "transfer", "request"] },
  { id: "full", title: "صلاحية كاملة", hint: "كل ما سبق مع التقارير المالية", rights: [...ORDER] },
];
const sorted = (rights: string[]) => [...rights].sort();
const same = (a: string[], b: string[]) => sorted(a).join() === sorted(b).join();
const presetOf = (rights: string[]) => PRESETS.find(preset => same(preset.rights, rights));

function openEmployee(id: string) {
  writeAldeemLocation("section", "employee-management");
  writeAldeemLocation("route", `/dashboard/system/employees/${id}`);
}

/** «صلاحيات المستودعات»: every employee against every warehouse, edited in one window per cell */
export function AldeemWarehouseAccess() {
  const [data, setData] = useState<AldeemWarehouseAccess | null>(() => peekAldeem<AldeemWarehouseAccess>("people:warehouse-access"));
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [query, setQuery] = useState("");
  const [scope, setScope] = useState<"all" | "granted" | "login">("all");
  const [editing, setEditing] = useState<{ employeeId: string; warehouseId: string } | null>(null);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let live = true;
    cachedAldeem("people:warehouse-access", readAldeemWarehouseAccessAction).then(result => { if (!live) return; if (result.ok) { setData(result.data); setError(""); } else setError(result.message); },
      () => { if (live) setError("تعذر الاتصال حدّث الصفحة"); });
    return () => { live = false; };
  }, [reload]);

  const rightsOf = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const row of data?.access ?? []) map.set(`${row.employeeId}:${row.warehouseId}`, row.rights);
    return (employeeId: string, warehouseId: string) => map.get(`${employeeId}:${warehouseId}`) ?? [];
  }, [data]);
  const granted = (employeeId: string) => (data?.warehouses ?? []).some(site => rightsOf(employeeId, site.id).length > 0);
  const employees = (data?.employees ?? []).filter(person => (scope === "all" || (scope === "login" ? person.login : granted(person.id)))
    && (!query.trim() || `${person.name} ${person.code} ${person.department ?? ""} ${person.branch ?? ""}`.toLowerCase().includes(query.trim().toLowerCase())));
  const withAccess = (data?.employees ?? []).filter(person => granted(person.id)).length;
  const needsLogin = (data?.employees ?? []).filter(person => !person.login).length;
  const current = editing && data ? { person: data.employees.find(row => row.id === editing.employeeId)!, site: data.warehouses.find(row => row.id === editing.warehouseId)! } : null;

  return <div className={s.page} dir="rtl">
    <header className={s.hero}>
      <div className={s.heroText}>
        <span className={s.eyebrow}><ShieldCheck size={16} aria-hidden="true" />حوكمة المخزون</span>
        <h1>صلاحيات المستودعات</h1>
        <p>حدد لكل موظف ما يقدر يعمله في كل مستودع، من الاطلاع إلى الوارد والصادر والجرد والاعتماد، وكل تغيير يسري فورًا على صفحته</p>
      </div>
      <div className={s.heroActions}><button type="button" className={s.heroGhost} onClick={() => writeAldeemLocation("section", "inventory-warehouses")}><Warehouse size={17} aria-hidden="true" />إدارة المستودعات</button></div>
    </header>

    <section className={s.stats} aria-label="ملخص الصلاحيات">
      <article className={s.stat}><span><Warehouse size={21} aria-hidden="true" /></span><div><strong>{data ? count(data.warehouses.length) : "—"}</strong><small>مستودع</small></div></article>
      <article className={s.stat}><span><UsersRound size={21} aria-hidden="true" /></span><div><strong>{data ? count(data.employees.length) : "—"}</strong><small>موظف نشط</small></div></article>
      <article className={s.stat}><span><CheckCircle2 size={21} aria-hidden="true" /></span><div><strong>{data ? count(withAccess) : "—"}</strong><small>لديه صلاحية في مستودع</small></div></article>
      <article className={s.stat}><span><LogIn size={21} aria-hidden="true" /></span><div><strong>{data ? count(needsLogin) : "—"}</strong><small>يحتاج تفعيل الدخول أولًا</small></div></article>
    </section>

    <div className={s.toolbar}>
      <label className={s.search}><Search size={18} aria-hidden="true" /><input type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder="ابحث بالاسم أو الكود أو القسم أو الفرع" aria-label="ابحث في الموظفين" /></label>
      <div className={s.filters} role="group" aria-label="عرض">{([["all", "كل الموظفين"], ["granted", "لديهم صلاحيات"], ["login", "مفعّل دخولهم"]] as const).map(([id, label]) =>
        <button key={id} type="button" aria-pressed={scope === id} onClick={() => setScope(id)}>{label}</button>)}</div>
      {/* The matrix as it stands on screen: the same people, filters and warehouses, one column per warehouse */}
      <AldeemReportExport end disabled={!data || !employees.length || !data.warehouses.length} build={(): AldeemReport | null => data && ({
        title: "صلاحيات المستودعات",
        filters: [scope !== "all" ? `العرض: ${scope === "granted" ? "لديهم صلاحيات" : "مفعّل دخولهم"}` : null, query.trim() ? `البحث: ${query.trim()}` : null],
        columns: ["الموظف", "الكود", "الفرع", "الدخول", ...data.warehouses.map(site => site.name), { label: "مستودعات بصلاحية", kind: "number", total: true }],
        rows: employees.map(person => [person.name, person.code || null, person.branch || null, person.login ? portalRoleTitle(person.role) : "غير مفعّل",
          ...data.warehouses.map(site => { const rights = rightsOf(person.id, site.id); return rights.length ? ORDER.filter(right => rights.includes(right)).map(right => stockRights[right]).join("، ") : "بلا صلاحية"; }),
          data.warehouses.filter(site => rightsOf(person.id, site.id).length > 0).length]),
      })} />
    </div>
    <div className={w.legend} aria-label="دليل الصلاحيات">{ORDER.map(right => <span key={right} title={HINTS[right]}><i className={w.dot} data-right={right} aria-hidden="true" />{stockRights[right]}</span>)}</div>
    {notice && <p className={s.notice} role="status">{notice}</p>}
    {error && <p className={s.error} role="alert">{error}{!data && <button type="button" className={s.retry} onClick={() => { setError(""); invalidateAldeem("people:warehouse-access"); setReload(value => value + 1); }}>إعادة المحاولة</button>}</p>}

    {!data && !error ? <div className={s.skeleton} style={{ height: 240 }} role="status" aria-label="جار تجهيز الصلاحيات" aria-busy="true" />
      : data && !data.warehouses.length ? <div className={s.empty}><span><Warehouse size={28} aria-hidden="true" /></span><h2>لا توجد مستودعات بعد</h2><p>أضف مستودعًا من المخزون ثم ارجع هنا لتوزيع الصلاحيات</p>
        <button type="button" className={s.primary} onClick={() => writeAldeemLocation("section", "inventory-warehouses")}>فتح المستودعات</button></div>
      : data && <section className={t.records}>
        <header className={t.caption}><h2>الموظفون والمستودعات</h2><span>{count(employees.length)}</span></header>
        <div className={t.tableWrap}><table className={`${t.registerTable} ${w.matrix}`} style={{ minWidth: 360 + data.warehouses.length * 230 }}>
          <thead><tr><th>الموظف</th>{data.warehouses.map(site => <th key={site.id}><span className={w.siteHead}><Warehouse size={14} aria-hidden="true" />{site.name}</span></th>)}</tr></thead>
          <tbody>{employees.map(person => <tr key={person.id}>
            <td><button type="button" className={t.person} onClick={() => openEmployee(person.id)} title="فتح ملف الموظف">
              <span className={t.avatar} aria-hidden="true">{person.name.slice(0, 1)}</span>
              <span><strong>{person.name}</strong><small>{[person.designation, person.branch].filter(Boolean).join(" · ") || person.code}</small>
                {person.login ? <em className={w.login} data-on="true">{portalRoleTitle(person.role)}</em> : <em className={w.login}>الدخول غير مفعّل</em>}</span>
            </button></td>
            {data.warehouses.map(site => {
              const rights = rightsOf(person.id, site.id), preset = presetOf(rights);
              return <td key={site.id}>
                <button type="button" className={w.cell} data-empty={!rights.length} onClick={() => setEditing({ employeeId: person.id, warehouseId: site.id })} aria-label={`صلاحيات ${person.name} في ${site.name}`}>
                  <strong>{rights.length ? preset?.title ?? `${count(rights.length)} صلاحيات` : "بلا صلاحية"}</strong>
                  {rights.length > 0 && <span className={w.dots}>{ORDER.map(right => <i key={right} className={w.dot} data-right={right} data-on={rights.includes(right)} title={stockRights[right]} />)}</span>}
                  <small>{rights.length ? ORDER.filter(right => rights.includes(right)).map(right => SHORT[right]).join(" · ") : person.login ? "اضغط للتحديد" : "فعّل دخوله أولًا"}</small>
                </button>
              </td>;
            })}
          </tr>)}</tbody>
        </table>
        {!employees.length && <div className={s.empty}><span><UsersRound size={28} aria-hidden="true" /></span><h2>لا توجد نتائج</h2><p>غيّر البحث أو طريقة العرض</p></div>}</div>
      </section>}

    {current && <RightsWindow key={`${current.person.id}:${current.site.id}`} person={current.person} site={current.site} rights={rightsOf(current.person.id, current.site.id)}
      others={(data?.warehouses ?? []).filter(site => site.id !== current.site.id).map(site => ({ ...site, rights: rightsOf(current.person.id, site.id) })).filter(site => site.rights.length)}
      onClose={() => setEditing(null)} onSaved={message => { setEditing(null); setNotice(message); invalidateAldeem("people:warehouse-access", "transfers:"); setReload(value => value + 1); }} />}
  </div>;
}

function RightsWindow({ person, site, rights, others, onClose, onSaved }: {
  person: AldeemWarehouseAccess["employees"][number]; site: AldeemWarehouseAccess["warehouses"][number]; rights: string[];
  others: { id: string; name: string; rights: string[] }[]; onClose: () => void; onSaved: (message: string) => void;
}) {
  const [selected, setSelected] = useState<Set<string>>(new Set(rights));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const request = useRef<{ key: string; id: string } | null>(null);
  const toggle = (right: Right, on: boolean) => setSelected(current => {
    const next = new Set(current);
    if (on) { next.add(right); next.add("view"); }
    else { next.delete(right); if (right === "view") next.clear(); }
    return next;
  });
  const changed = !same([...selected], rights);

  async function save() {
    setBusy(true); setError("");
    const payload = { warehouse: site.id, employee: person.id, rights: ORDER.filter(right => selected.has(right)), previous: rights };
    const key = JSON.stringify(payload);
    if (request.current?.key !== key) request.current = { key, id: crypto.randomUUID() };
    try {
      const result = await savePackAction(request.current.id, "permissions", payload);
      if (!result.ok) { setError(result.message); return; }
      request.current = null;
      onSaved(selected.size ? `تم حفظ صلاحيات ${person.name} في ${site.name}` : `تم سحب صلاحيات ${person.name} من ${site.name}`);
    } catch { setError("تعذر الاتصال حاول مجددًا"); }
    finally { setBusy(false); }
  }

  return <AldeemDialog open size="lg" title={`صلاحيات ${person.name}`} subtitle={`في ${site.name}${site.address ? ` · ${site.address}` : ""}`} icon={<KeyRound size={22} />}
    onClose={() => { if (!busy) onClose(); }}
    footer={person.login ? <>
      <button type="button" className={s.primary} disabled={busy || !changed} onClick={() => void save()}>{busy ? "جار الحفظ" : "حفظ الصلاحيات"}</button>
      <button type="button" className={s.secondary} disabled={busy} onClick={onClose}>إلغاء</button>
      <span className={w.summary}>{selected.size ? `${count(selected.size)} من ${count(ORDER.length)} صلاحيات` : "بلا صلاحية في هذا المستودع"}</span>
    </> : <button type="button" className={s.secondary} onClick={onClose}>إغلاق</button>}>
    {!person.login ? <div className={w.blocked}>
      <LogIn size={26} aria-hidden="true" />
      <div><h3>فعّل دخول الموظف أولًا</h3><p>صلاحيات المستودع تُمنح لحساب الدخول، افتح ملف الموظف من إدارة الموظفين واضغط «الصلاحيات» ثم «تفعيل دخول الموظف»</p>
        <button type="button" className={s.primary} onClick={() => openEmployee(person.id)}>فتح ملف الموظف<ArrowUpLeft size={16} aria-hidden="true" /></button></div>
    </div> : <div className={w.editor}>
      {error && <p className={s.error} role="alert">{error}</p>}
      <section aria-labelledby="rights-presets"><h3 id="rights-presets" className={w.heading}>قوالب جاهزة</h3>
        <div className={w.presets}>{PRESETS.map(preset => <button key={preset.id} type="button" aria-pressed={same(preset.rights, [...selected])} onClick={() => setSelected(new Set(preset.rights))}>
          <strong>{preset.title}</strong><small>{preset.hint}</small></button>)}</div>
      </section>
      <section aria-labelledby="rights-list"><h3 id="rights-list" className={w.heading}>الصلاحيات بالتفصيل</h3>
        <div className={w.rights}>{ORDER.map(right => <label key={right} className={w.right} data-on={selected.has(right)}>
          <input type="checkbox" checked={selected.has(right)} onChange={event => toggle(right, event.target.checked)} />
          <i className={w.dot} data-right={right} aria-hidden="true" />
          <span><strong>{stockRights[right]}</strong><small>{HINTS[right]}</small></span>
        </label>)}</div>
        <p className={w.note}>أي صلاحية تُفعّل معها «الاطلاع» تلقائيًا، وإلغاء الاطلاع يسحب كل صلاحيات هذا المستودع</p>
      </section>
      {others.length > 0 && <section aria-labelledby="rights-copy"><h3 id="rights-copy" className={w.heading}>نسخ من مستودع آخر</h3>
        <div className={w.copy}>{others.map(other => <button key={other.id} type="button" className={s.action} onClick={() => setSelected(new Set(other.rights))}>{other.name} · {presetOf(other.rights)?.title ?? `${count(other.rights.length)} صلاحيات`}</button>)}</div>
      </section>}
    </div>}
  </AldeemDialog>;
}
