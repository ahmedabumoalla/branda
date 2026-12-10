"use client";

import { useEffect, useMemo, useState } from "react";
import { HandCoins, PackageMinus, Plus, Search, ShoppingBag, UsersRound } from "lucide-react";
import { usePageCan } from "@/components/aldeem/people/page-capability";
import { TrailButton } from "@/components/aldeem/trail/record-trail";
import { readAldeemFamiliesAction, readAldeemFamilyOptionsAction, readAldeemFamilyReturnsAction, readAldeemFamilySalesAction, readAldeemFamilySettlementsAction } from "@/app/actions/aldeem-families";
import {
  FAMILY_MODES, SETTLEMENT_STATUS, familyDate, familyMoney, familyQty,
  type FamilyOptions, type FamilyReturnRow, type FamilyRow, type FamilySalesReport, type FamilySettlementRow,
} from "@/lib/aldeem/families";
import { AldeemReportExport } from "@/components/aldeem/report-export";
import { periodLabel } from "@/lib/export/aldeem-report";
import { useAldeemConfirm } from "@/components/aldeem/use-confirm";
import { FamilyEditor, FamilyWindow, PayDialog, ReturnDialog, useFamilyWrite } from "./family-dialogs";
import p from "@/components/aldeem/people/people.module.css";
import t from "@/components/erp/hr/employee-register.module.css";
import s from "./families.module.css";

export type FamilySection = "producer-accounts" | "producer-sales" | "producer-returns" | "producer-settlements";
const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Riyadh" }).format(new Date());
const monthStart = () => today().slice(0, 8) + "01";

/** The productive family pages: accounts (families and their files), sales by branch, returns and settlements */
export function AldeemFamiliesWorkspace({ section }: { section: FamilySection }) {
  const [options, setOptions] = useState<FamilyOptions | null>(null);
  const [version, setVersion] = useState(0);
  useEffect(() => {
    let live = true;
    readAldeemFamilyOptionsAction().then(result => { if (live && result.ok) setOptions(result.data); }, () => undefined);
    return () => { live = false; };
  }, [version]);
  const changed = () => setVersion(value => value + 1);
  if (section === "producer-sales") return <FamilySales />;
  if (section === "producer-settlements") return <FamilySettlements options={options} version={version} onChanged={changed} />;
  if (section === "producer-returns") return <FamilyReturns options={options} version={version} onChanged={changed} />;
  return <FamilyAccounts options={options} version={version} onChanged={changed} />;
}

function FamilyAccounts({ options, version, onChanged }: { options: FamilyOptions | null; version: number; onChanged: () => void }) {
  const accounts = usePageCan("producer-accounts");
  const [rows, setRows] = useState<FamilyRow[] | null>(null);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);
  const [dialog, setDialog] = useState<"new" | null>(null);
  useEffect(() => {
    let live = true;
    readAldeemFamiliesAction().then(result => { if (!live) return; if (result.ok) setRows(result.data); else setError(result.message); }, () => { if (live) setError("تعذر الاتصال"); });
    return () => { live = false; };
  }, [version]);
  const term = query.trim();
  const visible = (rows ?? []).filter(row => !term || row.name.includes(term) || row.phone.includes(term) || (row.city ?? "").includes(term));
  const owed = visible.reduce((sum, row) => sum + row.owed, 0);

  return <div className={p.page} dir="rtl">
    <header className={p.hero}>
      <div className={p.heroText}>
        <span className={p.eyebrow}><UsersRound size={16} aria-hidden="true" />الأسر المنتجة</span>
        <h1>حسابات الأسر المنتجة</h1>
        <p>ملف كل أسرة ومنتجاتها واستلاماتها ومبيعاتها في الفروع وكشف حسابها وتسوياتها</p>
      </div>
      <div className={p.heroActions}>
        {accounts.can("create") && options?.can.create && <button type="button" className={p.heroButton} onClick={() => setDialog("new")}><Plus size={18} aria-hidden="true" />أسرة جديدة</button>}
      </div>
    </header>
    <section className={p.stats} aria-label="ملخص">
      <article className={p.stat}><span><UsersRound size={21} aria-hidden="true" /></span><div><strong>{rows ? rows.filter(row => row.active).length.toLocaleString("ar-SA") : "—"}</strong><small>أسرة فعالة</small></div></article>
      <article className={p.stat}><span><HandCoins size={21} aria-hidden="true" /></span><div><strong>{rows ? familyMoney(owed) : "—"}</strong><small>المستحق للأسر</small></div></article>
    </section>
    <div className={`${s.toolbar} ${s.spread}`}>
      <label className={p.search}><Search size={18} aria-hidden="true" /><input type="search" value={query} placeholder="اسم الأسرة أو الجوال أو المدينة" aria-label="بحث في الأسر" onChange={event => setQuery(event.target.value)} /></label>
      <AldeemReportExport end disabled={!visible.length} build={() => ({ title: "حسابات الأسر المنتجة", filters: [query.trim() ? `البحث: ${query.trim()}` : null],
        columns: ["الرقم", "الأسرة", "الجوال", "المدينة", "التسوية", { label: "المنتجات", kind: "number" }, { label: "إجمالي الاستلام", kind: "money", total: true }, { label: "المستحق", kind: "money", total: true }, { label: "تسويات بانتظار السداد", kind: "money", total: true }, { label: "آخر استلام", kind: "datetime" }],
        rows: visible.map(row => [row.number, row.name, row.phone, row.city, FAMILY_MODES[row.mode], row.items, Number(row.received), Number(row.owed), Number(row.approvedUnpaid), row.lastReceipt]) })} />
    </div>
    {error && <p className={p.error} role="alert">{error}</p>}
    {!rows && !error ? <div className={p.skeleton} style={{ height: 220 }} role="status" aria-label="جار تحميل الأسر" aria-busy="true" />
      : visible.length ? <section className={t.records}>
        <header className={t.caption}><h2>الأسر المنتجة</h2><span>{visible.length.toLocaleString("ar-SA")}</span></header>
        <div className={t.tableWrap}><table className={t.registerTable}>
          <thead><tr><th>الأسرة</th><th>الجوال</th><th>التسوية</th><th>المنتجات</th><th>إجمالي الاستلام</th><th>المستحق</th><th>آخر استلام</th><th>الحالة</th></tr></thead>
          <tbody>{visible.map(row => <tr key={row.id} className={t.row} onClick={() => setOpenId(row.id)}>
            <td><button type="button" className={t.person} onClick={() => setOpenId(row.id)}><span className={t.avatar} aria-hidden="true">{row.name.slice(0, 1)}</span><span><strong>{row.name}</strong><small>{row.city ?? `أسرة ${row.number}`}</small></span></button></td>
            <td dir="ltr" className={t.phone}>{row.phone || "—"}</td><td>{FAMILY_MODES[row.mode]}</td><td>{row.items.toLocaleString("ar-SA")}</td>
            <td className={s.money}>{familyMoney(row.received)}</td><td className={`${s.money} ${s.owed}`}>{familyMoney(row.owed)}</td>
            <td className={s.muted}>{familyDate(row.lastReceipt)}</td><td><span className={t.status} data-active={row.active}>{row.active ? "فعالة" : "موقوفة"}</span></td>
          </tr>)}</tbody>
        </table></div>
      </section>
      : rows && <div className={p.empty}><span><UsersRound size={28} aria-hidden="true" /></span><h2>{rows.length ? "لا توجد نتائج مطابقة" : "لا توجد أسر منتجة بعد"}</h2><p>أضف الأسرة ثم منتجاتها وتدخل الأسرة صفحتها برقم جوالها</p></div>}
    {dialog === "new" && <FamilyEditor onClose={() => setDialog(null)} onDone={id => { setDialog(null); onChanged(); setOpenId(id); }} />}
    {openId && <FamilyWindow id={openId} options={options} initialTab="summary" onClose={() => setOpenId(null)} onChanged={onChanged} />}
  </div>;
}

/** «مرتجعات الأسر»: the returns register (every return document, newest first) and the return form */
function FamilyReturns({ options, version, onChanged }: { options: FamilyOptions | null; version: number; onChanged: () => void }) {
  const returns = usePageCan("producer-returns");
  const [rows, setRows] = useState<FamilyReturnRow[] | null>(null);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [creating, setCreating] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    readAldeemFamilyReturnsAction().then(result => { if (!live) return; if (result.ok) { setRows(result.data); setError(""); } else setError(result.message); }, () => { if (live) setError("تعذر الاتصال"); });
    return () => { live = false; };
  }, [version]);
  const term = query.trim();
  const visible = (rows ?? []).filter(row => !term || row.family.includes(term) || row.warehouse.includes(term) || row.reason.includes(term) || String(row.number).includes(term));
  const total = visible.reduce((sum, row) => sum + Number(row.total), 0);
  const canReturn = returns.can("return") && !!options?.can.return && !!options.warehouses.some(w => w.issue);
  return <div className={p.page} dir="rtl">
    <header className={p.hero}>
      <div className={p.heroText}>
        <span className={p.eyebrow}><PackageMinus size={16} aria-hidden="true" />الأسر المنتجة</span>
        <h1>مرتجعات الأسر</h1>
        <p>إرجاع منتجات الأسر من مستودعات الفروع بسبب واضح ويُخصم مبلغها من مستحقات الأسرة</p>
      </div>
      {canReturn && <div className={p.heroActions}><button type="button" className={p.heroButton} onClick={() => setCreating(true)}><PackageMinus size={18} aria-hidden="true" />إرجاع لأسرة</button></div>}
    </header>
    <section className={p.stats} aria-label="ملخص">
      <article className={p.stat}><span><PackageMinus size={21} aria-hidden="true" /></span><div><strong>{rows ? visible.length.toLocaleString("ar-SA") : "—"}</strong><small>مرتجع</small></div></article>
      <article className={p.stat}><span><HandCoins size={21} aria-hidden="true" /></span><div><strong>{rows ? familyMoney(total) : "—"}</strong><small>قيمة المرتجعات المخصومة</small></div></article>
    </section>
    <div className={`${s.toolbar} ${s.spread}`}>
      <label className={p.search}><Search size={18} aria-hidden="true" /><input type="search" value={query} placeholder="الأسرة أو المستودع أو السبب أو الرقم" aria-label="بحث في المرتجعات" onChange={event => setQuery(event.target.value)} /></label>
      <AldeemReportExport end disabled={!visible.length} build={() => ({ title: "مرتجعات الأسر", filters: [term ? `البحث: ${term}` : null],
        columns: ["الرقم", { label: "التاريخ", kind: "datetime" }, "الأسرة", "المستودع", "السبب", { label: "الأصناف", kind: "number" }, { label: "القيمة", kind: "money", total: true }, "بواسطة"],
        rows: visible.map(row => [`#${row.number}`, row.at, row.family, row.warehouse, row.reason, row.lines, Number(row.total), row.by]) })} />
    </div>
    {error && <div className={s.errorRow} role="alert"><span>{error}</span></div>}
    {!rows && !error ? <div className={p.skeleton} style={{ height: 220 }} role="status" aria-label="جار تحميل المرتجعات" aria-busy="true" />
      : visible.length ? <section className={t.records}>
        <header className={t.caption}><h2>سجل المرتجعات</h2><span>{visible.length.toLocaleString("ar-SA")}</span></header>
        <div className={t.tableWrap}><table className={t.registerTable}>
          <thead><tr><th>الرقم</th><th>التاريخ</th><th>الأسرة</th><th>المستودع</th><th>السبب</th><th>الأصناف</th><th>القيمة</th><th>بواسطة</th></tr></thead>
          <tbody>{visible.map(row => <tr key={row.id} className={t.row} onClick={() => setOpenId(row.familyId)}>
            <td>#{row.number}</td><td className={s.muted}>{familyDate(row.at)}</td><td><button type="button" className={t.person} onClick={event => { event.stopPropagation(); setOpenId(row.familyId); }}><span><strong>{row.family}</strong></span></button></td>
            <td>{row.warehouse}</td><td>{row.reason}</td><td>{row.lines.toLocaleString("ar-SA")}</td><td className={s.money}>{familyMoney(row.total)}</td><td className={s.muted}>{row.by}</td>
          </tr>)}</tbody>
        </table></div>
        <footer className={t.pager}>إجمالي المعروض {familyMoney(total)} ر.س</footer>
      </section>
      : rows && <div className={p.empty}><span><PackageMinus size={28} aria-hidden="true" /></span><h2>{rows.length ? "لا توجد نتائج مطابقة" : "لا توجد مرتجعات بعد"}</h2><p>{canReturn ? "سجل أول إرجاع لأسرة من زر إرجاع لأسرة" : "تظهر هنا مرتجعات منتجات الأسر"}</p></div>}
    {creating && options && <ReturnDialog options={options} onClose={() => setCreating(false)} onDone={() => { setCreating(false); onChanged(); }} />}
    {openId && <FamilyWindow id={openId} options={options} initialTab="returns" onClose={() => setOpenId(null)} onChanged={onChanged} />}
  </div>;
}

function FamilySales() {
  const [period, setPeriod] = useState({ from: monthStart(), to: today() });
  const [data, setData] = useState<FamilySalesReport | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let live = true;
    readAldeemFamilySalesAction(period.from, period.to).then(result => { if (!live) return; if (result.ok) { setData(result.data); setError(""); } else setError(result.message); }, () => { if (live) setError("تعذر الاتصال"); });
    return () => { live = false; };
  }, [period]);
  const flat = useMemo(() => (data?.rows ?? []).flatMap(family => family.rows.map(row => ({ family: family.family, ...row }))), [data]);
  const value = flat.reduce((sum, row) => sum + row.value, 0);
  return <div className={p.page} dir="rtl">
    <header className={p.hero}><div className={p.heroText}>
      <span className={p.eyebrow}><ShoppingBag size={16} aria-hidden="true" />الأسر المنتجة</span>
      <h1>مبيعات الأسر</h1><p>مبيعات منتجات كل أسرة في كل فرع للفترة المختارة بعد خصم المرتجعات</p></div></header>
    <div className={s.toolbar}>
      <label className={s.field}>من<input type="date" value={period.from} max={period.to} onChange={event => setPeriod({ ...period, from: event.target.value })} /></label>
      <label className={s.field}>إلى<input type="date" value={period.to} min={period.from} onChange={event => setPeriod({ ...period, to: event.target.value })} /></label>
      <AldeemReportExport end disabled={!flat.length} build={() => ({ title: "مبيعات الأسر", fileName: `مبيعات-الأسر-${period.from}-${period.to}`, period: periodLabel(period.from, period.to),
        columns: ["الأسرة", "الفرع", "المنتج", { label: "الكمية", kind: "quantity", total: true }, { label: "القيمة قبل الضريبة", kind: "money", total: true }], rows: flat.map(row => [row.family, row.branch, row.item, Number(row.quantity), Number(row.value)]) })} />
    </div>
    {error && <p className={p.error} role="alert">{error}</p>}
    {!data && !error ? <div className={p.skeleton} style={{ height: 200 }} role="status" aria-label="جار تحميل مبيعات الأسر" aria-busy="true" />
      : flat.length ? <section className={t.records}>
        <header className={t.caption}><h2>المبيعات حسب الأسرة والفرع</h2><span>{familyMoney(value)} ر.س</span></header>
        <div className={t.tableWrap}><table className={t.registerTable}><thead><tr><th>الأسرة</th><th>الفرع</th><th>المنتج</th><th>الكمية</th><th>القيمة قبل الضريبة</th></tr></thead>
          <tbody>{flat.map((row, index) => <tr key={index}><td><strong>{row.family}</strong></td><td>{row.branch}</td><td>{row.item}</td><td>{familyQty(row.quantity)}</td><td className={s.money}>{familyMoney(row.value)}</td></tr>)}</tbody></table></div>
      </section>
      : data && <div className={p.empty}><span><ShoppingBag size={28} aria-hidden="true" /></span><h2>لا توجد مبيعات في هذه الفترة</h2><p>غيّر الفترة لعرض مبيعات أخرى</p></div>}
  </div>;
}

function FamilySettlements({ options, version, onChanged }: { options: FamilyOptions | null; version: number; onChanged: () => void }) {
  const settlements = usePageCan("producer-settlements");
  const [rows, setRows] = useState<FamilySettlementRow[] | null>(null);
  const [error, setError] = useState("");
  const [filter, setFilter] = useState<"" | "approved" | "paid" | "cancelled">("approved");
  const [paying, setPaying] = useState<FamilySettlementRow | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const { run, busy, message } = useFamilyWrite();
  const [ask, confirmation] = useAldeemConfirm();
  async function reverse(row: FamilySettlementRow) {
    if (!await ask(`عكس سداد التسوية رقم ${row.number} للأسرة ${row.family} بمبلغ ${familyMoney(row.amount)} ر.س؟ يعود المبلغ إلى ${row.account ?? "الحساب"} وتعود التسوية بانتظار السداد`, "عكس السداد")) return;
    if (await run("reverse_payment", { id: row.id, revision: row.revision }, "تم عكس السداد وعادت التسوية بانتظار السداد")) onChanged();
  }
  async function cancel(row: FamilySettlementRow) {
    if (!await ask(`إلغاء التسوية رقم ${row.number} للأسرة ${row.family} بمبلغ ${familyMoney(row.amount)} ر.س؟ يعود المبلغ مستحقًا للأسرة`, "إلغاء التسوية")) return;
    if (await run("cancel_settlement", { id: row.id, revision: row.revision }, "تم إلغاء التسوية")) onChanged();
  }
  useEffect(() => {
    let live = true;
    readAldeemFamilySettlementsAction().then(result => { if (!live) return; if (result.ok) setRows(result.data); else setError(result.message); }, () => { if (live) setError("تعذر الاتصال"); });
    return () => { live = false; };
  }, [version]);
  const visible = (rows ?? []).filter(row => !filter || row.status === filter);
  const waiting = (rows ?? []).filter(row => row.status === "approved").reduce((sum, row) => sum + row.amount, 0);
  const canPay = settlements.can("pay") && !!options?.can.pay;
  const canApprove = settlements.can("approve") && !!options?.can.approve;
  return <div className={p.page} dir="rtl">
    <header className={p.hero}><div className={p.heroText}>
      <span className={p.eyebrow}><HandCoins size={16} aria-hidden="true" />الأسر المنتجة</span>
      <h1>تسويات الأسر</h1><p>اعتماد مبالغ الأسر ثم سدادها من صندوق أو بنك بواسطة موظف غير الذي اعتمدها وكل سداد له قيده</p></div></header>
    <section className={p.stats} aria-label="ملخص"><article className={p.stat}><span><HandCoins size={21} aria-hidden="true" /></span><div><strong>{rows ? familyMoney(waiting) : "—"}</strong><small>معتمد بانتظار السداد</small></div></article></section>
    <div className={`${p.filters} ${s.wrapFilters}`} role="group" aria-label="حالة التسوية">{(["approved", "paid", "cancelled", ""] as const).map(value =>
      <button key={value || "all"} type="button" aria-pressed={filter === value} onClick={() => setFilter(value)}>{value ? SETTLEMENT_STATUS[value].label : "الكل"}</button>)}</div>
    {canApprove && <p className={s.muted}>لاعتماد تسوية جديدة افتح ملف الأسرة من «حسابات الأسر» واضغط اعتماد تسوية</p>}
    {(error || message) && <p className={error || message?.error ? p.error : p.notice} role="status">{error || message?.text}</p>}
    {!rows && !error ? <div className={p.skeleton} style={{ height: 200 }} role="status" aria-label="جار تحميل التسويات" aria-busy="true" />
      : visible.length ? <section className={t.records}>
        <header className={t.caption}><h2>التسويات</h2><span>{visible.length.toLocaleString("ar-SA")}</span>
          <AldeemReportExport end build={() => ({ title: "تسويات الأسر", filters: [`الحالة: ${filter ? SETTLEMENT_STATUS[filter].label : "الكل"}`],
            columns: ["الرقم", "الأسرة", "ملاحظة", { label: "المبلغ", kind: "money", total: true }, "الحالة", "اعتمدها", { label: "تاريخ الاعتماد", kind: "datetime" }, "سددها", { label: "تاريخ السداد", kind: "datetime" }, "الحساب"],
            rows: visible.map(row => [`#${row.number}`, row.family, row.note || null, Number(row.amount), SETTLEMENT_STATUS[row.status].label, row.approvedBy, row.approvedAt, row.paidBy ?? null, row.paidAt ?? null, row.account ?? null]) })} /></header>
        <div className={t.tableWrap}><table className={t.registerTable}><thead><tr><th>الرقم</th><th>الأسرة</th><th>المبلغ</th><th>الحالة</th><th>الاعتماد</th><th>السداد</th><th><span className={t.srOnly}>إجراء</span></th></tr></thead>
          <tbody>{visible.map(row => <tr key={row.id}>
            <td>#{row.number}</td><td><button type="button" className={t.person} onClick={() => setOpenId(row.familyId)}><span><strong>{row.family}</strong>{row.note && <small>{row.note}</small>}</span></button></td>
            <td className={s.money}>{familyMoney(row.amount)}</td><td><span className={s.state} data-tone={SETTLEMENT_STATUS[row.status].tone}>{SETTLEMENT_STATUS[row.status].label}</span></td>
            <td className={s.muted}>{row.approvedBy} · {familyDate(row.approvedAt)}</td><td className={s.muted}>{row.paidAt ? `${row.paidBy} · ${familyDate(row.paidAt)}${row.account ? ` · ${row.account}` : ""}` : "—"}</td>
            <td>{row.status === "paid" && row.financeId ? <span className={s.rowActions}><TrailButton kind="finance_document" id={row.financeId} label="القيود" />{canPay && <button type="button" className={s.ghost} data-tone="danger" disabled={busy} onClick={() => void reverse(row)}>عكس السداد</button>}</span>
              : row.status === "approved" && <span className={s.rowActions}>
                {canPay && <button type="button" className={s.ghost} disabled={row.mine && !options?.can.owner} title={row.mine && !options?.can.owner ? "يسدد التسوية موظف غير الذي اعتمدها" : undefined} onClick={() => setPaying(row)}>سداد</button>}
                {canApprove && <button type="button" className={s.ghost} data-tone="danger" disabled={busy} onClick={() => void cancel(row)}>إلغاء</button>}
              </span>}</td>
          </tr>)}</tbody></table></div>
      </section>
      : rows && <div className={p.empty}><span><HandCoins size={28} aria-hidden="true" /></span><h2>لا توجد تسويات</h2><p>تظهر هنا تسويات الأسر المعتمدة والمسددة</p></div>}
    {paying && options && <PayDialog settlement={paying} accounts={options.accounts} onClose={() => setPaying(null)} onDone={() => { setPaying(null); onChanged(); }} />}
    {openId && <FamilyWindow id={openId} options={options} initialTab="settlements" onClose={() => setOpenId(null)} onChanged={onChanged} />}
    {confirmation}
  </div>;
}
