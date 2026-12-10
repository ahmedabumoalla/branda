"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { BadgeCheck, Building2, Check, Clock3, PencilLine, Percent, Plus, Power, Search, Trash2, Truck, UsersRound, X } from "lucide-react";
import { AldeemDialog } from "@/components/aldeem/people/dialog";
import { usePageCan } from "@/components/aldeem/people/page-capability";
import { readDiscountOptionsAction, readDiscountsAction, searchDiscountItemsAction, writeDiscountAction } from "@/app/actions/aldeem-suppliers";
import { DISCOUNT_KIND, DISCOUNT_SCOPE, type DiscountItemOption, type DiscountKind, type DiscountList, type DiscountOptions, type DiscountRow, type DiscountScope } from "@/lib/aldeem/suppliers";
import { AldeemReportExport } from "@/components/aldeem/report-export";
import p from "@/components/aldeem/people/people.module.css";
import f from "@/components/aldeem/people/form.module.css";
import t from "@/components/erp/hr/employee-register.module.css";
import s from "@/components/aldeem/suppliers/suppliers.module.css";

const SECTION = "discounts-management";
const count = (value: number) => value.toLocaleString("ar-SA");
const money = (value: number) => value.toLocaleString("ar-SA", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const day = (value: string | null) => value ? new Intl.DateTimeFormat("ar-SA-u-ca-gregory", { timeZone: "Asia/Riyadh", day: "numeric", month: "short" }).format(new Date(value)) : "";
const KIND_ICON: Record<DiscountKind, typeof Truck> = { supplier: Truck, branch_supplier: Truck, branch: Building2, branch_staff: UsersRound };
type Draft = {
  id?: string; revision?: number; name: string; kind: DiscountKind; supplierId: string; branchId: string; scope: DiscountScope; scopeValue: string;
  items: DiscountItemOption[]; mode: "percent" | "amount"; value: string; startsOn: string; endsOn: string; active: boolean; note: string;
};
const state = (row: DiscountRow) => row.live ? { label: "يعمل الآن", tone: "green" } : !row.approved ? { label: "بانتظار الاعتماد", tone: "gold" } : !row.active ? { label: "موقوف", tone: "muted" } : { label: "خارج الفترة", tone: "muted" };

/** «الخصومات»: supplier and branch-supplier discounts on purchases, branch and branch-staff discounts at the cashier.
 *  A discount works only after approval by someone other than its creator; the owner's own are approved at once */
export function AldeemDiscountsWorkspace() {
  const { can: tick } = usePageCan(SECTION);
  const [data, setData] = useState<DiscountList | null>(null);
  const [options, setOptions] = useState<DiscountOptions | null>(null);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<"" | DiscountKind | "pending">("");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [removing, setRemoving] = useState<DiscountRow | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);
  const [version, setVersion] = useState(0);
  const lock = useRef(false);

  useEffect(() => {
    let live = true;
    readDiscountsAction().then(result => { if (live) { if (result.ok) setData(result.data); else setError(result.message); } }, () => { if (live) setError("تعذر تحميل الخصومات تحقق من الاتصال"); });
    return () => { live = false; };
  }, [version]);
  const can = { create: !!data?.can.create && tick("create"), update: !!data?.can.update && tick("update"), delete: !!data?.can.delete && tick("delete"), approve: !!data?.can.approve && tick("approve"), owner: !!data?.can.owner };
  const rows = (data?.rows ?? []).filter(row => (!filter || (filter === "pending" ? !row.approved : row.kind === filter))
    && (!query.trim() || row.name.includes(query.trim()) || (row.supplier ?? "").includes(query.trim()) || (row.branch ?? "").includes(query.trim())));

  async function ensureOptions() {
    if (options) return true;
    try {
      const result = await readDiscountOptionsAction();
      if (!result.ok) { setMessage({ text: result.message, error: true }); return false; }
      setOptions(result.data); return true;
    } catch { setMessage({ text: "تعذر تحميل خيارات الخصم تحقق من الاتصال", error: true }); return false; }
  }
  async function open(row?: DiscountRow) {
    if (lock.current) return;
    lock.current = true; setBusy(true);
    const ready = await ensureOptions().finally(() => { lock.current = false; setBusy(false); });
    if (!ready) return;
    setDraft(row ? { id: row.id, revision: row.revision, name: row.name, kind: row.kind, supplierId: row.supplierId ?? "", branchId: row.branchId ?? "", scope: row.scope, scopeValue: row.scopeValue,
      items: row.itemIds.map((id, index) => ({ id, name: row.itemNames[index] ?? "صنف", sku: null, barcode: null })), mode: row.mode, value: String(row.value),
      startsOn: row.startsOn ?? "", endsOn: row.endsOn ?? "", active: row.active, note: row.note }
      : { name: "", kind: "branch", supplierId: "", branchId: "", scope: "all", scopeValue: "", items: [], mode: "percent", value: "", startsOn: "", endsOn: "", active: true, note: "" });
  }
  async function act(action: "approve" | "toggle" | "delete", row: DiscountRow) {
    if (lock.current) return;
    lock.current = true; setBusy(true); setMessage(null);
    try {
      const result = await writeDiscountAction(action, { id: row.id, revision: row.revision });
      if (!result.ok) { setMessage({ text: result.message, error: true }); return; }
      setRemoving(null); setVersion(value => value + 1);
      setMessage({ text: action === "approve" ? "تم اعتماد الخصم ويعمل في فترته" : action === "toggle" ? (row.active ? "تم إيقاف الخصم" : "تم تشغيل الخصم") : "تم حذف الخصم", error: false });
    } catch { setMessage({ text: "تعذر الاتصال حاول مجددًا", error: true }); }
    finally { lock.current = false; setBusy(false); }
  }

  const pending = (data?.rows ?? []).filter(row => !row.approved).length;
  return <div className={p.page} dir="rtl">
    <header className={p.hero}>
      <div className={p.heroText}>
        <span className={p.eyebrow}><Percent size={16} aria-hidden="true" />التسعير</span>
        <h1>الخصومات</h1>
        <p>خصومات الموردين على المشتريات، وخصومات الفروع وموظفيها على مبيعات الكاشير، على كل الأصناف أو نكهة أو وزن أو أصناف تختارها، ولا يعمل خصم قبل اعتماده</p>
      </div>
      {can.create && <div className={p.heroActions}><button type="button" className={p.heroButton} disabled={busy} onClick={() => void open()}><Plus size={18} aria-hidden="true" />خصم جديد</button></div>}
    </header>
    <section className={p.stats} aria-label="ملخص الخصومات">
      <article className={p.stat}><span><Percent size={21} aria-hidden="true" /></span><div><strong>{data ? count(data.rows.length) : "—"}</strong><small>خصم مسجل</small></div></article>
      <article className={p.stat}><span><BadgeCheck size={21} aria-hidden="true" /></span><div><strong>{data ? count(data.rows.filter(row => row.live).length) : "—"}</strong><small>يعمل الآن</small></div></article>
      <article className={p.stat}><span><Clock3 size={21} aria-hidden="true" /></span><div><strong>{data ? count(pending) : "—"}</strong><small>بانتظار الاعتماد</small></div></article>
      <article className={p.stat}><span><Truck size={21} aria-hidden="true" /></span><div><strong>{data ? money(data.rows.reduce((sum, row) => sum + row.used.amount, 0)) : "—"}</strong><small>إجمالي الخصم المطبق في الفواتير</small></div></article>
    </section>
    <div className={p.toolbar}>
      <label className={p.search}><Search size={18} aria-hidden="true" /><input type="search" value={query} placeholder="اسم الخصم أو المورد أو الفرع" aria-label="بحث في الخصومات" onChange={event => setQuery(event.target.value)} /></label>
      <div className={p.filters} role="group" aria-label="نوع الخصم" style={{ flexWrap: "wrap", maxWidth: "100%" }}>
        <button type="button" aria-pressed={filter === ""} onClick={() => setFilter("")}>الكل</button>
        <button type="button" aria-pressed={filter === "pending"} onClick={() => setFilter("pending")}>بانتظار الاعتماد</button>
        {(Object.keys(DISCOUNT_KIND) as DiscountKind[]).map(kind => <button key={kind} type="button" aria-pressed={filter === kind} onClick={() => setFilter(kind)}>{DISCOUNT_KIND[kind].label}</button>)}
      </div>
      <AldeemReportExport end disabled={!rows.length} build={() => ({
        title: "سجل الخصومات",
        filters: [filter ? `النوع: ${filter === "pending" ? "بانتظار الاعتماد" : DISCOUNT_KIND[filter as DiscountKind].label}` : null, query.trim() ? `البحث: ${query.trim()}` : null],
        columns: ["الرقم", "الخصم", "النوع", "المورد", "الفرع", "النطاق", "القيمة", { label: "من", kind: "date" }, { label: "إلى", kind: "date" }, "الحالة", { label: "مرات التطبيق", kind: "number", total: true }, { label: "قيمة المطبق", kind: "money", total: true }],
        rows: rows.map(row => [`#${row.number}`, row.name, DISCOUNT_KIND[row.kind].label, row.supplier || null, row.branch || null, `${DISCOUNT_SCOPE[row.scope]}${row.scopeValue ? `: ${row.scopeValue}` : ""}`, row.mode === "percent" ? `${row.value}%` : `${row.value} ر.س`, row.startsOn || null, row.endsOn || null, state(row).label, row.used.count, row.used.amount]),
      })} />
    </div>
    {error && <p className={p.error} role="alert">{error} <button type="button" className={p.action} onClick={() => { setError(""); setVersion(value => value + 1); }}>إعادة المحاولة</button></p>}
    {message && <p className={message.error ? p.error : p.notice} role={message.error ? "alert" : "status"}>{message.text}</p>}
    {!data && !error ? <div className={p.skeleton} style={{ height: 220 }} role="status" aria-label="جار تحميل الخصومات" aria-busy="true" />
      : rows.length ? <section className={t.records}>
        <header className={t.caption}><h2>سجل الخصومات</h2><span>{count(rows.length)}</span></header>
        <div className={t.tableWrap}><table className={t.registerTable}>
          <thead><tr><th>الخصم</th><th>النوع والجهة</th><th>النطاق</th><th>القيمة</th><th>الفترة</th><th>الحالة</th><th>المطبق</th><th><span className={t.srOnly}>إجراءات</span></th></tr></thead>
          <tbody>{rows.map(row => {
            const Icon = KIND_ICON[row.kind], st = state(row);
            return <tr key={row.id}>
              <td><span className={t.person}><span className={t.avatar} aria-hidden="true"><Icon size={16} /></span><span><strong>{row.name}</strong><small>#{row.number} · {row.createdBy}</small></span></span></td>
              <td><strong>{DISCOUNT_KIND[row.kind].label}</strong><small className={s.muted}>{[row.supplier, row.branch].filter(Boolean).join(" · ") || "—"}</small></td>
              <td>{DISCOUNT_SCOPE[row.scope]}{row.scopeValue ? `: ${row.scopeValue}` : ""}{row.scope === "items" && <small className={s.muted}>{row.itemNames.slice(0, 3).join("، ")}{row.itemNames.length > 3 ? ` و${count(row.itemNames.length - 3)} أخرى` : ""}</small>}</td>
              <td className={s.mono}>{row.mode === "percent" ? `${row.value}%` : `${money(row.value)} ر.س`}</td>
              <td>{row.startsOn || row.endsOn ? `${day(row.startsOn) || "مفتوح"} – ${day(row.endsOn) || "مفتوح"}` : "دائم"}</td>
              <td><span className={s.state} data-tone={st.tone}>{st.label}</span>{row.approvedBy && <small className={s.muted}>اعتمده {row.approvedBy}</small>}</td>
              <td className={s.mono}>{row.used.count ? `${count(row.used.count)} · ${money(row.used.amount)}` : "—"}</td>
              <td><div className={t.rowActions}>
                {can.approve && !row.approved && (can.owner || !row.mine) && <button type="button" className={p.action} disabled={busy} onClick={() => void act("approve", row)}><Check size={14} aria-hidden="true" />اعتماد</button>}
                {can.update && <button type="button" className={p.action} disabled={busy} onClick={() => void open(row)}><PencilLine size={14} aria-hidden="true" />تعديل</button>}
                {can.update && <button type="button" className={p.action} disabled={busy} onClick={() => void act("toggle", row)}><Power size={14} aria-hidden="true" />{row.active ? "إيقاف" : "تشغيل"}</button>}
                {can.delete && !row.used.count && <button type="button" className={p.action} data-tone="danger" disabled={busy} onClick={() => setRemoving(row)}><Trash2 size={14} aria-hidden="true" />حذف</button>}
              </div></td>
            </tr>;
          })}</tbody>
        </table></div>
      </section>
      : data && <div className={p.empty}><span><Percent size={28} aria-hidden="true" /></span><h2>{data.rows.length ? "لا توجد نتائج مطابقة" : "لا توجد خصومات بعد"}</h2><p>{data.rows.length ? "غيّر البحث أو النوع" : "أضف خصمًا لمورد أو فرع أو لموظفي فرع"}</p></div>}

    {draft && options && <DiscountForm draft={draft} options={options} owner={can.owner} onClose={() => setDraft(null)} onSaved={approved => { setDraft(null); setVersion(value => value + 1); setMessage({ text: approved ? "تم حفظ الخصم ويعمل في فترته" : "تم حفظ الخصم وينتظر اعتماد موظف آخر", error: false }); }} />}
    {removing && <AldeemDialog open title={`حذف ${removing.name}`} icon={<Trash2 size={20} />} onClose={() => { if (!busy) setRemoving(null); }}
      footer={<div className={p.formActions}><button type="button" className={p.secondary} disabled={busy} onClick={() => setRemoving(null)}>تراجع</button><button type="button" className={p.primary} disabled={busy} onClick={() => void act("delete", removing)}>{busy ? "جار الحذف" : "تأكيد الحذف"}</button></div>}>
      <p>يُحذف الخصم نهائيًا، ولم يُطبق على أي فاتورة</p>
    </AldeemDialog>}
  </div>;
}

function DiscountForm({ draft: initial, options, owner, onClose, onSaved }: { draft: Draft; options: DiscountOptions; owner: boolean; onClose: () => void; onSaved: (approved: boolean) => void }) {
  const [draft, setDraft] = useState(initial);
  const [search, setSearch] = useState("");
  const [results, setResults] = useState<DiscountItemOption[]>([]);
  const [searched, setSearched] = useState<{ term: string; error: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => setDraft(current => ({ ...current, [key]: value }));
  useEffect(() => {
    if (draft.scope !== "items" || search.trim().length < 2) return;
    let live = true;
    const timer = setTimeout(() => { void searchDiscountItemsAction(search).then(result => { if (!live) return; setResults(result.ok ? result.data : []); setSearched({ term: search, error: result.ok ? "" : result.message }); }, () => { if (live) setSearched({ term: search, error: "تعذر البحث في الأصناف" }); }); }, 250);
    return () => { live = false; clearTimeout(timer); };
  }, [search, draft.scope]);
  const value = Number(draft.value.trim().replace(/[٠-٩]/g, digit => String(digit.charCodeAt(0) - 1632)).replace("٫", ".").replace(",", "."));
  const needsSupplier = draft.kind === "supplier", needsBranch = draft.kind !== "supplier";
  const issue = !draft.name.trim() ? "اكتب اسم الخصم" : needsSupplier && !draft.supplierId ? "اختر المورد" : needsBranch && !draft.branchId ? "اختر الفرع"
    : (draft.scope === "flavor" || draft.scope === "weight") && !draft.scopeValue ? "اختر القيمة المشمولة" : draft.scope === "items" && !draft.items.length ? "أضف الأصناف المشمولة"
    : !(value > 0) || (draft.mode === "percent" && value > 100) ? "أدخل قيمة صحيحة" : draft.startsOn && draft.endsOn && draft.startsOn > draft.endsOn ? "تاريخ البداية بعد النهاية" : "";
  const choices = useMemo(() => draft.scope === "flavor" ? options.flavors : draft.scope === "weight" ? options.weights : [], [draft.scope, options]);

  async function save() {
    if (issue) { setError(issue); return; }
    setBusy(true); setError("");
    try {
      const result = await writeDiscountAction("save", {
        ...(draft.id ? { id: draft.id, revision: draft.revision } : {}), name: draft.name.trim(), kind: draft.kind,
        supplierId: draft.kind === "supplier" || draft.kind === "branch_supplier" ? draft.supplierId || null : null, branchId: needsBranch ? draft.branchId || null : null,
        scope: draft.scope, scopeValue: draft.scope === "flavor" || draft.scope === "weight" ? draft.scopeValue : "", itemIds: draft.scope === "items" ? draft.items.map(item => item.id) : [],
        mode: draft.mode, value: Math.round(value * 100) / 100, startsOn: draft.startsOn || null, endsOn: draft.endsOn || null, active: draft.active, note: draft.note.trim(),
      });
      if (result.ok) onSaved(owner); else setError(result.message);
    } catch { setError("تعذر الاتصال حاول مجددًا"); } finally { setBusy(false); }
  }

  return <AldeemDialog open title={draft.id ? `تعديل ${initial.name}` : "خصم جديد"} subtitle={owner ? "خصومات المالك تعمل فور حفظها" : "يعمل الخصم بعد اعتماده من موظف آخر يملك الاعتماد"} icon={<Percent size={20} />} size="lg"
    onClose={() => { if (!busy) onClose(); }}
    footer={<div className={p.formActions}><button type="button" className={p.secondary} onClick={onClose} disabled={busy}>إلغاء</button><button type="button" className={p.primary} disabled={busy} onClick={() => void save()}>{busy ? "جار الحفظ" : "حفظ الخصم"}</button></div>}>
    <div className={f.form}>
      <div className={s.kinds} role="radiogroup" aria-label="نوع الخصم">{(Object.keys(DISCOUNT_KIND) as DiscountKind[]).map(kind => <label key={kind} data-checked={draft.kind === kind} style={{ position: "relative" }}>
        <input type="radio" name="discount-kind" checked={draft.kind === kind} onChange={() => set("kind", kind)} /><strong>{DISCOUNT_KIND[kind].label}</strong><small>{DISCOUNT_KIND[kind].hint}</small></label>)}</div>
      <div className={f.grid}>
        <label className={`${f.field} ${f.wide}`}><span className={f.label}>اسم الخصم<em data-required="true">مطلوب</em></span><input maxLength={120} value={draft.name} onChange={event => set("name", event.target.value)} placeholder="مثل خصم رمضان على التمور" /></label>
        {(draft.kind === "supplier" || draft.kind === "branch_supplier") && <label className={f.field}><span className={f.label}>المورد{draft.kind === "supplier" ? <em data-required="true">مطلوب</em> : <em>كل موردي الفرع إن تُرك</em>}</span>
          <select value={draft.supplierId} onChange={event => set("supplierId", event.target.value)}><option value="">{draft.kind === "supplier" ? "اختر المورد" : "كل الموردين"}</option>{options.suppliers.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}</select></label>}
        {needsBranch && <label className={f.field}><span className={f.label}>الفرع<em data-required="true">مطلوب</em></span>
          <select value={draft.branchId} onChange={event => set("branchId", event.target.value)}><option value="">اختر الفرع</option>{options.branches.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}</select></label>}
        <label className={f.field}><span className={f.label}>الأصناف المشمولة</span>
          <select value={draft.scope} onChange={event => { set("scope", event.target.value as DiscountScope); set("scopeValue", ""); }}>{(Object.keys(DISCOUNT_SCOPE) as DiscountScope[]).map(scope => <option key={scope} value={scope}>{DISCOUNT_SCOPE[scope]}</option>)}</select></label>
        {(draft.scope === "flavor" || draft.scope === "weight") && <label className={f.field}><span className={f.label}>{draft.scope === "flavor" ? "النكهة" : "الوزن"}<em data-required="true">مطلوب</em></span>
          {choices.length ? <select value={draft.scopeValue} onChange={event => set("scopeValue", event.target.value)}><option value="">اختر</option>{choices.map(value => <option key={value} value={value}>{value}</option>)}</select>
            : <><input value={draft.scopeValue} maxLength={120} onChange={event => set("scopeValue", event.target.value)} /><small className={f.hint}>لا توجد {draft.scope === "flavor" ? "نكهات" : "أوزان"} في بطاقات الأصناف بعد، اكتبها كما تُسجل في بطاقة الصنف</small></>}</label>}
        <label className={f.field}><span className={f.label}>نوع القيمة</span><select value={draft.mode} onChange={event => set("mode", event.target.value as "percent" | "amount")}><option value="percent">نسبة مئوية</option><option value="amount">مبلغ ثابت</option></select></label>
        <label className={f.field}><span className={f.label}>{draft.mode === "percent" ? "النسبة" : "المبلغ بالريال"}<em data-required="true">مطلوب</em></span><input inputMode="decimal" dir="ltr" value={draft.value} onChange={event => set("value", event.target.value)} /></label>
        <label className={f.field}><span className={f.label}>من تاريخ<em>اختياري</em></span><input type="date" value={draft.startsOn} onChange={event => set("startsOn", event.target.value)} /></label>
        <label className={f.field}><span className={f.label}>إلى تاريخ<em>اختياري</em></span><input type="date" value={draft.endsOn} min={draft.startsOn || undefined} onChange={event => set("endsOn", event.target.value)} /></label>
        <label className={`${f.field} ${f.wide}`}><span className={f.label}>ملاحظة<em>اختياري</em></span><input maxLength={500} value={draft.note} onChange={event => set("note", event.target.value)} /></label>
      </div>
      {draft.scope === "items" && <div className={f.field}>
        <span className={f.label}>الأصناف<em data-required="true">مطلوب</em></span>
        <input value={search} aria-label="بحث الأصناف المشمولة بالخصم" placeholder="ابحث باسم الصنف أو كوده أو امسح الباركود" onChange={event => setSearch(event.target.value)} />
        {results.length > 0 && <div className={s.results}>{results.filter(row => !draft.items.some(item => item.id === row.id)).slice(0, 10).map(row => <button key={row.id} type="button" onClick={() => { set("items", [...draft.items, row]); setSearch(""); setResults([]); }}>
          <strong>{row.name}</strong><small dir="ltr">{row.sku ?? row.barcode ?? ""}</small></button>)}</div>}
        {search.trim().length >= 2 && searched?.term === search && (searched.error ? <small className={f.hint} role="alert">{searched.error}</small> : !results.length && <small className={f.hint}>لا توجد أصناف مطابقة</small>)}
        {draft.items.length > 0 && <div className={s.chipPick}>{draft.items.map(item => <button key={item.id} type="button" aria-pressed="true" onClick={() => set("items", draft.items.filter(row => row.id !== item.id))}>{item.name}<X size={12} aria-hidden="true" /></button>)}</div>}
      </div>}
      <label className={s.check}><input type="checkbox" checked={draft.active} onChange={event => set("active", event.target.checked)} />الخصم مفعل</label>
      {draft.kind === "branch_staff" && <p className={p.notice}>يطبق في الكاشير عندما يكون العميل موظفًا نشطًا في الفرع نفسه بنفس رقم جواله المسجل في ملفه</p>}
      {error && <p className={p.error} role="alert">{error}</p>}
    </div>
  </AldeemDialog>;
}
