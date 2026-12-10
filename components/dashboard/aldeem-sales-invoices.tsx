"use client";

import { useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { ArrowRight, CalendarRange, CircleAlert, Eye, Landmark, Monitor, Plus, ReceiptText, RefreshCw, Search, Settings2, Undo2, Wallet, CheckCircle2, Hourglass, X } from "lucide-react";
import { AldeemDialog } from "@/components/aldeem/people/dialog";
import { executeBrandFinanceAction } from "@/app/actions/brand-finance";
import { getAldeemInvoiceShell, searchAldeemInvoiceCustomers } from "@/app/actions/aldeem-invoice-lookups";
import { readAldeemSalesRegister, type AldeemSalesRegister, type AldeemSalesRow } from "@/app/actions/aldeem-sales-register";
import type { FinanceParty, FinanceSnapshot } from "@/lib/finance/brand-finance";
import styles from "./aldeem-sales-register.module.css";
import { AldeemSalesInvoiceDetail } from "./aldeem-sales-invoice-detail";
import { TrailButton } from "@/components/aldeem/trail/record-trail";
import { usePageCan } from "@/components/aldeem/people/page-capability";
import { AldeemReportExport } from "@/components/aldeem/report-export";
import { AmendmentQueueButton } from "@/components/aldeem/invoice-amendments/amendments";
import { collectPages, periodLabel, type AldeemReport } from "@/lib/export/aldeem-report";
import { aldeemLocationEvent, readAldeemLocation, writeAldeemLocation } from "@/lib/aldeem/location";

const loadForm = () => import("../finance/finance-sale-form").then(module => module.FinanceSaleForm);
const InvoiceForm = dynamic(loadForm);
const SalesSettings = dynamic(() => import("./aldeem-sales-settings").then(module => module.AldeemSalesSettings));
const slug = "khayal-aldeem";
// Latin digits read at a glance in a register of amounts, like the overview page
const locale = "ar-SA-u-nu-latn";
const amount = new Intl.NumberFormat(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format;
const count = new Intl.NumberFormat(locale).format;
const day = new Intl.DateTimeFormat(locale, { dateStyle: "medium", calendar: "gregory", timeZone: "Asia/Riyadh" }).format;
const time = new Intl.DateTimeFormat(locale, { timeStyle: "short", timeZone: "Asia/Riyadh" }).format;
const riyadhDate = (offsetDays = 0) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Riyadh" }).format(new Date(Date.now() - offsetDays * 86_400_000));

type Source = "all" | "pos" | "finance";
type Status = "all" | "paid" | "partial" | "unpaid" | "refunded";
type Period = "all" | "today" | "7" | "30" | "month";
const periods: [Period, string][] = [["all", "كل الفترات"], ["today", "اليوم"], ["7", "آخر 7 أيام"], ["30", "آخر 30 يومًا"], ["month", "هذا الشهر"]];
const statuses: [Status, string][] = [["all", "كل الحالات"], ["paid", "مدفوعة"], ["partial", "مدفوعة جزئيًا"], ["unpaid", "آجلة"], ["refunded", "مرتجعة"]];
const gradeLabel: Record<AldeemSalesRow["grade"], string> = { paid: "مدفوعة", partial: "مدفوعة جزئيًا", unpaid: "آجلة", refunded: "مرتجعة" };
function range(period: Period): { from: string | null; to: string | null } {
  if (period === "all") return { from: null, to: null };
  const to = riyadhDate();
  if (period === "today") return { from: to, to };
  if (period === "month") return { from: `${to.slice(0, 8)}01`, to };
  return { from: riyadhDate(Number(period) - 1), to };
}

/** One register of sale invoices from POS and accounting; the database filters and totals every matching invoice */
export function AldeemSalesInvoices() {
  const { can } = usePageCan("sales-invoices");
  // The settings shortcut follows the settings page ticks: view opens it read-only, update saves
  const settings = usePageCan("config-sales-invoices");
  const canCreate = can("create");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [snapshot, setSnapshot] = useState<FinanceSnapshot | null>(null);
  const [register, setRegister] = useState<AldeemSalesRegister | null>(null);
  const [loading, setLoading] = useState(false);
  const [opening, setOpening] = useState(false);
  const openingForm = useRef(false);
  const [error, setError] = useState("");
  const [formError, setFormError] = useState("");
  const [creating, setCreating] = useState(false);
  const [selectedInvoice, setSelectedInvoice] = useState<AldeemSalesRow | null>(null);
  const registerReturn = useRef<{ button: HTMLButtonElement | null; scrollY: number } | null>(null);
  const [formVisited, setFormVisited] = useState(false);
  const [formVersion, setFormVersion] = useState(0);
  const formIssued = useRef(false);
  const [savingCustomer, setSavingCustomer] = useState(false);
  const [source, setSource] = useState<Source>("all");
  const [status, setStatus] = useState<Status>("all");
  const [period, setPeriod] = useState<Period>("all");
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [reload, setReload] = useState(0);
  const mounted = useRef(false);
  const latest = useRef(0);
  const customerRequest = useRef<{ key: string; id: string } | null>(null);
  const registerParties = useRef<FinanceParty[]>([]);
  const [parties, setParties] = useState<FinanceParty[]>([]);
  const loadedRows = useRef(0);
  // A quote converted to an invoice opens its saved draft here (aldeem.draft in the address, set by the quote editor)
  const [draftToOpen, setDraftToOpen] = useState<string | undefined>(undefined);
  // The id read from the address waits here until the form opens: a state set inside the first effect is lost when
  // React replays the mount in development, while a ref and the form opening that follows keep it
  const pendingDraft = useRef<string | null>(null);

  async function load(more: boolean) {
    const ticket = ++latest.current;
    setLoading(true); setError("");
    try {
      const offset = more ? loadedRows.current : 0;
      const result = await readAldeemSalesRegister({ source, status, search: query, ...range(period), offset });
      if (!mounted.current || ticket !== latest.current) return;
      if (!result.ok) throw new Error(result.message);
      setRegister(previous => { const next = more && previous ? { ...result.data, rows: [...new Map([...previous.rows, ...result.data.rows].map(row => [row.id, row])).values()] } : result.data; loadedRows.current = next.rows.length; return next; });
      // The invoice window shows the customer's full card: read the parties of these rows once
      const partyIds = [...new Set(result.data.rows.flatMap(row => row.party_id && !registerParties.current.some(party => party.id === row.party_id) ? [row.party_id] : []))];
      if (partyIds.length) {
        const parties = await searchAldeemInvoiceCustomers("", partyIds.slice(0, 100));
        if (parties.ok && mounted.current) {
          registerParties.current = [...new Map([...registerParties.current, ...parties.data].map(party => [party.id, party])).values()];
          setParties(registerParties.current);
          setSnapshot(previous => previous ? { ...previous, parties: [...new Map([...previous.parties, ...registerParties.current].map(party => [party.id, party])).values()] } : previous);
        }
      }
    } catch (cause) { if (mounted.current && ticket === latest.current) setError(cause instanceof Error ? cause.message : "تعذر تحميل الفواتير أعد المحاولة"); }
    finally { if (mounted.current && ticket === latest.current) setLoading(false); }
  }

  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  // A typed search waits a moment so each key press does not start a read
  useEffect(() => { const timer = setTimeout(() => setQuery(search.trim()), 350); return () => clearTimeout(timer); }, [search]);
  useEffect(() => {
    queueMicrotask(() => { if (mounted.current) void load(false); });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source, status, query, period, reload]);

  async function openForm() {
    if (openingForm.current) return;
    openingForm.current = true;
    setOpening(true);
    setFormError("");
    try {
      if (!snapshot) {
        // A request cut by the network never settles: give up after 20 seconds, try once more, then say so, so the
        // button never stays on «جار التجهيز»
        const attempt = () => Promise.race([
          getAldeemInvoiceShell(),
          new Promise<never>((_, reject) => setTimeout(() => reject(new Error("انتهت مهلة تجهيز الفاتورة حاول مرة أخرى")), 20000)),
        ]);
        const result = await attempt().catch(() => attempt());
        if (!mounted.current) return;
        if (!result.ok) throw new Error(result.message);
        // Issuing is checked by the database: the invoice keys follow the employee's ticks
        setSnapshot({ ...result.data, parties: registerParties.current });
      }
      // The address keeps the draft until the form takes it, so a section that mounts again still finds it
      if (pendingDraft.current) { setDraftToOpen(pendingDraft.current); pendingDraft.current = null; writeAldeemLocation("draft", null); }
      if (formIssued.current) {
        setFormVersion(value => value + 1);
        formIssued.current = false;
      }
      setFormVisited(true);
      setCreating(true);
    } catch (cause) {
      if (mounted.current) setFormError(cause instanceof Error ? cause.message : "تعذر التحقق من صلاحية إنشاء الفاتورة");
    } finally {
      openingForm.current = false;
      if (mounted.current) setOpening(false);
    }
  }
  useEffect(() => {
    const take = () => {
      const id = readAldeemLocation("draft");
      if (!id || !canCreate) return;
      pendingDraft.current = id; formIssued.current = true; setSelectedInvoice(null);
      void openForm();
    };
    take();
    window.addEventListener(aldeemLocationEvent, take);
    return () => window.removeEventListener(aldeemLocationEvent, take);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canCreate]);
  const startNew = () => { pendingDraft.current = null; if (draftToOpen) { setDraftToOpen(undefined); formIssued.current = true; } void openForm(); };
  async function createCustomer(payload: Record<string, unknown>) {
    if (savingCustomer) return false;
    setSavingCustomer(true); setFormError("");
    const key = JSON.stringify(payload);
    if (customerRequest.current?.key !== key) customerRequest.current = { key, id: crypto.randomUUID() };
    try {
      const result = await executeBrandFinanceAction({ operation: "party", requestId: customerRequest.current.id, payload: { ...payload, kind: "customer" } }, slug);
      if (!result.ok) { setFormError(result.message); return false; }
      const saved: FinanceParty = { id: result.data.id, kind: "customer", name: String(payload.name ?? "").trim(), phone: String(payload.phone ?? "").trim(), email: String(payload.email ?? "").trim(), tax_number: String(payload.taxNumber ?? ""), active: payload.active !== false, balance: 0, details: payload.details as Record<string, string> };
      setSnapshot(previous => previous ? { ...previous, parties: [...previous.parties.filter(row => row.id !== saved.id), saved] } : previous); customerRequest.current = null; return true;
    } catch { setFormError("تعذر تأكيد حفظ العميل أعد المحاولة"); return false; }
    finally { setSavingCustomer(false); }
  }
  function openInvoice(invoice: AldeemSalesRow, button: HTMLButtonElement | null) {
    registerReturn.current = { button, scrollY: window.scrollY };
    setSelectedInvoice(invoice);
  }
  function closeInvoice() {
    setSelectedInvoice(null);
    requestAnimationFrame(() => {
      if (!mounted.current) return;
      registerReturn.current?.button?.focus({ preventScroll: true });
      window.scrollTo({ top: registerReturn.current?.scrollY ?? 0, behavior: "instant" });
    });
  }

  const rows = register?.rows ?? [];
  const summary = register?.summary;
  const filtered = source !== "all" || status !== "all" || period !== "all" || !!query;
  const customer = (row: AldeemSalesRow) => row.customer_name || "عميل نقدي";
  const phone = (row: AldeemSalesRow) => row.customer_phone || row.customer_party_phone || "";
  const clear = () => { setSource("all"); setStatus("all"); setPeriod("all"); setSearch(""); setQuery(""); };
  // The report reads every invoice matching the filters on screen through the same register reader, so the database
  // applies the viewer's rights and the same filters; the totals row matches the summary above
  async function report(): Promise<AldeemReport> {
    const span = range(period), filters = { source, status, search: query, ...span };
    const all = await collectPages(async offset => {
      const result = await readAldeemSalesRegister({ ...filters, offset });
      if (!result.ok) throw new Error(result.message);
      return result.data;
    });
    return {
      title: "سجل فواتير المبيعات", period: period === "all" ? "كل الفترات" : `${periods.find(([value]) => value === period)?.[1]} · ${periodLabel(span.from, span.to)}`,
      filters: [source !== "all" ? `المصدر: ${source === "pos" ? "نقاط البيع" : "المالية"}` : null, status !== "all" ? `الحالة: ${statuses.find(([value]) => value === status)?.[1]}` : null, query ? `البحث: ${query}` : null],
      columns: ["الفاتورة", { label: "التاريخ", kind: "datetime" }, "العميل", "الجوال", "المصدر", { label: "الإجمالي", kind: "money", total: true }, { label: "المدفوع", kind: "money", total: true }, { label: "المتبقي", kind: "money", total: true }, "الحالة"],
      rows: all.rows.map(row => [`#${row.display_number || row.number}`, row.created_at, customer(row), phone(row) || null, row.shift_id ? "نقطة بيع" : "المالية", Number(row.total), Number(row.paid), Number(row.outstanding), gradeLabel[row.grade]]),
      notes: [all.capped ? `يعرض الملف أول ${count(all.rows.length)} فاتورة من ${count(register?.summary.count ?? all.rows.length)} ضيّق الفترة لاستخراج البقية` : null, "المبالغ بالريال السعودي شاملة الضريبة"],
    };
  }

  return <div className={styles.page}>
    {settingsOpen && <AldeemDialog open title="إعدادات فواتير المبيعات" subtitle="الترقيم والتاريخ والأسعار والمخزون وطرق الإصدار والدفع" icon={<Settings2 size={20} />} size="lg" onClose={() => setSettingsOpen(false)}>{settings.can("update") ? <SalesSettings /> : <fieldset disabled style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}><SalesSettings /></fieldset>}</AldeemDialog>}
    {selectedInvoice && <AldeemSalesInvoiceDetail key={selectedInvoice.id} initialInvoice={selectedInvoice} initialCustomer={parties.find(party => party.id === selectedInvoice.party_id)} slug={slug} onBack={closeInvoice} />}
    <div hidden={!!selectedInvoice}>
      <header className={styles.toolbar}>
        <div>{creating && <h2>إنشاء فاتورة مبيعات</h2>}<p>{creating ? "فاتورة مالية تُحفظ ضمن سجل المبيعات نفسه" : "كل فواتير البيع من نقاط البيع والمالية في سجل واحد مع المحصّل والمتبقي لكل فاتورة"}</p></div>
        <div className={styles.toolbarActions}>
          {!creating && <AmendmentQueueButton className={styles.ghost} />}
          {!creating && settings.can("view") && <button type="button" className={styles.ghost} onClick={() => setSettingsOpen(true)}><Settings2 size={16} aria-hidden="true" />إعدادات الفواتير</button>}
          {!creating && <AldeemReportExport disabled={!rows.length} build={report} />}
          {!creating && <button type="button" className={styles.ghost} disabled={loading} onClick={() => setReload(value => value + 1)}><RefreshCw size={16} className={loading ? styles.spin : undefined} aria-hidden="true" />تحديث</button>}
          {creating ? <button type="button" className={styles.ghost} onClick={() => setCreating(false)}><ArrowRight size={17} aria-hidden="true" />سجل الفواتير</button>
            : canCreate && <button className={styles.primary} type="button" disabled={opening} aria-busy={opening} onPointerEnter={() => { void loadForm().catch(() => undefined); }} onFocus={() => { void loadForm().catch(() => undefined); }} onClick={startNew}><Plus size={18} aria-hidden="true" />{opening ? "جار التجهيز" : "إنشاء فاتورة مبيعات"}</button>}
        </div>
      </header>
      {!snapshot && formError && <div className={styles.error} role="alert"><CircleAlert size={18} aria-hidden="true" />{formError}</div>}
      {formVisited && snapshot && <section hidden={!creating} className={styles.editor} aria-label="نموذج فاتورة مالية"><InvoiceForm key={formVersion} initialDraftId={draftToOpen} appearance="aldeem" stale={false} snapshot={snapshot} pending={savingCustomer} error={formError} onCancel={() => setCreating(false)} onCreateCustomer={createCustomer} onIssued={() => { formIssued.current = true; setReload(value => value + 1); }} /></section>}

      <div hidden={creating} className={styles.body}>
        <section className={styles.kpis} aria-label="ملخص الفواتير المطابقة" aria-busy={!summary}>
          <article className={styles.kpi}><span><ReceiptText size={20} aria-hidden="true" /></span><div><small>عدد الفواتير</small><strong>{summary ? count(summary.count) : "—"}</strong>{summary && <em>{count(summary.pos)} من نقاط البيع</em>}</div></article>
          <article className={styles.kpi} data-tone="plum"><span><Wallet size={20} aria-hidden="true" /></span><div><small>إجمالي المبيعات</small><strong>{summary ? amount(summary.total) : "—"}</strong><em>ريال شامل الضريبة</em></div></article>
          <article className={styles.kpi} data-tone="green"><span><CheckCircle2 size={20} aria-hidden="true" /></span><div><small>المحصّل</small><strong>{summary ? amount(summary.paid) : "—"}</strong><em>ريال</em></div></article>
          <article className={styles.kpi} data-tone="gold"><span><Hourglass size={20} aria-hidden="true" /></span><div><small>المتبقي على العملاء</small><strong>{summary ? amount(summary.outstanding) : "—"}</strong>{summary && <em>{count(summary.unpaid)} فاتورة آجلة أو جزئية</em>}</div></article>
          {!!summary?.refunded && <article className={styles.kpi} data-tone="red"><span><Undo2 size={20} aria-hidden="true" /></span><div><small>المرتجع من هذه الفواتير</small><strong>{amount(summary.refunded)}</strong><em>ريال</em></div></article>}
        </section>

        <section className={styles.filters} aria-label="تصفية الفواتير">
          <div className={styles.filterRow}>
            <div className={styles.segment} role="group" aria-label="مصدر الفاتورة">{([["all", "كل الفواتير", ReceiptText], ["pos", "نقاط البيع", Monitor], ["finance", "المالية", Landmark]] as const).map(([value, label, Icon]) =>
              <button type="button" key={value} aria-pressed={source === value} onClick={() => setSource(value)}><Icon size={16} aria-hidden="true" />{label}</button>)}</div>
            <label className={styles.search}><Search size={17} aria-hidden="true" /><input type="search" aria-label="البحث برقم الفاتورة أو العميل أو الجوال" placeholder="رقم الفاتورة أو اسم العميل أو جواله" value={search} maxLength={120} onChange={event => setSearch(event.target.value)} />{search && <button type="button" className={styles.clearSearch} aria-label="مسح البحث" onClick={() => setSearch("")}><X size={15} aria-hidden="true" /></button>}</label>
          </div>
          <div className={styles.filterRow}>
            <div className={styles.chips} role="group" aria-label="حالة الدفع">{statuses.map(([value, label]) => <button type="button" key={value} aria-pressed={status === value} data-status={value} onClick={() => setStatus(value)}>{label}</button>)}</div>
            <label className={styles.period}><CalendarRange size={16} aria-hidden="true" /><span className={styles.srOnly}>الفترة</span><select value={period} onChange={event => setPeriod(event.target.value as Period)}>{periods.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
          </div>
        </section>

        {error && <div className={styles.error} role="alert"><CircleAlert size={18} aria-hidden="true" /><span>{error}</span><button type="button" className={styles.ghost} disabled={loading} onClick={() => setReload(value => value + 1)}>إعادة المحاولة</button></div>}

        <section hidden={!register && !!error} className={styles.register} aria-label="سجل فواتير المبيعات" aria-busy={loading}>
          {!register && !error ? <div className={styles.skeletonTable} aria-hidden="true">{[0, 1, 2, 3, 4].map(index => <span key={index} />)}</div>
            : rows.length > 0 && <div className={styles.tableScroll} role="region" tabIndex={0} aria-label="جدول فواتير المبيعات"><table>
              <thead><tr><th>الفاتورة</th><th>العميل</th><th>المصدر</th><th className={styles.end}>الإجمالي</th><th className={styles.end}>المدفوع</th><th className={styles.end}>المتبقي</th><th>الحالة</th><th><span className={styles.srOnly}>إجراءات</span></th></tr></thead>
              <tbody>{rows.map(row => <tr key={row.id} className={styles.invoiceRow} onClick={event => { if (!(event.target as Element).closest("button,a")) openInvoice(row, event.currentTarget.querySelector<HTMLButtonElement>("button")); }}>
                <td><button type="button" className={styles.invoiceLink} aria-label={`عرض تفاصيل الفاتورة ${row.display_number || row.number}`} onClick={event => openInvoice(row, event.currentTarget)}><strong dir="ltr">#{row.display_number || row.number}</strong></button><small>{day(new Date(row.created_at))} · {time(new Date(row.created_at))}</small></td>
                <td><span className={styles.customer}><i aria-hidden="true">{customer(row).slice(0, 1)}</i><span><strong>{customer(row)}</strong>{phone(row) && <small dir="ltr">{phone(row)}</small>}</span></span></td>
                <td><span className={styles.source} data-source={row.shift_id ? "pos" : "finance"}>{row.shift_id ? <Monitor size={13} aria-hidden="true" /> : <Landmark size={13} aria-hidden="true" />}{row.shift_id ? "نقطة بيع" : "المالية"}</span></td>
                <td className={`${styles.money} ${styles.end}`}><strong>{amount(row.total)}</strong></td>
                <td className={`${styles.money} ${styles.end}`}>{amount(row.paid)}</td>
                <td className={`${styles.money} ${styles.end}`} data-due={row.outstanding > 0}>{amount(row.outstanding)}</td>
                <td><span className={styles.grade} data-grade={row.grade}>{gradeLabel[row.grade]}</span></td>
                <td><div className={styles.rowActions}><button type="button" className={styles.rowButton} onClick={event => openInvoice(row, event.currentTarget)}><Eye size={15} aria-hidden="true" />عرض</button><TrailButton kind="finance_document" id={row.id} label="القيود" /></div></td>
              </tr>)}</tbody>
            </table></div>}
          {register && !rows.length && <div className={styles.empty}>
            <span className={styles.emptyIcon}><ReceiptText size={30} strokeWidth={1.5} aria-hidden="true" /></span>
            <h3>{filtered ? "لا توجد فواتير مطابقة" : "لا توجد فواتير مبيعات بعد"}</h3>
            <p>{filtered ? "جرّب تغيير المصدر أو الحالة أو الفترة أو كلمة البحث" : "تظهر هنا فواتير نقاط البيع والفواتير المنشأة من المالية فور إصدارها"}</p>
            {filtered ? <button type="button" className={styles.ghost} onClick={clear}>مسح التصفية</button>
              : canCreate && <button type="button" className={styles.primary} disabled={opening} onClick={startNew}><Plus size={17} aria-hidden="true" />إنشاء أول فاتورة</button>}
          </div>}
          {register && rows.length > 0 && <footer className={styles.footer}><span>{count(rows.length)} من {count(register.summary.count)} فاتورة · المبالغ بالريال السعودي</span>{register.more && <button type="button" className={styles.ghost} disabled={loading} onClick={() => void load(true)}>{loading ? "جار التحميل" : "تحميل المزيد"}</button>}</footer>}
        </section>
      </div>
    </div>
  </div>;
}
