"use client";

import { useEffect, useRef, useState } from "react";
import { AldeemReportExport } from "@/components/aldeem/report-export";
import { Archive, ArchiveRestore, ArrowRight, BadgeDollarSign, Building2, FileText, KeyRound, PackageSearch, PencilLine, Percent, Plus, ReceiptText, Search, Star, Trash2, Truck, Wallet } from "lucide-react";
import { AldeemDialog } from "@/components/aldeem/people/dialog";
import { useAldeemConfirm } from "@/components/aldeem/use-confirm";
import { usePageCan } from "@/components/aldeem/people/page-capability";
import { TrailButton } from "@/components/aldeem/trail/record-trail";
import { SupplierPortalAccess } from "./supplier-portal-access";
import { manageSupplierAction, readSupplierAction, readSupplierOpenInvoicesAction, readSuppliersAction, writeSupplierItemAction } from "@/app/actions/aldeem-suppliers";
import { actPurchases } from "@/app/actions/erp-purchases";
import { getAldeemPurchaseDefaults, searchAldeemPurchaseItems } from "@/app/actions/aldeem-purchases";
import { DISCOUNT_KIND, DISCOUNT_SCOPE, type DiscountKind, type DiscountScope, type SupplierDocument, type SupplierItems, type SupplierOpenInvoice, type SupplierList, type SupplierProfile, type SupplierRow, type SupplierStatementLine } from "@/lib/aldeem/suppliers";
import type { AldeemPurchaseItem } from "@/lib/erp/aldeem-purchases";
import p from "@/components/aldeem/people/people.module.css";
import f from "@/components/aldeem/people/form.module.css";
import t from "@/components/erp/hr/employee-register.module.css";
import s from "./suppliers.module.css";

const SECTION = "suppliers-directory";
const count = (value: number) => value.toLocaleString("ar-SA");
const money = (value: number | null | undefined) => (value ?? 0).toLocaleString("ar-SA", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const day = (value: string | null | undefined) => value ? new Intl.DateTimeFormat("ar-SA-u-ca-gregory", { timeZone: "Asia/Riyadh", day: "numeric", month: "short", year: "numeric" }).format(new Date(value)) : "—";
const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Riyadh" }).format(new Date());
const KIND_LABEL: Record<string, string> = { purchase: "فاتورة مشتريات", refund: "مرتجع مشتريات", expense: "سند صرف", settlement: "سداد فاتورة مشتريات", journal: "قيد" };
// A supplier's journal in its documents is a payment booked to 1315 «دفعات وأرصدة الموردين»; in the statement the account says which
const DOC_LABEL: Record<string, string> = { ...KIND_LABEL, journal: "دفعة للمورد" };
const lineLabel = (kind: string | null | undefined, account: string | null | undefined) => kind === "journal" && account?.startsWith("1315") ? DOC_LABEL.journal : KIND_LABEL[kind ?? ""] ?? kind;
type Part = "profile" | "statement" | "documents" | "items" | "discounts";

/** «الموردون وحساباتهم»: a lean list; a supplier opens its own page with profile, account statement, documents, products and discounts */
export function AldeemSuppliersWorkspace() {
  const { can: tick } = usePageCan(SECTION);
  const [query, setQuery] = useState("");
  const [term, setTerm] = useState("");
  const [data, setData] = useState<SupplierList | null>(null);
  const [error, setError] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);
  const [editing, setEditing] = useState<Record<string, unknown> | null>(null);
  const [version, setVersion] = useState(0);
  const [archived, setArchived] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => setTerm(query.trim()), 250);
    return () => clearTimeout(timer);
  }, [query]);
  useEffect(() => {
    let live = true;
    readSuppliersAction(term, 0, archived).then(result => { if (live) { if (result.ok) { setData(result.data); setError(""); } else setError(result.message); } }, () => { if (live) setError("تعذر الاتصال"); });
    return () => { live = false; };
  }, [term, version, archived]);

  const can = { create: !!data?.can.create && tick("create"), update: !!data?.can.update && tick("update"), delete: !!data?.can.delete && tick("delete"), pay: !!data?.can.pay && tick("pay"),
    archive: !!(data?.can.archive ?? data?.can.update) && tick("update"), remove: !!(data?.can.remove ?? data?.can.delete) && tick("delete") };
  const payable = (data?.rows ?? []).reduce((sum, row) => sum + row.balance, 0);

  if (openId) return <SupplierPage id={openId} can={can} onBack={() => { setOpenId(null); setVersion(value => value + 1); }} onEdit={supplier => setEditing(supplier)} editing={editing} onEdited={() => { setEditing(null); setVersion(value => value + 1); }} onCloseEdit={() => setEditing(null)} />;

  return <div className={p.page} dir="rtl">
    <header className={p.hero}>
      <div className={p.heroText}>
        <span className={p.eyebrow}><Truck size={16} aria-hidden="true" />المشتريات</span>
        <h1>الموردون وحساباتهم</h1>
        <p>كل مورد بملفه ورقمه الضريبي وكشف حسابه وفواتيره ومنتجاته وخصوماته والسداد من حسابات الخزينة بقيد في دفتر الأستاذ</p>
      </div>
      {can.create && <div className={p.heroActions}><button type="button" className={p.heroButton} onClick={() => setEditing(blankSupplier())}><Plus size={18} aria-hidden="true" />مورد جديد</button></div>}
    </header>
    <section className={p.stats} aria-label="ملخص الموردين">
      <article className={p.stat}><span><Truck size={21} aria-hidden="true" /></span><div><strong>{data ? count(data.total) : "—"}</strong><small>مورد مسجل</small></div></article>
      <article className={p.stat}><span><Wallet size={21} aria-hidden="true" /></span><div><strong>{data ? money(payable) : "—"}</strong><small>مستحق للموردين المعروضين</small></div></article>
      <article className={p.stat}><span><BadgeDollarSign size={21} aria-hidden="true" /></span><div><strong>{data ? count(data.rows.filter(row => row.balance > 0).length) : "—"}</strong><small>مورد له رصيد مستحق</small></div></article>
    </section>
    <div className={p.toolbar}><label className={p.search}><Search size={18} aria-hidden="true" /><input type="search" value={query} placeholder="اسم المورد أو الجوال أو الرقم الضريبي" aria-label="بحث في الموردين" onChange={event => setQuery(event.target.value)} /></label>
      <div className={p.filters} role="group" aria-label="حالة الموردين"><button type="button" aria-pressed={!archived} onClick={() => setArchived(false)}>الموردون الحاليون</button><button type="button" aria-pressed={archived} onClick={() => setArchived(true)}>الأرشيف{data?.archivedTotal ? ` (${count(data.archivedTotal)})` : ""}</button></div>
      <AldeemReportExport disabled={!data?.rows.length} build={() => data && { title: archived ? "أرشيف الموردين" : "أرصدة الموردين", filters: [term ? `البحث: ${term}` : null],
        columns: ["المورد", "الجوال", "الرقم الضريبي", { label: "الرصيد المستحق", kind: "money", total: true }, { label: "آخر شراء", kind: "date" }, "الحالة"],
        rows: data.rows.map(row => [row.name, row.phone, row.taxNumber, Number(row.balance), row.lastPurchase, row.archived ? "مؤرشف" : row.active ? "نشط" : "موقوف"]),
        notes: [data.total > data.rows.length ? `يعرض الملف ${data.rows.length} من ${data.total} مورد كما في الشاشة` : null] }} /></div>
    {error && <div className={`${p.error} ${s.errorRow}`} role="alert"><span>{error}</span><button type="button" className={p.action} onClick={() => { setError(""); setVersion(value => value + 1); }}>إعادة المحاولة</button></div>}
    {!data && !error ? <div className={p.skeleton} style={{ height: 220 }} role="status" aria-label="جار تحميل الموردين" aria-busy="true" />
      : data && data.rows.length ? <section className={t.records}>
        <header className={t.caption}><h2>سجل الموردين</h2><span>{count(data.rows.length)}</span></header>
        <div className={t.tableWrap}><table className={t.registerTable}>
          <thead><tr><th>المورد</th><th>الرقم الضريبي</th><th>الرصيد المستحق</th><th>آخر شراء</th><th>الحالة</th></tr></thead>
          <tbody>{data.rows.map((row: SupplierRow) => <tr key={row.id} className={t.row} onClick={() => setOpenId(row.id)}>
            <td><button type="button" className={t.person} onClick={() => setOpenId(row.id)}><span className={t.avatar} aria-hidden="true"><Building2 size={17} /></span>
              <span><strong>{row.name}</strong><small dir="ltr">{row.phone || "—"}</small></span></button></td>
            <td dir="ltr" className={s.mono}>{row.taxNumber || "—"}</td>
            <td className={row.balance > 0 ? s.due : s.mono}>{money(row.balance)}</td>
            <td>{day(row.lastPurchase)}</td>
            <td><span className={t.status} data-active={row.active}>{row.archived ? "مؤرشف" : row.active ? "نشط" : "موقوف"}</span></td>
          </tr>)}</tbody>
        </table></div>
      </section>
      : data && <div className={p.empty}><span><Truck size={28} aria-hidden="true" /></span><h2>{term ? "لا توجد نتائج مطابقة" : archived ? "لا يوجد موردون في الأرشيف" : "لا يوجد موردون بعد"}</h2><p>{term ? "غيّر كلمة البحث" : archived ? "يظهر هنا المورد بعد أرشفته ويمكن استعادته من ملفه" : can.create ? "أضف أول مورد بملفه ورقمه الضريبي" : "تظهر هنا ملفات الموردين المسجلة"}</p></div>}
    {editing && <SupplierForm value={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); setVersion(value => value + 1); }} />}
  </div>;
}

function blankSupplier(): Record<string, unknown> {
  return { id: crypto.randomUUID(), revision: 0, name: "", phone: "", email: "", taxNumber: "", active: true, firstName: "", lastName: "", mobile: "", commercialRegistration: "", number: "",
    currency: "SAR", address: { building: "", street: "", additional: "", district: "", city: "", postal: "", short: "", country: "السعودية" }, contacts: [], addresses: [], note: "", openingBalance: 0, openingDate: today() };
}

function SupplierPage({ id, can, onBack, onEdit, editing, onEdited, onCloseEdit }: {
  id: string; can: { create: boolean; update: boolean; delete: boolean; pay: boolean; archive: boolean; remove: boolean }; onBack: () => void; onEdit: (supplier: Record<string, unknown>) => void;
  editing: Record<string, unknown> | null; onEdited: () => void; onCloseEdit: () => void;
}) {
  const [part, setPart] = useState<Part>("profile");
  const [cache, setCache] = useState<Partial<Record<Part, unknown>>>({});
  const [error, setError] = useState("");
  const [paying, setPaying] = useState(false);
  const [portal, setPortal] = useState(false);
  const [version, setVersion] = useState(0);
  const [working, setWorking] = useState(false);
  const [ask, confirmation] = useAldeemConfirm();
  useEffect(() => {
    if (cache[part] !== undefined) return;
    let live = true;
    readSupplierAction(id, part).then(result => { if (live) { if (result.ok) setCache(current => ({ ...current, [part]: result.data })); else setError(result.message); } }, () => { if (live) setError("تعذر الاتصال"); });
    return () => { live = false; };
  }, [id, part, cache, version]);
  const refresh = () => { setError(""); setCache({}); setVersion(value => value + 1); };
  const profile = cache.profile as SupplierProfile | undefined;
  const supplier = profile?.supplier;
  // Archive hides the supplier from every picker and closes its portal sign-in; delete only when nothing holds it
  async function manage(action: "archive" | "restore" | "delete") {
    if (!supplier) return;
    const message = { archive: `أرشفة ${supplier.name}؟ يختفي من اختيار الموردين في المستندات الجديدة ويتوقف دخوله لصفحته ويبقى سجله وكشف حسابه`, restore: `استعادة ${supplier.name} من الأرشيف؟ يعود متاحًا في المستندات الجديدة`, delete: `حذف ${supplier.name} نهائيًا؟ لا يمكن التراجع عن الحذف` }[action];
    if (!await ask(message, { archive: "أرشفة المورد", restore: "استعادة المورد", delete: "حذف المورد" }[action])) return;
    setWorking(true); setError("");
    try {
      const result = await manageSupplierAction(action, supplier.id, Number(supplier.revision) || 0);
      if (!result.ok) { setError(result.message); return; }
      if (action === "delete") onBack(); else refresh();
    } catch { setError("تعذر الاتصال حاول مجددًا"); } finally { setWorking(false); }
  }
  const tabs: [Part, string, typeof FileText][] = [["profile", "الملف", Building2], ["statement", "كشف الحساب", ReceiptText], ["documents", "الفواتير والمرتجعات", FileText], ["items", "الأصناف", PackageSearch], ["discounts", "الخصومات", Percent]];

  return <div className={p.page} dir="rtl">
    <header className={p.hero}>
      <div className={p.heroText}>
        <button type="button" className={s.back} onClick={onBack}><ArrowRight size={16} aria-hidden="true" />الموردون</button>
        <h1 className={s.title}>{supplier?.name ?? "المورد"}</h1>
        <p>{supplier ? [profile?.archived ? "في الأرشيف" : null, supplier.taxNumber ? `الرقم الضريبي ${supplier.taxNumber}` : "بدون رقم ضريبي", supplier.phone].filter(Boolean).join(" · ") : "جار التحميل"}</p>
      </div>
      <div className={p.heroActions}>
        {can.update && supplier && !profile?.archived && <button type="button" className={p.heroGhost} onClick={() => onEdit(supplier)}><PencilLine size={17} aria-hidden="true" />تعديل الملف</button>}
        {can.update && supplier && !profile?.archived && <button type="button" className={p.heroGhost} onClick={() => setPortal(true)}><KeyRound size={17} aria-hidden="true" />دخول المورد لصفحته</button>}
        {can.archive && supplier && !profile?.family && <button type="button" className={p.heroGhost} disabled={working} onClick={() => void manage(profile?.archived ? "restore" : "archive")}>{profile?.archived ? <ArchiveRestore size={17} aria-hidden="true" /> : <Archive size={17} aria-hidden="true" />}{profile?.archived ? "استعادة من الأرشيف" : "أرشفة المورد"}</button>}
        {can.remove && supplier && profile?.deletable && <button type="button" className={`${p.heroGhost} ${s.dangerGhost}`} disabled={working} onClick={() => void manage("delete")}><Trash2 size={17} aria-hidden="true" />حذف المورد</button>}
        {can.pay && supplier && !profile?.archived && <button type="button" className={p.heroButton} onClick={() => setPaying(true)}><Wallet size={18} aria-hidden="true" />سداد دفعة</button>}
      </div>
    </header>
    {profile && <section className={p.stats} aria-label="ملخص المورد">
      <article className={p.stat}><span><Wallet size={21} aria-hidden="true" /></span><div><strong className={profile.balance > 0 ? s.due : undefined}>{money(profile.balance)}</strong><small>الرصيد المستحق</small></div></article>
      <article className={p.stat}><span><FileText size={21} aria-hidden="true" /></span><div><strong>{count(profile.purchases.count)}</strong><small>فاتورة بقيمة {money(profile.purchases.total)}</small></div></article>
      <article className={p.stat}><span><ReceiptText size={21} aria-hidden="true" /></span><div><strong>{count(profile.returns.count)}</strong><small>مرتجع بقيمة {money(profile.returns.total)}</small></div></article>
    </section>}
    <nav className={p.tabs} aria-label="أقسام المورد">{tabs.map(([key, label, Icon]) => <button key={key} type="button" aria-current={part === key ? "page" : undefined} onClick={() => { setError(""); setPart(key); }}><Icon size={16} aria-hidden="true" />{label}</button>)}</nav>
    {error && <div className={`${p.error} ${s.errorRow}`} role="alert"><span>{error}</span><button type="button" className={p.action} onClick={refresh}>إعادة المحاولة</button></div>}
    {cache[part] === undefined ? !error && <div className={p.skeleton} style={{ height: 200 }} role="status" aria-label="جار التحميل" aria-busy="true" />
      : part === "profile" ? <ProfileCard profile={cache.profile as SupplierProfile} />
      : part === "statement" ? <Statement lines={cache.statement as SupplierStatementLine[]} supplier={supplier?.name ?? "المورد"} />
      : part === "documents" ? <Documents rows={cache.documents as SupplierDocument[]} supplier={supplier?.name ?? "المورد"} />
      : part === "items" ? <Items supplier={id} data={cache.items as SupplierItems} canEdit={can.update} onChanged={() => setCache(current => ({ ...current, items: undefined }))} />
      : <SupplierDiscounts rows={cache.discounts as DiscountSummary[]} />}
    {editing && <SupplierForm value={editing} onClose={onCloseEdit} onSaved={() => { onEdited(); refresh(); }} />}
    {portal && supplier && <SupplierPortalAccess supplier={supplier} onClose={() => setPortal(false)} />}
    {paying && supplier && <PaymentDialog supplier={supplier} onClose={() => setPaying(false)} onPaid={() => { setPaying(false); refresh(); }} />}
    {confirmation}
  </div>;
}

function ProfileCard({ profile }: { profile: SupplierProfile }) {
  const v = profile.supplier as Record<string, unknown> & { address?: Record<string, string>; contacts?: { name: string; phone: string; email: string }[] };
  const str = (key: string) => typeof v[key] === "string" ? (v[key] as string) : "";
  const address = v.address ? [v.address.building, v.address.street, v.address.district, v.address.city, v.address.postal].filter(Boolean).join("، ") : "";
  const facts: [string, string][] = [
    ["الاسم", str("name")], ["الرقم الضريبي", str("taxNumber") || "—"], ["السجل التجاري", str("commercialRegistration") || "—"], ["الجوال", str("mobile") || str("phone") || "—"],
    ["البريد", str("email") || "—"], ["العنوان الوطني", address || "—"], ["العملة", str("currency") || "SAR"], ["الحالة", v.active ? "نشط" : "موقوف"], ["ملاحظات وشروط الدفع", str("note") || "—"],
  ];
  return <section className={p.card}>
    <dl className={s.facts}>{facts.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
    {!!v.contacts?.length && <><h3 className={s.subhead}>جهات التواصل</h3><ul className={s.contacts}>{v.contacts.map((c, i) => <li key={i}><strong>{c.name}</strong><span dir="ltr">{c.phone}</span><span dir="ltr">{c.email}</span></li>)}</ul></>}
  </section>;
}

function Statement({ lines, supplier }: { lines: SupplierStatementLine[]; supplier: string }) {
  if (!lines.length) return <div className={p.empty}><span><ReceiptText size={28} aria-hidden="true" /></span><h2>لا توجد حركات على حساب المورد</h2><p>تظهر هنا فواتير الشراء والمرتجعات والسداد بقيودها</p></div>;
  return <section className={t.records}><header className={t.caption}><h2>كشف الحساب</h2><AldeemReportExport end build={() => ({ title: `كشف حساب المورد ${supplier}`, fileName: `كشف-حساب-${supplier}`,
      columns: [{ label: "التاريخ", kind: "date" }, "المستند", "البيان", "الحساب", { label: "مدين", kind: "money", total: true }, { label: "دائن", kind: "money", total: true }, { label: "الرصيد", kind: "money" }],
      rows: lines.map(line => [line.at, line.number ? `${lineLabel(line.kind, line.account)} ${line.displayNumber || `#${line.number}`}` : null, line.memo || null, line.account, Number(line.debit) || 0, Number(line.credit) || 0, Number(line.balance)]),
      notes: [`الرصيد الختامي ${money(lines[lines.length - 1].balance)}`] })} /></header><div className={t.tableWrap}><table className={t.registerTable}>
    <thead><tr><th>التاريخ</th><th>المستند</th><th>البيان</th><th>الحساب</th><th>مدين</th><th>دائن</th><th>الرصيد</th><th><span className={t.srOnly}>القيود</span></th></tr></thead>
    <tbody>{lines.map(line => <tr key={line.id}>
      <td>{day(line.at)}</td><td>{line.number ? `${lineLabel(line.kind, line.account)} ${line.displayNumber || `#${line.number}`}` : "—"}</td><td>{line.memo || "—"}</td><td>{line.account}</td>
      <td className={s.mono}>{line.debit ? money(line.debit) : "—"}</td><td className={s.mono}>{line.credit ? money(line.credit) : "—"}</td><td className={s.mono}>{money(line.balance)}</td>
      <td>{line.document && <TrailButton kind="finance_document" id={line.document} label="القيود" />}</td>
    </tr>)}</tbody>
  </table></div></section>;
}

function Documents({ rows, supplier }: { rows: SupplierDocument[]; supplier: string }) {
  if (!rows.length) return <div className={p.empty}><span><FileText size={28} aria-hidden="true" /></span><h2>لا توجد مستندات بعد</h2><p>تظهر هنا فواتير المشتريات والمرتجعات وسندات الصرف للمورد</p></div>;
  return <section className={t.records}><header className={t.caption}><h2>الفواتير والمرتجعات</h2><AldeemReportExport end build={() => ({ title: `مستندات المورد ${supplier}`, fileName: `مستندات-${supplier}`,
      columns: ["المستند", { label: "التاريخ", kind: "date" }, { label: "الضريبة", kind: "money" }, { label: "الإجمالي", kind: "money" }, { label: "المدفوع", kind: "money" }],
      rows: rows.map(row => [`${DOC_LABEL[row.kind] ?? row.kind} ${row.displayNumber || `#${row.number}`}`, row.at, Number(row.tax), Number(row.total), Number(row.paid)]) })} /></header><div className={t.tableWrap}><table className={t.registerTable}>
    <thead><tr><th>المستند</th><th>التاريخ</th><th>الضريبة</th><th>الإجمالي</th><th>المدفوع</th><th><span className={t.srOnly}>القيود</span></th></tr></thead>
    <tbody>{rows.map(row => <tr key={row.id}>
      <td><strong>{DOC_LABEL[row.kind] ?? row.kind} <bdi>{row.displayNumber || `#${row.number}`}</bdi></strong></td><td>{day(row.at)}</td><td className={s.mono}>{money(row.tax)}</td><td className={s.mono}>{money(row.total)}</td><td className={s.mono}>{money(row.paid)}</td>
      <td><TrailButton kind="finance_document" id={row.id} label="الحركات والقيود" /></td>
    </tr>)}</tbody>
  </table></div></section>;
}

function Items({ supplier, data, canEdit, onChanged }: { supplier: string; data: SupplierItems; canEdit: boolean; onChanged: () => void }) {
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [ask, confirmation] = useAldeemConfirm();
  async function remove(item: string, name: string) {
    if (!await ask(`إزالة ${name} من أصناف المورد؟ يبقى الصنف في المخزون ويُفصل عن هذا المورد فقط`, "إزالة الصنف")) return;
    setBusy(true); setError("");
    try { const result = await writeSupplierItemAction("delete", { supplier, item }); if (result.ok) onChanged(); else setError(result.message); }
    catch { setError("تعذر الاتصال"); } finally { setBusy(false); }
  }
  return <>
    {canEdit && <div className={s.toolbar}><button type="button" className={p.primary} onClick={() => setAdding(true)}><Plus size={16} aria-hidden="true" />إضافة صنف للمورد</button></div>}
    {error && <p className={p.error} role="alert">{error}</p>}
    {data.items.length ? <section className={t.records}><div className={t.tableWrap}><table className={t.registerTable}>
      <thead><tr><th>الصنف</th><th>كود المورد</th><th>آخر سعر</th><th>النكهة والوزن</th><th>المورد الأساسي</th><th><span className={t.srOnly}>إجراء</span></th></tr></thead>
      <tbody>{data.items.map(row => <tr key={row.item}>
        <td><strong className={s.name}>{row.name}</strong>{row.sku && <small className={s.muted} dir="ltr">{row.sku}</small>}</td><td dir="ltr" className={s.mono}>{row.supplierSku || "—"}</td>
        <td className={s.mono}>{row.lastPrice === null ? "—" : money(row.lastPrice)}</td><td>{[row.flavor, row.weight].filter(Boolean).join(" · ") || "—"}</td>
        <td>{row.isDefault ? <span className={s.badge}><Star size={12} aria-hidden="true" />أساسي</span> : "—"}</td>
        <td>{canEdit && <button type="button" className={p.action} data-tone="danger" disabled={busy} onClick={() => void remove(row.item, row.name)}><Trash2 size={14} aria-hidden="true" />إزالة</button>}</td>
      </tr>)}</tbody>
    </table></div></section>
      : <div className={p.empty}><span><PackageSearch size={28} aria-hidden="true" /></span><h2>لا توجد أصناف مرتبطة</h2><p>اربط أصناف المورد بكوده لديه وآخر سعر شراء</p></div>}
    {data.warehouses.length > 0 && <section className={p.card}><h3 className={s.subhead}>المورد المعتاد في المستودعات</h3>
      <ul className={s.contacts}>{data.warehouses.map(row => <li key={row.item + row.warehouse}><strong>{row.name}</strong><span>{row.warehouse}</span></li>)}</ul></section>}
    {adding && <AddItem supplier={supplier} onClose={() => setAdding(false)} onSaved={() => { setAdding(false); onChanged(); }} />}
    {confirmation}
  </>;
}

function AddItem({ supplier, onClose, onSaved }: { supplier: string; onClose: () => void; onSaved: () => void }) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<AldeemPurchaseItem[]>([]);
  const [item, setItem] = useState<AldeemPurchaseItem | null>(null);
  const [form, setForm] = useState({ supplierSku: "", lastPrice: "", isDefault: false, note: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [searching, setSearching] = useState(false), [searchError, setSearchError] = useState(""), [searched, setSearched] = useState("");
  useEffect(() => {
    if (query.trim().length < 2) return;
    let live = true;
    const timer = setTimeout(() => {
      setSearching(true); setSearchError("");
      searchAldeemPurchaseItems(query).then(result => { if (!live) return; if (result.ok) { setResults(result.data); setSearched(query.trim()); } else setSearchError(result.message); },
        () => { if (live) setSearchError("تعذر البحث حاول مجددًا"); }).finally(() => { if (live) setSearching(false); });
    }, 250);
    return () => { live = false; clearTimeout(timer); };
  }, [query]);
  const price = form.lastPrice.trim();
  const priceInvalid = price !== "" && !(Number(price) >= 0);
  async function save() {
    if (!item || priceInvalid) return;
    setBusy(true); setError("");
    try {
      const result = await writeSupplierItemAction("save", { supplier, item: item.id, supplierSku: form.supplierSku, lastPrice: form.lastPrice.trim() ? Number(form.lastPrice) : null, isDefault: form.isDefault, note: form.note });
      if (result.ok) onSaved(); else setError(result.message);
    } catch { setError("تعذر الاتصال"); } finally { setBusy(false); }
  }
  return <AldeemDialog open title="إضافة صنف للمورد" icon={<PackageSearch size={20} />} onClose={() => { if (!busy) onClose(); }}
    footer={<div className={p.formActions}><button type="button" className={p.secondary} onClick={onClose} disabled={busy}>إلغاء</button><button type="button" className={p.primary} disabled={busy || !item || priceInvalid} onClick={() => void save()}>{busy ? "جار الحفظ" : "حفظ"}</button></div>}>
    <div className={f.form}>
      <label className={f.field}><span className={f.label}>الصنف<em data-required="true">مطلوب</em></span>
        <input value={item ? item.name : query} placeholder="ابحث باسم الصنف أو كوده" onChange={event => { setItem(null); setQuery(event.target.value); }} /></label>
      {!item && query.trim().length < 2 && <small className={f.hint}>اكتب حرفين على الأقل للبحث</small>}
      {!item && searching && <small className={f.hint} role="status">جار البحث</small>}
      {!item && searchError && <p className={p.error} role="alert">{searchError}</p>}
      {!item && !searching && !searchError && searched && searched === query.trim() && !results.length && <small className={f.hint} role="status">لا يوجد صنف مطابق في المخزون</small>}
      {!item && query.trim().length >= 2 && results.length > 0 && <div className={s.results}>{results.slice(0, 10).map(row => <button key={row.id} type="button" onClick={() => { setItem(row); setResults([]); }}><strong>{row.name}</strong><small dir="ltr">{row.sku ?? ""}</small></button>)}</div>}
      <div className={f.grid}>
        <label className={f.field}><span className={f.label}>كود الصنف لدى المورد<em>اختياري</em></span><input dir="ltr" maxLength={80} value={form.supplierSku} onChange={event => setForm({ ...form, supplierSku: event.target.value })} /></label>
        <label className={f.field}><span className={f.label}>آخر سعر شراء<em>اختياري</em></span><input inputMode="decimal" dir="ltr" aria-invalid={priceInvalid} value={form.lastPrice} onChange={event => setForm({ ...form, lastPrice: event.target.value })} />{priceInvalid && <small className={f.invalid}>اكتب السعر بالأرقام مثل 12.50</small>}</label>
        <label className={`${f.field} ${f.wide}`}><span className={f.label}>ملاحظة<em>اختياري</em></span><input maxLength={300} value={form.note} onChange={event => setForm({ ...form, note: event.target.value })} /></label>
      </div>
      <label className={s.check}><input type="checkbox" checked={form.isDefault} onChange={event => setForm({ ...form, isDefault: event.target.checked })} />المورد الأساسي لهذا الصنف</label>
      {error && <p className={p.error} role="alert">{error}</p>}
    </div>
  </AldeemDialog>;
}

type DiscountSummary = { id: string; number: number; name: string; kind: DiscountKind; scope: DiscountScope; scopeValue: string; items: number; mode: "percent" | "amount"; value: number; startsOn: string | null; endsOn: string | null; active: boolean; approved: boolean; live: boolean };
function SupplierDiscounts({ rows }: { rows: DiscountSummary[] }) {
  if (!rows.length) return <div className={p.empty}><span><Percent size={28} aria-hidden="true" /></span><h2>لا توجد خصومات لهذا المورد</h2><p>تُضاف خصومات المورد من صفحة الخصومات وتنطبق على فواتير الشراء بعد اعتمادها</p></div>;
  return <div className={p.grid}>{rows.map(row => <article key={row.id} className={p.card}>
    <div className={p.cardHead}><span className={p.badgeIcon} aria-hidden="true"><Percent size={18} /></span><div className={p.cardTitle}><h3>{row.name}</h3><p>{DISCOUNT_KIND[row.kind].label} · {DISCOUNT_SCOPE[row.scope]}{row.scopeValue ? ` ${row.scopeValue}` : row.items ? ` (${count(row.items)})` : ""}</p></div></div>
    <div className={p.chips}><span className={p.chip}>{row.mode === "percent" ? `${row.value}%` : `${money(row.value)} ر.س`}</span>
      <span className={p.chip} data-tone={row.live ? "green" : "muted"}>{row.live ? "يعمل الآن" : !row.approved ? "بانتظار الاعتماد" : !row.active ? "موقوف" : "خارج الفترة"}</span>
      {(row.startsOn || row.endsOn) && <span className={p.chip}>{day(row.startsOn)} – {day(row.endsOn)}</span>}</div>
  </article>)}</div>;
}

function SupplierForm({ value, onClose, onSaved }: { value: Record<string, unknown>; onClose: () => void; onSaved: () => void }) {
  const base = { ...blankSupplier(), ...value } as Record<string, unknown> & { address: Record<string, string> };
  const [form, setForm] = useState(base);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const request = useRef<{ key: string; id: string } | null>(null);
  const set = (key: string, next: unknown) => setForm(current => ({ ...current, [key]: next }));
  const setAddress = (key: string, next: string) => setForm(current => ({ ...current, address: { ...current.address, [key]: next } }));
  const [touched, setTouched] = useState(false);
  const tax = String(form.taxNumber ?? "").trim();
  const taxInvalid = tax !== "" && !/^3\d{13}3$/.test(tax);
  // The database refuses a tax number another supplier holds; the answer shows under the field, not below the long form
  const taxTaken = error.includes("الرقم الضريبي") ? error : "";
  async function save() {
    setTouched(true);
    if (!String(form.name ?? "").trim() || taxInvalid) return;
    setBusy(true); setError("");
    const command = { action: "supplier", payload: { ...form, name: String(form.name).trim(), taxNumber: tax } };
    const key = JSON.stringify(command);
    if (request.current?.key !== key) request.current = { key, id: crypto.randomUUID() };
    try {
      const result = await actPurchases("khayal-aldeem", command, request.current.id);
      if (result.ok) onSaved(); else setError(result.message);
    } catch { setError("تعذر الاتصال حاول مجددًا"); } finally { setBusy(false); }
  }
  const text = (key: string, label: string, options: { required?: boolean; ltr?: boolean; max?: number; wide?: boolean; placeholder?: string } = {}) =>
    <label className={`${f.field} ${options.wide ? f.wide : ""}`}><span className={f.label}>{label}{options.required ? <em data-required="true">مطلوب</em> : <em>اختياري</em>}</span>
      <input dir={options.ltr ? "ltr" : undefined} maxLength={options.max ?? 160} value={String(form[key] ?? "")} placeholder={options.placeholder} onChange={event => set(key, event.target.value)} /></label>;
  return <AldeemDialog open title={Number(value.revision) ? `تعديل ${String(value.name)}` : "مورد جديد"} subtitle="بيانات المورد في فواتير المشتريات وكشف حسابه" icon={<Truck size={20} />} size="lg"
    onClose={() => { if (!busy) onClose(); }}
    footer={<div className={p.formActions}><button type="button" className={p.secondary} onClick={onClose} disabled={busy}>إلغاء</button>
      <button type="button" className={p.primary} disabled={busy || taxInvalid} onClick={() => void save()}>{busy ? "جار الحفظ" : "حفظ المورد"}</button></div>}>
    <div className={f.form}>
      <div className={f.grid}>
        {text("name", "اسم المورد", { required: true, wide: true })}
        {touched && !String(form.name ?? "").trim() && <small className={`${f.invalid} ${f.wide}`}>اكتب اسم المورد</small>}
        <label className={f.field}><span className={f.label}>الرقم الضريبي<em>اختياري</em></span>
          <input dir="ltr" inputMode="numeric" maxLength={15} value={tax} aria-invalid={taxInvalid || !!taxTaken} placeholder="3xxxxxxxxxxxxx3" onChange={event => { set("taxNumber", event.target.value.replace(/\D/g, "")); if (taxTaken) setError(""); }} />
          {taxInvalid && <small className={f.invalid}>الرقم الضريبي 15 رقمًا يبدأ وينتهي بالرقم 3</small>}
          {taxTaken && <small className={f.invalid} role="alert">{taxTaken}</small>}</label>
        {text("commercialRegistration", "السجل التجاري", { ltr: true, max: 50 })}
        {text("phone", "الهاتف", { ltr: true, max: 30 })}
        {text("mobile", "الجوال", { ltr: true, max: 30 })}
        {text("email", "البريد الإلكتروني", { ltr: true, max: 200 })}
        {text("number", "رقم المورد لديكم", { ltr: true, max: 80 })}
      </div>
      <h3 className={s.subhead}>العنوان الوطني</h3>
      <div className={f.grid}>
        {(["city", "district", "street", "building", "postal", "additional"] as const).map(key => <label key={key} className={f.field}><span className={f.label}>{{ city: "المدينة", district: "الحي", street: "الشارع", building: "رقم المبنى", postal: "الرمز البريدي", additional: "الرقم الإضافي" }[key]}<em>اختياري</em></span>
          <input maxLength={key === "street" ? 200 : 100} value={form.address?.[key] ?? ""} onChange={event => setAddress(key, event.target.value)} /></label>)}
      </div>
      <label className={`${f.field} ${f.wide}`}><span className={f.label}>شروط الدفع والملاحظات<em>اختياري</em></span><textarea maxLength={5000} value={String(form.note ?? "")} onChange={event => set("note", event.target.value)} placeholder="مثل السداد خلال 30 يومًا من الفاتورة" /></label>
      <label className={s.check}><input type="checkbox" checked={!!form.active} onChange={event => set("active", event.target.checked)} />مورد نشط</label>
      {error && !taxTaken && <p className={p.error} role="alert">{error}</p>}
    </div>
  </AldeemDialog>;
}

function PaymentDialog({ supplier, onClose, onPaid }: { supplier: { id: string; name: string }; onClose: () => void; onPaid: () => void }) {
  const [accounts, setAccounts] = useState<{ id: string; name: string; code: string; balance: number }[] | null>(null);
  const [form, setForm] = useState({ accountId: "", amount: "", date: today(), note: "" });
  // The payment settles one open invoice, the oldest by default; «دفعة مقدمة» books it on the supplier's advance account instead
  const [invoices, setInvoices] = useState<SupplierOpenInvoice[] | null>(null);
  const [invoiceId, setInvoiceId] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const request = useRef<{ key: string; id: string } | null>(null);
  useEffect(() => {
    let live = true;
    getAldeemPurchaseDefaults().then(result => { if (live) { if (result.ok) setAccounts(result.data.accounts.filter(row => row.active)); else setError(result.message); } }, () => { if (live) setError("تعذر الاتصال"); });
    readSupplierOpenInvoicesAction(supplier.id).then(result => { if (!live) return; if (result.ok) { setInvoices(result.data); setInvoiceId(result.data[0]?.id ?? ""); } else { setInvoices([]); setError(result.message); } }, () => { if (live) { setInvoices([]); setError("تعذر الاتصال"); } });
    return () => { live = false; };
  }, [supplier.id]);
  const invoice = invoices?.find(row => row.id === invoiceId) ?? null;
  const amount = Number(form.amount);
  const overInvoice = !!invoice && amount > 0 && Math.round(amount * 100) > Math.round(Number(invoice.outstanding) * 100);
  const amountInvalid = form.amount.trim() !== "" && !(amount > 0);
  async function pay() {
    if (!form.accountId || !(amount > 0) || overInvoice || invoices === null) return;
    setBusy(true); setError("");
    const command = { action: "payment", payload: { supplierId: supplier.id, invoiceId: invoice?.id ?? null, accountId: form.accountId, amount: Math.round(amount * 100) / 100, date: invoice ? today() : form.date, note: form.note.trim() || `سداد للمورد ${supplier.name}` } };
    const key = JSON.stringify(command);
    if (request.current?.key !== key) request.current = { key, id: crypto.randomUUID() };
    try {
      const result = await actPurchases("khayal-aldeem", command, request.current.id);
      if (result.ok) onPaid(); else setError(result.message);
    } catch { setError("تعذر الاتصال حاول مجددًا"); } finally { setBusy(false); }
  }
  return <AldeemDialog open title={`سداد دفعة لـ ${supplier.name}`} subtitle="يُقيد السداد على حساب المورد ويخرج من حساب الخزينة المختار" icon={<Wallet size={20} />}
    onClose={() => { if (!busy) onClose(); }}
    footer={<div className={p.formActions}><button type="button" className={p.secondary} onClick={onClose} disabled={busy}>إلغاء</button>
      <button type="button" className={p.primary} disabled={busy || !form.accountId || !(amount > 0) || overInvoice || invoices === null} onClick={() => void pay()}>{busy ? "جار التسجيل" : "تسجيل السداد"}</button></div>}>
    <div className={f.form}><div className={f.grid}>
      <label className={`${f.field} ${f.wide}`}><span className={f.label}>من حساب<em data-required="true">مطلوب</em></span>
        <select value={form.accountId} disabled={!accounts} onChange={event => setForm({ ...form, accountId: event.target.value })}>
          <option value="">{accounts ? "اختر الصندوق أو البنك" : "جار التحميل"}</option>
          {(accounts ?? []).map(row => <option key={row.id} value={row.id}>{row.code} · {row.name} · الرصيد {money(row.balance)}</option>)}</select>
          {accounts && !accounts.length && <small className={f.hint}>لا يوجد صندوق أو بنك فعال أضفه من الخزينة أولًا</small>}</label>
      <label className={`${f.field} ${f.wide}`}><span className={f.label}>عن فاتورة</span>
        <select value={invoiceId} disabled={invoices === null} onChange={event => setInvoiceId(event.target.value)}>
          {invoices === null ? <option value="">جار التحميل</option> : null}
          {(invoices ?? []).map(row => <option key={row.id} value={row.id}>{row.displayNumber || `#${row.number}`} · {day(row.at)} · المتبقي {money(row.outstanding)}</option>)}
          {invoices !== null && <option value="">دفعة مقدمة بدون فاتورة</option>}</select>
        <small className={f.hint}>{invoice ? `يُخصم من المتبقي على الفاتورة ${money(invoice.outstanding)} ر.س` : invoices?.length ? "تُقيد دفعة مقدمة على حساب المورد وتُخصم من فواتيره لاحقًا" : invoices ? "لا توجد فواتير مفتوحة لهذا المورد فتُقيد دفعة مقدمة" : ""}</small></label>
      <label className={f.field}><span className={f.label}>المبلغ<em data-required="true">مطلوب</em></span><input inputMode="decimal" dir="ltr" aria-invalid={amountInvalid || overInvoice} value={form.amount} onChange={event => setForm({ ...form, amount: event.target.value })} />{amountInvalid && <small className={f.invalid}>اكتب مبلغًا أكبر من صفر بالأرقام</small>}{overInvoice && invoice && <small className={f.invalid}>المبلغ أكبر من المتبقي على الفاتورة {money(invoice.outstanding)}</small>}
        {invoice && !form.amount && <button type="button" className={s.fillAmount} onClick={() => setForm({ ...form, amount: String(Number(invoice.outstanding)) })}>سداد كامل المتبقي</button>}</label>
      {/* Settling an invoice posts today in the finance ledger; only an advance takes a chosen date */}
      {invoice ? null : <label className={f.field}><span className={f.label}>التاريخ</span><input type="date" value={form.date} max={today()} onChange={event => setForm({ ...form, date: event.target.value })} /></label>}
      <label className={`${f.field} ${f.wide}`}><span className={f.label}>البيان<em>اختياري</em></span><input maxLength={500} value={form.note} onChange={event => setForm({ ...form, note: event.target.value })} /></label>
    </div>{error && <p className={p.error} role="alert">{error}</p>}</div>
  </AldeemDialog>;
}
