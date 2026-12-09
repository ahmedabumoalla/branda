"use client";

import { useEffect, useRef, useState } from "react";
import { AlarmClock, CircleAlert, Eye, HandCoins, RefreshCw, Search, UsersRound, Wallet, X } from "lucide-react";
import { readAldeemCustomerBalances, type AldeemBalances } from "@/app/actions/aldeem-customer-balances";
import { readAldeemCustomerAccount } from "@/app/actions/aldeem-pos";
import type { AldeemCustomerAccount } from "@/lib/aldeem/pos";
import { Modal } from "@/components/aldeem/aldeem-modal";
import customerDesign from "@/components/finance/aldeem-customer-form.module.css";
import { AldeemCustomerAccountView } from "./aldeem-customer-account";
import styles from "./aldeem-sales-register.module.css";
import { AldeemReportExport } from "@/components/aldeem/report-export";
import { collectPages, type AldeemReport } from "@/lib/export/aldeem-report";

type Filter = "due" | "overdue" | "credit" | "all";
const filters: [Filter, string][] = [["due", "عليهم رصيد"], ["overdue", "متأخرون عن السداد"], ["credit", "مفعّل لهم الآجل"], ["all", "كل العملاء"]];
const locale = "ar-SA-u-nu-latn";
const money = new Intl.NumberFormat(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format;
const count = new Intl.NumberFormat(locale).format;
const day = new Intl.DateTimeFormat(locale, { dateStyle: "medium", calendar: "gregory", timeZone: "Asia/Riyadh" }).format;

/** «أرصدة العملاء»: what each customer owes from the ledger, their credit limit, what is still available and overdue invoices */
export function AldeemCustomerBalances() {
  const [filter, setFilter] = useState<Filter>("due");
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [data, setData] = useState<AldeemBalances | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [reload, setReload] = useState(0);
  const [account, setAccount] = useState<AldeemCustomerAccount | null>(null);
  const [opening, setOpening] = useState<string | null>(null);
  const loaded = useRef(0);
  const ticket = useRef(0);

  async function load(more: boolean) {
    const mine = ++ticket.current;
    setLoading(true); setError("");
    try {
      const result = await readAldeemCustomerBalances({ query, filter, offset: more ? loaded.current : 0 });
      if (mine !== ticket.current) return;
      if (!result.ok) { setError(result.message); return; }
      setData(previous => { const next = more && previous ? { ...result.data, rows: [...previous.rows, ...result.data.rows] } : result.data; loaded.current = next.rows.length; return next; });
    } catch { if (mine === ticket.current) setError("تعذر تحميل أرصدة العملاء أعد المحاولة"); }
    finally { if (mine === ticket.current) setLoading(false); }
  }
  useEffect(() => { const timer = setTimeout(() => setQuery(search.trim()), 350); return () => clearTimeout(timer); }, [search]);
  useEffect(() => {
    queueMicrotask(() => void load(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filter, query, reload]);

  async function openAccount(id: string) {
    if (opening) return;
    setOpening(id); setError("");
    try { const result = await readAldeemCustomerAccount(id); if (result.ok) setAccount(result.data); else setError(result.message); }
    catch { setError("تعذر قراءة حساب العميل أعد المحاولة"); }
    finally { setOpening(null); }
  }

  const summary = data?.summary;
  const rows = data?.rows ?? [];
  const status = (row: AldeemBalances["rows"][number]) => row.overdue ? "متأخر عن السداد" : row.balance > 0 ? "عليه رصيد" : row.balance < 0 ? "له رصيد مقدم" : "مسدد";
  // Every customer of the view and search on screen, read with the same reader and rights
  async function report(): Promise<AldeemReport> {
    const all = await collectPages(async offset => {
      const result = await readAldeemCustomerBalances({ query, filter, offset });
      if (!result.ok) throw new Error(result.message);
      return result.data;
    });
    return { title: "أرصدة العملاء", filters: [`العرض: ${filters.find(([value]) => value === filter)?.[1]}`, query ? `البحث: ${query}` : null],
      columns: ["العميل", "الكود", "الجوال", { label: "الرصيد المستحق", kind: "money", total: true }, "البيع الآجل", { label: "مدة السداد بالأيام", kind: "number" }, { label: "الحد الائتماني", kind: "money" }, { label: "المتاح", kind: "money" }, { label: "آخر فاتورة", kind: "date" }, "الحالة"],
      rows: all.rows.map(row => [row.name, row.code || null, row.phone || null, Number(row.balance), row.enabled ? "مفعّل" : "غير مفعّل", row.enabled ? row.days : null, row.enabled ? Number(row.limit) : null, row.enabled ? Number(row.available) : null, row.lastSale, status(row)]),
      notes: [all.capped ? `يعرض الملف أول ${all.rows.length} عميل ضيّق البحث لاستخراج البقية` : null, "المبالغ بالريال السعودي"] };
  }
  return <div className={styles.page}>
    <header className={styles.toolbar}>
      <div><p>مديونية كل عميل من القيود المحاسبية مع حده الائتماني والمتاح له والفواتير المتأخرة عن مدة السداد</p></div>
      <div className={styles.toolbarActions}><AldeemReportExport disabled={!rows.length} build={report} /><button type="button" className={styles.ghost} disabled={loading} onClick={() => setReload(value => value + 1)}><RefreshCw size={16} className={loading ? styles.spin : undefined} aria-hidden="true" />تحديث</button></div>
    </header>
    <div className={styles.body}>
      <section className={styles.kpis} aria-label="ملخص الأرصدة">
        <article className={styles.kpi} data-tone="gold"><span><Wallet size={20} aria-hidden="true" /></span><div><small>إجمالي المستحق على العملاء</small><strong>{summary ? money(summary.due) : "—"}</strong>{summary && <em>{count(summary.dueCustomers)} عميل عليه رصيد</em>}</div></article>
        <article className={styles.kpi} data-tone="red"><span><AlarmClock size={20} aria-hidden="true" /></span><div><small>متأخرون عن السداد</small><strong>{summary ? count(summary.overdue) : "—"}</strong>{summary && <em>بمبلغ {money(summary.overdueAmount)} ريال</em>}</div></article>
        <article className={styles.kpi} data-tone="green"><span><HandCoins size={20} aria-hidden="true" /></span><div><small>دفعات مقدمة للعملاء</small><strong>{summary ? money(summary.advance) : "—"}</strong><em>ريال لصالح العملاء</em></div></article>
        <article className={styles.kpi}><span><UsersRound size={20} aria-hidden="true" /></span><div><small>العملاء في هذا العرض</small><strong>{summary ? count(summary.customers) : "—"}</strong></div></article>
      </section>
      <section className={styles.filters} aria-label="تصفية الأرصدة">
        <div className={styles.filterRow}>
          <div className={styles.chips} role="group" aria-label="العرض">{filters.map(([value, label]) => <button key={value} type="button" aria-pressed={filter === value} data-status={value === "overdue" ? "unpaid" : value === "due" ? "partial" : undefined} onClick={() => setFilter(value)}>{label}</button>)}</div>
          <label className={styles.search}><Search size={17} aria-hidden="true" /><input type="search" value={search} maxLength={100} placeholder="اسم العميل أو جواله أو كوده" aria-label="البحث في أرصدة العملاء" onChange={event => setSearch(event.target.value)} />{search && <button type="button" className={styles.clearSearch} aria-label="مسح البحث" onClick={() => setSearch("")}><X size={15} aria-hidden="true" /></button>}</label>
        </div>
      </section>
      {error && <div className={styles.error} role="alert"><CircleAlert size={18} aria-hidden="true" /><span>{error}</span><button type="button" className={styles.ghost} disabled={loading} onClick={() => setReload(value => value + 1)}>إعادة المحاولة</button></div>}
      <section hidden={!data && !!error} className={styles.register} aria-label="أرصدة العملاء" aria-busy={loading}>
        {!data && !error ? <div className={styles.skeletonTable} aria-hidden="true">{[0, 1, 2, 3].map(index => <span key={index} />)}</div>
          : rows.length > 0 && <div className={styles.tableScroll} role="region" tabIndex={0} aria-label="جدول أرصدة العملاء"><table>
            <thead><tr><th>العميل</th><th className={styles.end}>الرصيد المستحق</th><th>البيع الآجل</th><th className={styles.end}>الحد الائتماني</th><th className={styles.end}>المتاح</th><th>آخر فاتورة</th><th>الحالة</th><th><span className={styles.srOnly}>إجراءات</span></th></tr></thead>
            <tbody>{rows.map(row => <tr key={row.id} className={styles.invoiceRow} onClick={event => { if (!(event.target as Element).closest("button")) void openAccount(row.id); }}>
              <td><span className={styles.customer}><i aria-hidden="true">{row.name.slice(0, 1)}</i><span><strong>{row.name}</strong><small dir="ltr">{[row.code, row.phone].filter(Boolean).join(" · ") || "—"}</small></span></span></td>
              <td className={`${styles.money} ${styles.end}`} data-due={row.balance > 0}><strong>{money(row.balance)}</strong></td>
              <td>{row.enabled ? `مفعّل · ${count(row.days)} يوم` : "غير مفعّل"}</td>
              <td className={`${styles.money} ${styles.end}`}>{row.enabled ? money(row.limit) : "—"}</td>
              <td className={`${styles.money} ${styles.end}`}>{row.enabled ? money(row.available) : "—"}</td>
              <td>{row.lastSale ? day(new Date(row.lastSale)) : "—"}</td>
              <td><span className={styles.grade} data-grade={row.overdue ? "unpaid" : row.balance > 0 ? "partial" : row.balance < 0 ? "paid" : "refunded"}>{row.overdue ? "متأخر عن السداد" : row.balance > 0 ? "عليه رصيد" : row.balance < 0 ? "له رصيد مقدم" : "مسدد"}</span></td>
              <td><div className={styles.rowActions}><button type="button" className={styles.rowButton} disabled={!!opening} aria-busy={opening === row.id} onClick={() => void openAccount(row.id)}><Eye size={15} aria-hidden="true" />{opening === row.id ? "جار الفتح" : "كشف الحساب"}</button></div></td>
            </tr>)}</tbody>
          </table></div>}
        {data && !rows.length && <div className={styles.empty}><span className={styles.emptyIcon}><Wallet size={30} strokeWidth={1.5} aria-hidden="true" /></span><h3>{filter === "all" && !query ? "لا يوجد عملاء بعد" : "لا توجد أرصدة مطابقة"}</h3><p>{filter === "due" ? "لا يوجد عميل عليه رصيد مستحق حاليًا" : "جرّب عرضًا آخر أو كلمة بحث مختلفة"}</p></div>}
        {data && rows.length > 0 && <footer className={styles.footer}><span>{count(rows.length)} من {count(data.summary.customers)} عميل · المبالغ بالريال السعودي</span>{data.more && <button type="button" className={styles.ghost} disabled={loading} onClick={() => void load(true)}>{loading ? "جار التحميل" : "تحميل المزيد"}</button>}</footer>}
      </section>
    </div>
    {account && <Modal open title="حساب العميل" onClose={() => setAccount(null)} panelClassName={customerDesign.dialog}><AldeemCustomerAccountView account={account} exportable /></Modal>}
  </div>;
}
