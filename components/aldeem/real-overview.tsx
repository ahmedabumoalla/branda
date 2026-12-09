"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { ArrowUpLeft, CalendarRange, CircleAlert, Clock3, Coins, Factory, FlaskConical, Gift, LayoutGrid, MonitorSmartphone, PackageOpen, Percent, Receipt, RefreshCw, ShieldAlert, Sparkles, Store, TrendingUp, Undo2, UsersRound } from "lucide-react";
import { readAldeemRealOverview } from "@/app/actions/aldeem-overview";
import { overviewPeriod, type OverviewDepartment, type OverviewFilters, type OverviewWork, type RealOverview } from "@/lib/aldeem/overview";
import { writeAldeemLocation } from "@/lib/aldeem/location";
import styles from "./real-overview.module.css";
import { AldeemSkeleton } from "./skeleton";
import { AldeemReportExport } from "./report-export";
import { periodLabel, type AldeemReport, type ReportColumn } from "@/lib/export/aldeem-report";
import { cachedAldeem, invalidateAldeem, peekAldeem } from "@/lib/aldeem/client-cache";

const departments: [OverviewDepartment, string, typeof Store][] = [["all", "كل الأقسام", LayoutGrid], ["sales", "الفروع والمبيعات", Store], ["lab", "المعمل", FlaskConical], ["manufacturing", "المصنع", Factory], ["loyalty", "نقاط الولاء", Gift]];
const statusLabels: Record<string, string> = { requested: "طلب جديد", preparing: "قيد التجهيز", on_hold: "موقوف للجودة", prepared: "جاهز للتسليم", out_for_delivery: "في التوصيل", delivered: "تم التسليم", recalled: "مستدعى", cancelled: "ملغي", draft: "مسودة", ready: "جاهز للإنتاج", in_progress: "قيد التصنيع", completed: "مكتمل", active: "نشط", inactive: "غير نشط" , approved: "مقبول قيد التجهيز", dispatched: "في الطريق", received: "مستلم", rejected: "مرفوض" };
// Latin digits read clearly at a glance on the figures page: the Arabic zero «٠» looks like an empty dot
const locale = "ar-SA-u-nu-latn";
const number = new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format;
const formatMoney = new Intl.NumberFormat(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format;
const money = (n: number) => `${formatMoney(n)} ر.س`;
const formatDate = new Intl.DateTimeFormat(locale, { timeZone: "Asia/Riyadh", dateStyle: "medium", timeStyle: "short" }).format;
const date = (value: string) => formatDate(new Date(value));
const navigateToSection = (section: string) => writeAldeemLocation("section", section);

type Tone = "plum" | "gold" | "green" | "red" | "blue";
function Metric({ label, value, hint, icon, tone = "plum", empty = false }: { label: string; value: string; hint?: string; icon: ReactNode; tone?: Tone; empty?: boolean }) {
  return <div className={styles.metric} data-tone={tone} data-empty={empty}>
    <span className={styles.metricIcon} aria-hidden="true">{icon}</span>
    <div className={styles.metricBody}><small className={styles.metricLabel}>{label}</small><strong>{value}</strong>{hint && <small className={styles.metricHint}>{hint}</small>}</div>
  </div>;
}
function Title({ icon, title, text, children }: { icon: ReactNode; title: string; text: string; children?: ReactNode }) {
  return <div className={styles.sectionTitle}><div className={styles.titleText}><span className={styles.titleIcon} aria-hidden="true">{icon}</span><div><h3>{title}</h3><p>{text}</p></div></div>{children && <div className={styles.titleActions}>{children}</div>}</div>;
}
function SourceError({ text }: { text: string }) { return <p role="alert" className={styles.error}><CircleAlert size={18} aria-hidden="true" />{text} استخدم تحديث لإعادة المحاولة</p>; }

export function AldeemRealOverview({ onNavigate = navigateToSection }: { onNavigate?: (section: string) => void } = {}) {
  const [filters, setFilters] = useState<OverviewFilters>(() => ({ ...overviewPeriod(30), branch: null, department: "all" }));
  const [draft, setDraft] = useState(() => ({ from: filters.from, to: filters.to }));
  const [period, setPeriod] = useState<number | null>(30);
  // The overview opens with its figures; coming back shows the copy read a moment ago at once
  const [data, setData] = useState<RealOverview | null>(() => peekAldeem<RealOverview>(`overview:${JSON.stringify(filters)}`));
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [refresh, setRefresh] = useState(1);
  function applyFilters(change: (previous: OverviewFilters) => OverviewFilters) {
    setFilters(change);
    setRefresh(value => value + 1);
  }
  // Reuse only this mounted view's request when development Strict Mode replays
  // its effect. Refresh/filter changes always create a new authorized request.
  const request = useRef<{ key: string; promise: ReturnType<typeof readAldeemRealOverview> } | null>(null);
  useEffect(() => {
    if (!refresh) return;
    let active = true;
    queueMicrotask(() => { if (active) { setLoading(true); setError(""); } });
    const key = JSON.stringify({ filters, refresh });
    if (request.current?.key !== key) request.current = { key, promise: cachedAldeem(`overview:${JSON.stringify(filters)}`, () => readAldeemRealOverview(filters)) };
    request.current.promise.then(result => {
      if (!active) return;
      if (result.ok) setData(result.data); else setError(result.message);
    }).catch(() => { if (active) setError("تعذر الاتصال بالسجلات أعد المحاولة"); }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [filters, refresh]);

  const branchNames = new Map(data?.branches.map(b => [b.id, b.name]));
  const branchName = (id: string | null) => id ? branchNames.get(id) ?? "فرع مؤرشف" : "غير مرتبط بفرع";
  const go = (title: string, section: string) => <button type="button" className={styles.link} onClick={() => onNavigate(section)}>{title}<ArrowUpLeft size={15} aria-hidden="true" /></button>;
  const choosePeriod = (days: number) => { const range = overviewPeriod(days); setPeriod(days); setDraft(range); applyFilters(v => ({ ...v, ...range })); };
  const sales = data?.sales?.data;
  const lab = data?.lab?.data;
  const manufacturing = data?.manufacturing?.data;
  const loyalty = data?.loyalty?.data;
  const current = data?.current?.data;
  const peakDailySales = sales?.days.reduce((peak, day) => Math.max(peak, Math.abs(day.sales)), 1) ?? 1;
  const salesByBranch = new Map(sales?.byBranch.map(b => [b.branchId, b]));
  const labByBranch = new Map(lab?.byBranch.map(b => [b.branchId, b]));
  const manufacturingByBranch = new Map(manufacturing?.byBranch.map(b => [b.branchId, b]));
  const loyaltyByBranch = new Map(loyalty?.byBranch.map(b => [b.branchId, b]));
  const branchIds = new Set<string | null>([
    ...(data?.branches.filter(b => !data.filters.branch || b.id === data.filters.branch).map(b => b.id) ?? []),
    ...salesByBranch.keys(), ...labByBranch.keys(),
    ...manufacturingByBranch.keys(), ...loyaltyByBranch.keys(),
  ]);
  const show = (department: OverviewDepartment) => filters.department === "all" || filters.department === department;
  // The branch comparison on screen as a report, with the period, branch and department chosen and the headline figures
  const scopeFilters = () => [`الفرع: ${data?.filters.branch ? branchName(data.filters.branch) : data?.scopeBranch ? "فرع العمل الحالي" : "جميع الفروع"}`, `القسم: ${departments.find(([key]) => key === filters.department)?.[1] ?? "الكل"}`];
  function comparisonReport(): AldeemReport | null {
    if (!data) return null;
    const columns: ReportColumn[] = [{ label: "الفرع" }];
    if (show("sales")) columns.push({ label: "صافي المبيعات", kind: "money", total: true }, { label: "فواتير البيع", kind: "number", total: true });
    if (show("lab")) columns.push({ label: "طلبات المعمل", kind: "number", total: true });
    if (show("manufacturing")) columns.push({ label: "أوامر المصنع", kind: "number", total: true });
    if (show("loyalty")) columns.push({ label: "نقاط مكتسبة", kind: "quantity", total: true }, { label: "نقاط مستبدلة", kind: "quantity", total: true });
    return { title: "نظرة عامة مقارنة الفروع", period: periodLabel(data.filters.from, data.filters.to), filters: scopeFilters(), columns,
      rows: [...branchIds].map(id => [branchName(id), ...(show("sales") ? [sales ? salesByBranch.get(id)?.sales ?? 0 : null, sales ? salesByBranch.get(id)?.invoices ?? 0 : null] : []), ...(show("lab") ? [lab ? labByBranch.get(id)?.count ?? 0 : null] : []), ...(show("manufacturing") ? [manufacturing ? manufacturingByBranch.get(id)?.count ?? 0 : null] : []), ...(show("loyalty") ? [loyalty ? loyaltyByBranch.get(id)?.earned ?? 0 : null, loyalty ? loyaltyByBranch.get(id)?.redeemed ?? 0 : null] : [])]),
      notes: [sales && show("sales") ? `صافي المبيعات بعد المرتجعات ${money(sales.net)} · فواتير البيع ${number(sales.invoices)} · المرتجعات ${money(sales.refunds)} في ${number(sales.refundCount)} مستند · صافي الضريبة ${money(sales.tax)}` : null,
        loyalty && show("loyalty") ? `النقاط المكتسبة ${number(loyalty.earned)} · المستبدلة ${number(loyalty.redeemed)} بقيمة ${money(loyalty.redeemedValue)} · عملاء لديهم حركة ${number(loyalty.customers)}` : null, "المبالغ شاملة الضريبة"] };
  }
  const dailyReport = (): AldeemReport | null => sales ? { title: "حركة المبيعات اليومية", period: periodLabel(data!.filters.from, data!.filters.to), filters: scopeFilters(),
    columns: [{ label: "اليوم", kind: "date" }, { label: "صافي المبيعات", kind: "money", total: true }], rows: sales.days.map(day => [day.day, Number(day.sales)]) } : null;
  const workTable = (rows: OverviewWork[]) => {
    return rows.length ? <div className={styles.tableScroll}><table><thead><tr><th>الطلب</th><th>الفرع</th><th>الحالة الحالية</th><th>إنشاء الطلب</th></tr></thead><tbody>{rows.map(row => <tr key={row.id}><td><strong>{row.name || `#${row.number}`}</strong>{row.name && <small>{row.number}</small>}</td><td>{branchName(row.branchId)}</td><td><span className={styles.status}>{statusLabels[row.status] ?? row.status}</span></td><td>{date(row.createdAt)}{row.requiredAt && <small>التسليم المطلوب {date(row.requiredAt)}</small>}</td></tr>)}</tbody></table></div> : <p className={styles.empty}>لا توجد طلبات مسجلة ضمن الفترة والفرع المحددين</p>;
  };

  return <div className={styles.root} dir="rtl">
    <header className={styles.hero}>
      <div className={styles.heroText}>
        <span className={styles.eyebrow}><Sparkles size={15} aria-hidden="true" />الديم من الفروع إلى الإنتاج</span>
        <h2>نظرة على أعمال المنصة</h2>
        <p>المبيعات وطلبات المعمل والمصنع وحركة الولاء من سجلات الحساب الفعلية</p>
        {data && <div className={styles.heroMeta}>
          <span><Store size={14} aria-hidden="true" />{data.filters.branch ? branchName(data.filters.branch) : data.scopeBranch ? "فرع العمل الحالي" : "جميع الفروع"}</span>
          <span><CalendarRange size={14} aria-hidden="true" /><bdi dir="ltr">{data.filters.from}</bdi> إلى <bdi dir="ltr">{data.filters.to}</bdi></span>
          <span><Clock3 size={14} aria-hidden="true" />آخر قراءة {date(data.at)}</span>
        </div>}
      </div>
      <button type="button" className={styles.heroButton} onClick={() => { invalidateAldeem("overview:"); setRefresh(v => v + 1); }} disabled={loading}><RefreshCw size={17} className={loading ? styles.spin : undefined} aria-hidden="true" />{loading ? "جار التحديث" : "تحديث"}</button>
    </header>

    <section className={styles.filters} aria-label="تصفية النظرة العامة">
      <div className={styles.filterRow}>
        <div className={styles.segment} role="group" aria-label="الفترة">{[[1, "اليوم"], [7, "آخر 7 أيام"], [30, "آخر 30 يومًا"]].map(([days, label]) => <button key={days} type="button" aria-pressed={period === days} onClick={() => choosePeriod(Number(days))}>{label}</button>)}<button type="button" aria-pressed={period === null} onClick={() => setPeriod(null)}>فترة مخصصة</button></div>
        <label className={styles.branchSelect}><Store size={16} aria-hidden="true" /><span className={styles.srOnly}>الفرع</span><select value={filters.branch ?? ""} onChange={event => applyFilters(v => ({ ...v, branch: event.target.value || null }))}><option value="">{data?.scopeBranch ? "فرع العمل الحالي" : "جميع الفروع"}</option>{data?.branches.map(branch => <option key={branch.id} value={branch.id}>{branch.name}</option>)}</select></label>
      </div>
      {period === null && <form className={styles.customDates} onSubmit={event => { event.preventDefault(); applyFilters(v => ({ ...v, ...draft })); }}><label>من تاريخ<input required type="date" value={draft.from} max={draft.to} onChange={event => setDraft(v => ({ ...v, from: event.target.value }))} /></label><label>إلى تاريخ<input required type="date" value={draft.to} min={draft.from} onChange={event => setDraft(v => ({ ...v, to: event.target.value }))} /></label><button type="submit" className={styles.primary}>تطبيق الفترة</button></form>}
      <div className={styles.departments} role="group" aria-label="القسم">{departments.map(([key, title, Icon]) => <button key={key} type="button" aria-pressed={filters.department === key} onClick={() => applyFilters(v => ({ ...v, department: key }))}><Icon size={16} aria-hidden="true" />{title}</button>)}</div>
    </section>

    {error && <SourceError text={error} />}
    {!error && !data && <AldeemSkeleton label="جار تحميل النظرة العامة" height={420} />}
    {!error && data && <>
      <section className={styles.panel} data-soft="true">
        <Title icon={<Clock3 size={19} />} title="الوضع الحالي" text="لحظة آخر قراءة للفرع المحدد مستقلة عن فترة إنشاء العمليات" />
        {data.current.error ? <SourceError text={data.current.error} /> : current && <div className={styles.metrics}>
          {show("sales") && <><Metric icon={<MonitorSmartphone size={20} />} label="نقاط البيع المفعلة" value={number(current.points)} empty={!current.points} /><Metric icon={<Clock3 size={20} />} tone="green" label="ورديات نقاط البيع المفتوحة" value={number(current.openShifts)} empty={!current.openShifts} /></>}
          {show("lab") && <><Metric icon={<PackageOpen size={20} />} tone="blue" label="طلبات المعمل غير المسلمة" value={number(current.labPending)} empty={!current.labPending} /><Metric icon={<ShieldAlert size={20} />} tone="red" label="طلبات موقوفة للجودة" value={number(current.labHeld)} empty={!current.labHeld} /></>}
          {show("manufacturing") && <Metric icon={<Factory size={20} />} tone="gold" label="أوامر المصنع غير المكتملة" value={number(current.manufacturingPending)} empty={!current.manufacturingPending} />}
          {show("loyalty") && current.outstandingPoints !== null && <Metric icon={<Coins size={20} />} tone="gold" label="رصيد نقاط العملاء المتاح" value={number(current.outstandingPoints)} hint="رصيد موحد عبر الفروع بعد احتساب الصلاحية" empty={!current.outstandingPoints} />}
          {show("loyalty") && current.outstandingPoints === null && <p className={styles.note}>رصيد العميل مشترك بين الفروع ويظهر عند اختيار جميع الفروع</p>}
        </div>}
      </section>

      {show("sales") && <section className={styles.panel}>
        <Title icon={<Store size={19} />} title="الفروع والمبيعات" text="عمليات البيع والمرتجعات الصادرة في الفترة المحددة والمبالغ شاملة الضريبة">{go("سجل الفواتير", "sales-invoices")}</Title>
        {data.sales?.error ? <SourceError text={data.sales.error} /> : sales && <>
          <div className={styles.salesGrid}>
            <div className={styles.feature}>
              <span className={styles.featureLabel}><TrendingUp size={16} aria-hidden="true" />صافي المبيعات بعد المرتجعات</span>
              <strong>{money(sales.net)}</strong>
              <div className={styles.featureFoot}><span>{number(sales.invoices)} فاتورة بيع</span><span>متوسط الفاتورة {sales.invoices ? money(sales.gross / sales.invoices) : "—"}</span></div>
            </div>
            <div className={styles.metrics} data-compact="true">
              <Metric icon={<Receipt size={19} />} label="فواتير المبيعات" value={number(sales.invoices)} empty={!sales.invoices} />
              <Metric icon={<Undo2 size={19} />} tone="red" label="مرتجعات المبيعات" value={money(sales.refunds)} hint={`${number(sales.refundCount)} مستند مرتجع`} empty={!sales.refunds} />
              <Metric icon={<Percent size={19} />} tone="gold" label="صافي الضريبة المسجلة" value={money(sales.tax)} empty={!sales.tax} />
            </div>
          </div>
          <div className={styles.chart}>
            <div className={styles.chartHead}><h4>حركة المبيعات اليومية</h4>{sales.days.length > 0 && <small>أعلى يوم {money(peakDailySales)}</small>}{sales.days.length > 0 && <AldeemReportExport build={dailyReport} />}</div>
            {sales.days.length ? <div className={styles.chartBars} role="list" aria-label="صافي المبيعات لكل يوم في الفترة">{sales.days.map(day => <div key={day.day} role="listitem" className={styles.day} title={`${day.day}: ${money(day.sales)}`}><span>{number(Math.round(day.sales))}</span><div className={styles.barTrack}><i className={day.sales < 0 ? styles.negative : ""} style={{ height: `${Math.max(3, Math.abs(day.sales) / peakDailySales * 100)}%` }} /></div><small>{day.day.slice(5)}</small></div>)}</div>
              : <div className={styles.emptyChart}><TrendingUp size={26} aria-hidden="true" /><p>لا توجد مبيعات أو مرتجعات في الفترة المحددة</p><small>تظهر هنا حركة كل يوم بمجرد إصدار أول فاتورة</small></div>}
          </div>
        </>}
      </section>}

      <section className={styles.panel}>
        <Title icon={<LayoutGrid size={19} />} title="مقارنة الفروع" text="إجماليات الفترة حسب القسم المختار والسجلات غير المرتبطة بفرع معروضة منفصلة"><AldeemReportExport disabled={!branchIds.size} build={comparisonReport} />{go("إدارة نقاط البيع", "branch-pos-management")}</Title>
        <div className={styles.tableScroll}><table><thead><tr><th>الفرع</th>{show("sales") && <><th>صافي المبيعات</th><th>فواتير البيع</th></>}{show("lab") && <th>طلبات المعمل</th>}{show("manufacturing") && <th>أوامر المصنع</th>}{show("loyalty") && <><th>نقاط مكتسبة</th><th>نقاط مستبدلة</th></>}</tr></thead><tbody>{[...branchIds].map(id => <tr key={id ?? "unassigned"}><td><span className={styles.branchCell}><i aria-hidden="true">{branchName(id).slice(0, 1)}</i>{branchName(id)}</span></td>{show("sales") && <><td className={styles.num}>{sales ? money(salesByBranch.get(id)?.sales ?? 0) : "غير متاح"}</td><td className={styles.num}>{sales ? number(salesByBranch.get(id)?.invoices ?? 0) : "غير متاح"}</td></>}{show("lab") && <td className={styles.num}>{lab ? number(labByBranch.get(id)?.count ?? 0) : "غير متاح"}</td>}{show("manufacturing") && <td className={styles.num}>{manufacturing ? number(manufacturingByBranch.get(id)?.count ?? 0) : "غير متاح"}</td>}{show("loyalty") && <><td className={styles.num}>{loyalty ? number(loyaltyByBranch.get(id)?.earned ?? 0) : "غير متاح"}</td><td className={styles.num}>{loyalty ? number(loyaltyByBranch.get(id)?.redeemed ?? 0) : "غير متاح"}</td></>}</tr>)}</tbody></table>{branchIds.size === 0 && <p className={styles.empty}>لا توجد فروع أو عمليات ضمن الاختيار الحالي</p>}</div>
      </section>

      <div className={styles.workGrid}>
        {show("lab") && <section className={styles.panel}><Title icon={<FlaskConical size={19} />} title="طلبات المعمل" text="طلبات أنشئت في الفترة مع حالتها الحالية">{go("فتح الطلبات", "workshop-branch-requests")}</Title>{data.lab?.error ? <SourceError text={data.lab.error} /> : lab && <><div className={styles.statuses}><strong>{number(lab.total)} طلب</strong>{lab.statuses.map(item => <span key={item.status}>{statusLabels[item.status] ?? item.status}<b>{number(item.count)}</b></span>)}</div><h4>أحدث الطلبات في الفترة</h4>{workTable(lab.recent)}</>}</section>}
        {show("manufacturing") && <section className={styles.panel}><Title icon={<Factory size={19} />} title="عمليات المصنع" text="أوامر أنشئت في الفترة مع حالة الإنتاج الحالية">{go("فتح التصنيع", "manufacturing-operations")}</Title>{data.manufacturing?.error ? <SourceError text={data.manufacturing.error} /> : manufacturing && <><div className={styles.statuses}><strong>{number(manufacturing.total)} أمر تصنيع</strong>{manufacturing.statuses.map(item => <span key={item.status}>{statusLabels[item.status] ?? item.status}<b>{number(item.count)}</b></span>)}</div><h4>أحدث أوامر التصنيع في الفترة</h4>{workTable(manufacturing.recent)}</>}<div className={styles.shortcuts}>{go("مركز الجودة", "manufacturing-quality")}{go("تقارير الجودة", "manufacturing-quality-reports")}{go("تتبع الباتشات", "manufacturing-batches")}</div></section>}
      </div>

      {show("loyalty") && <section className={styles.panel}><Title icon={<Gift size={19} />} title="حركة نقاط الولاء" text="الاكتساب والاستبدال المسجلان في الفترة للفرع المحدد">{go("حسابات نقاط العملاء", "customer-points")}</Title>{data.loyalty?.error ? <SourceError text={data.loyalty.error} /> : loyalty && <div className={styles.metrics}>
        <Metric icon={<Coins size={19} />} tone="gold" label="النقاط المكتسبة" value={number(loyalty.earned)} empty={!loyalty.earned} />
        <Metric icon={<Gift size={19} />} label="النقاط المستبدلة" value={number(loyalty.redeemed)} empty={!loyalty.redeemed} />
        <Metric icon={<Receipt size={19} />} tone="green" label="قيمة الاستبدال" value={money(loyalty.redeemedValue)} empty={!loyalty.redeemedValue} />
        <Metric icon={<UsersRound size={19} />} tone="blue" label="عملاء لديهم حركة نقاط" value={number(loyalty.customers)} empty={!loyalty.customers} />
        <Metric icon={<Undo2 size={19} />} tone="red" label="تسويات المرتجعات بالنقاط" value={number(loyalty.reversed)} empty={!loyalty.reversed} />
        <Metric icon={<Sparkles size={19} />} label="التعديلات الإدارية بالنقاط" value={number(loyalty.adjusted)} empty={!loyalty.adjusted} />
      </div>}</section>}

      {sales && <section className={styles.panel}><Title icon={<Receipt size={19} />} title="أحدث العمليات المالية في الفترة" text="آخر 8 عمليات فقط والإجماليات أعلاه تشمل جميع العمليات المطابقة">{go("جميع الفواتير", "sales-invoices")}</Title>{sales.recent.length ? <div className={styles.tableScroll}><table><thead><tr><th>المستند</th><th>النوع</th><th>الفرع</th><th>الإصدار بتوقيت الرياض</th><th>الإجمالي</th></tr></thead><tbody>{sales.recent.map(row => <tr key={row.id}><td><strong>#{row.number}</strong></td><td><span className={styles.status} data-kind={row.kind === "sale" ? "sale" : "refund"}>{row.kind === "sale" ? "فاتورة بيع" : "مرتجع بيع"}</span></td><td>{branchName(row.branchId)}</td><td>{date(row.createdAt)}</td><td className={styles.num}>{money(row.total)}</td></tr>)}</tbody></table></div> : <p className={styles.empty}>لا توجد عمليات مالية في الفترة المحددة</p>}</section>}
    </>}
  </div>;
}
