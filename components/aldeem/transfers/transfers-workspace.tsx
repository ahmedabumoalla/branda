"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, BellRing, Check, CheckCircle2, ClipboardList, PackageCheck, Printer, ScanBarcode, Search, Send, Trash2, Truck, X, XCircle } from "lucide-react";
import { AldeemDialog } from "@/components/aldeem/people/dialog";
import { usePageCan } from "@/components/aldeem/people/page-capability";
import {
  readCouriersAction, readReorderAlertsAction, readTransferAction, readTransferCatalogAction, readTransferOptionsAction, readTransfersAction, writeTransferAction,
} from "@/app/actions/aldeem-transfers";
import {
  TRANSFER_KIND, TRANSFER_STATUS, WAREHOUSE_KIND, statusLabel,
  type TransferScope, type TransferAction, type TransferCatalogItem, type TransferDetail, type TransferKind, type TransferOptions, type TransferStatus, type TransferUnit, type CourierOption,
} from "@/lib/aldeem/transfers";
import { AldeemReportExport } from "@/components/aldeem/report-export";
import { collectPages, type AldeemReport } from "@/lib/export/aldeem-report";
import { invalidateAldeem, useAldeemRead } from "@/lib/aldeem/client-cache";
import type { PageAction } from "@/lib/aldeem/page-permissions";
import p from "@/components/aldeem/people/people.module.css";
import t from "@/components/erp/hr/employee-register.module.css";
import s from "./transfers.module.css";
import { TrailButton } from "@/components/aldeem/trail/record-trail";
import { useAldeemInventoryPreferences } from "@/components/aldeem/use-inventory-preferences";

const SECTION = "inventory-transfers";
const REQUESTS_OFF = "الطلبات المخزنية موقوفة من إعدادات المخزون";
const count = (value: number) => value.toLocaleString("ar-SA");
const qty = (value: number | null | undefined) => value === null || value === undefined ? "—" : value.toLocaleString("ar-SA", { maximumFractionDigits: 3 });
const money = (value: number | null | undefined) => (value ?? 0).toLocaleString("ar-SA", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const when = (value: string | null | undefined) => value ? new Intl.DateTimeFormat("ar-SA-u-ca-gregory", { timeZone: "Asia/Riyadh", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }).format(new Date(value)) : "";
const parseQty = (value: string) => { const n = Number(value.replace(/[٠-٩]/g, d => String("٠١٢٣٤٥٦٧٨٩".indexOf(d))).replace(",", ".").replace("٫", ".")); return Number.isFinite(n) ? Math.round(n * 1000) / 1000 : NaN; };
const FILTERS: ("" | TransferStatus)[] = ["", "requested", "approved", "dispatched", "received", "rejected", "cancelled"];

/** «التحويلات والتوريد»: orders between warehouses with approve → dispatch → receive, and reorder alerts across warehouses.
 *  Reads only the lean list; an order's lines load when it opens. The database enforces the page tick and the warehouse right */
export function AldeemTransfersWorkspace({ scope = "all", view, legacy }: { scope?: TransferScope; view?: "order" | "requests" | "deliveries"; legacy?: React.ReactNode } = {}) {
  // Workshop pages act on orders from a workshop warehouse with their own ticks; «التحويلات والتوريد» ticks cover every order
  const transfersPage = usePageCan(SECTION), orderPage = usePageCan("workshop-product-order"), requestsPage = usePageCan("workshop-branch-requests"), deliveriesPage = usePageCan("workshop-deliveries");
  // Costs are for the owner and for whoever was given the warehouse finance report; branch staff see quantities only
  const financePage = usePageCan("finance-warehouse-report");
  const showCost = transfersPage.owner || financePage.can("view");
  const may = (action: PageAction) => transfersPage.can(action) || (scope === "workshop" && (action === "create" ? orderPage.can("create") : action === "approve" ? requestsPage.can("approve")
    : action === "update" ? requestsPage.can("update") || deliveriesPage.can("update") : action === "view"));
  const [showLegacy, setShowLegacy] = useState(false);
  const [tab, setTab] = useState<"orders" | "alerts">("orders");
  const [status, setStatus] = useState<"" | TransferStatus>(view === "requests" ? "requested" : view === "deliveries" ? "dispatched" : "");
  const [query, setQuery] = useState("");
  const [error] = useState("");
  const [notice, setNotice] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);
  const [creating, setCreating] = useState<{ kind: TransferKind; target?: string; item?: string } | null>(null);

  // Read through the session cache: coming back shows the last data at once; saves invalidate "transfers:"
  const optionsRead = useAldeemRead("transfers:options", readTransferOptionsAction);
  const rowsRead = useAldeemRead(`transfers:list:${scope}:${status}`, () => readTransfersAction(status, scope));
  const alertsRead = useAldeemRead(tab === "alerts" ? "transfers:alerts" : null, readReorderAlertsAction);
  // The cards count every order on this page, not only the status filter that opens it
  const allRead = useAldeemRead(status ? `transfers:list:${scope}:` : null, () => readTransfersAction("", scope));
  const options = optionsRead.data, rows = rowsRead.data, alerts = alertsRead.data;
  const counted = status ? allRead.data : rows;
  const readError = optionsRead.error || rowsRead.error || alertsRead.error;

  const workshops = options?.sites.filter(site => site.kind === "workshop") ?? [];
  const sendFrom = scope === "workshop" ? [] : options?.sites.filter(site => site.rights.includes("transfer")) ?? [];
  const requestInto = scope === "workshop" && (view !== "order" || !workshops.length) ? [] : options?.sites.filter(site => site.rights.includes("request") && site.kind !== "workshop") ?? [];
  const canCreate = may("create") && !!options?.can.create;
  const preferences = useAldeemInventoryPreferences(), requestsOff = preferences?.stockRequests === false;
  const copy = scope === "workshop"
    ? view === "order" ? { title: "طلب المنتجات من المعمل", text: "اطلب منتجات المعمل لمستودع فرعك وتابع قبولها وتجهيزها حتى تستلمها", request: "طلب من المعمل" }
      : view === "requests" ? { title: "استلام وتجهيز الطلبات", text: "طلبات الفروع الواردة للمعمل: اقبلها أو ارفضها بسبب ثم جهّزها وأرسلها بالكميات الفعلية", request: "" }
      : { title: "الإرسال واستلام الفروع", text: "الطلبات المرسلة من المعمل حتى يؤكد الفرع استلامها وأي فرق بين المرسل والمستلم بسببه", request: "" }
    : { title: "التحويلات والتوريد", text: "نقل البضاعة بين المستودعات والفروع بمراحل اعتماد وإرسال واستلام وكل حركة تُقيد على مركز تكلفة مستودعها", request: "طلب توريد" };
  // The empty list invites to create only when this viewer actually has a create button on this page
  const createButton = canCreate && (sendFrom.length > 0 || requestInto.length > 0);
  const emptyHint = scope === "workshop"
    ? view === "order" ? createButton ? "ابدأ بطلب منتجات من المعمل لمستودع فرعك" : "تظهر هنا طلبات فرعك من المعمل"
      : view === "requests" ? "تظهر هنا طلبات الفروع الواردة للمعمل" : "تظهر هنا الطلبات المرسلة من المعمل حتى يستلمها الفرع"
    : createButton ? sendFrom.length && requestInto.length ? "ابدأ بأمر تحويل من مستودع لآخر أو بطلب توريد لمستودعك" : sendFrom.length ? "ابدأ بأمر تحويل من مستودعك إلى مستودع آخر" : "ابدأ بطلب توريد لمستودعك"
      : "تظهر هنا الأوامر الخاصة بالمستودعات المتاحة لك";
  const term = query.trim();
  const visible = (rows ?? []).filter(row => !term || String(row.number).includes(term) || row.source.includes(term) || row.target.includes(term) || row.createdBy.includes(term));
  const totals = useMemo(() => {
    const all = counted ?? [];
    return { waiting: all.filter(row => row.status === "requested").length, transit: all.filter(row => row.status === "dispatched").length, received: all.filter(row => row.status === "received").length };
  }, [counted]);
  const changed = useCallback(() => invalidateAldeem("transfers:"), []);

  // The list as a report: every order of this status and scope that the search matches, as this viewer may see it
  async function report(): Promise<AldeemReport> {
    if (tab === "alerts") return { title: "تنبيهات إعادة الطلب",
      columns: ["المستودع", "الصنف", "الكود", "الوحدة", { label: "المتوفر", kind: "quantity" }, { label: "الحد الأدنى", kind: "quantity" }, "المورد المعتاد"],
      rows: (alerts ?? []).map(row => [row.warehouseName, row.name, row.sku, row.unit, Number(row.quantity), Number(row.minimum), row.supplier]) };
    // Pages of 300 through the same reader; a page that brings no new order ends the read (a database without paging repeats the first)
    const seen = new Set<string>(); let repeated = false;
    const all = await collectPages(async from => {
      const result = from ? await readTransfersAction(status, scope, from) : { ok: true as const, data: rows ?? [] };
      if (!result.ok) throw new Error(result.message);
      const fresh = result.data.filter(row => !seen.has(row.id)); fresh.forEach(row => seen.add(row.id));
      if (from && !fresh.length && result.data.length) repeated = true;
      return { rows: fresh, more: result.data.length >= 300 && fresh.length > 0 };
    });
    const matched = all.rows.filter(row => !term || String(row.number).includes(term) || row.source.includes(term) || row.target.includes(term) || row.createdBy.includes(term));
    return { title: copy.title, filters: [status ? `الحالة: ${statusLabel(status, scope)}` : null, term ? `البحث: ${term}` : null],
      notes: [repeated ? "يعرض الملف أحدث 300 أمر فقط استخدم تصفية الحالة للوصول إلى الأقدم" : all.capped ? `يعرض الملف أول ${all.rows.length} أمر استخدم تصفية الحالة للوصول إلى البقية` : null],
      columns: ["الرقم", "النوع", "من مستودع", "إلى مستودع", { label: "عدد الأصناف", kind: "number" }, ...(showCost ? [{ label: "قيمة المرسل", kind: "money" as const, total: true }] : []), "الحالة", "أنشأه", { label: "التاريخ", kind: "datetime" }],
      rows: matched.map(row => [`#${row.number}`, TRANSFER_KIND[row.kind], row.source, row.target, row.lines, ...(showCost ? [Number(row.value) || 0] : []), statusLabel(row.status, scope), row.createdBy, row.createdAt]) };
  }

  return <div className={p.page} dir="rtl">
    <header className={p.hero}>
      <div className={p.heroText}>
        <span className={p.eyebrow}><Truck size={16} aria-hidden="true" />{scope === "workshop" ? "المعمل" : "المخزون"}</span>
        <h1>{copy.title}</h1>
        <p>{copy.text}</p>
      </div>
      {createButton && <div className={p.heroActions}>
        {sendFrom.length > 0 && <button type="button" className={p.heroButton} onClick={() => setCreating({ kind: "transfer" })}><Send size={18} aria-hidden="true" />أمر تحويل</button>}
        {requestInto.length > 0 && <button type="button" className={p.heroGhost} disabled={requestsOff} title={requestsOff ? REQUESTS_OFF : undefined} onClick={() => setCreating({ kind: "request" })}><ClipboardList size={17} aria-hidden="true" />{copy.request}</button>}
        {requestInto.length > 0 && requestsOff && <span role="status" className={s.muted}>{REQUESTS_OFF}</span>}
      </div>}
      {scope === "workshop" && legacy && options?.can.owner && <div className={p.heroActions}><button type="button" className={p.heroGhost} onClick={() => setShowLegacy(value => !value)}>{showLegacy ? "إخفاء السجل السابق" : "سجل طلبات المعمل السابق"}</button></div>}
    </header>
    {showLegacy && legacy}

    <section className={p.stats} aria-label="ملخص التحويلات">
      <article className={p.stat}><span><ClipboardList size={21} aria-hidden="true" /></span><div><strong>{counted ? count(totals.waiting) : "—"}</strong><small>بانتظار الاعتماد</small></div></article>
      <article className={p.stat}><span><Truck size={21} aria-hidden="true" /></span><div><strong>{counted ? count(totals.transit) : "—"}</strong><small>في الطريق</small></div></article>
      <article className={p.stat}><span><PackageCheck size={21} aria-hidden="true" /></span><div><strong>{counted ? count(totals.received) : "—"}</strong><small>مستلمة</small></div></article>
      {scope === "all" && <article className={p.stat}><span><BellRing size={21} aria-hidden="true" /></span><div><strong>{alerts ? count(alerts.length) : "—"}</strong><small>أصناف عند حد إعادة الطلب</small></div></article>}
    </section>

    {scope === "all" && <nav className={p.tabs} aria-label="أقسام التحويلات">
      <button type="button" aria-current={tab === "orders" ? "page" : undefined} onClick={() => setTab("orders")}><Truck size={16} aria-hidden="true" />الأوامر والطلبات</button>
      <button type="button" aria-current={tab === "alerts" ? "page" : undefined} onClick={() => setTab("alerts")}><BellRing size={16} aria-hidden="true" />تنبيهات إعادة الطلب</button>
    </nav>}

    {(error || readError) && <p className={p.error} role="alert">{error || readError}</p>}
    {notice && <p className={p.notice} role="status">{notice}</p>}

    {tab === "orders" ? <>
      <div className={s.toolbarRow}>
        <label className={p.search}><Search size={18} aria-hidden="true" /><input type="search" value={query} placeholder="رقم الأمر أو المستودع أو الموظف" aria-label="بحث في الأوامر" onChange={event => setQuery(event.target.value)} /></label>
        <div className={`${p.filters} ${s.statusFilter}`} role="group" aria-label="حالة الأمر">{FILTERS.map(value => <button key={value || "all"} type="button" aria-pressed={status === value} onClick={() => setStatus(value)}>{value ? statusLabel(value, scope) : "الكل"}</button>)}</div>
        <AldeemReportExport end disabled={!visible.length} build={report} />
      </div>
      {!rows ? <div className={p.skeleton} style={{ height: 220 }} role="status" aria-label="جار تحميل الأوامر" aria-busy="true" />
        : visible.length ? <section className={t.records}>
          <header className={t.caption}><h2>أوامر التحويل وطلبات التوريد</h2><span aria-label="عدد الأوامر">{count(visible.length)}</span></header>
          <div className={t.tableWrap}><table className={t.registerTable}>
            <thead><tr><th>الرقم</th><th>النوع</th><th>المسار</th><th>الأصناف</th>{showCost && <th>قيمة المرسل</th>}<th>الحالة</th><th>أنشأه</th><th>التاريخ</th></tr></thead>
            <tbody>{visible.map(row => <tr key={row.id} className={t.row} onClick={() => setOpenId(row.id)}>
              <td><button type="button" className={`${s.number} ${s.numberButton}`} aria-label={`فتح الأمر رقم ${row.number}`} onClick={event => { event.stopPropagation(); setOpenId(row.id); }}>#{row.number}</button></td>
              <td><span className={s.kind} data-kind={row.kind}>{TRANSFER_KIND[row.kind]}</span></td>
              <td><span className={s.flow}>{row.source}<ArrowLeft size={15} aria-label="إلى" />{row.target}</span></td>
              <td>{count(row.lines)}</td>
              {showCost && <td className={s.value}>{row.value ? `${money(row.value)} ر.س` : "—"}</td>}
              <td><span className={s.state} data-tone={TRANSFER_STATUS[row.status].tone}>{statusLabel(row.status, scope)}</span></td>
              <td>{row.createdBy}</td>
              <td className={s.muted}>{when(row.createdAt)}</td>
            </tr>)}</tbody>
          </table></div>
          {rows.length >= 300 && <p className={s.muted}>تُعرض أحدث 300 أمر استخدم تصفية الحالة للوصول إلى الأقدم</p>}
        </section>
        : <div className={p.empty}><span><Truck size={28} aria-hidden="true" /></span><h2>{rows.length ? "لا توجد نتائج مطابقة" : status ? `لا توجد أوامر بحالة «${statusLabel(status, scope)}»` : "لا توجد أوامر بعد"}</h2>
          <p>{rows.length ? "غيّر البحث أو الحالة" : status ? "اختر «الكل» لعرض بقية الأوامر" : emptyHint}</p></div>}
    </> : <>
      <div className={s.toolbarRow}><span className={s.muted}>الأصناف التي وصل رصيدها إلى الحد الأدنى في المستودعات المتاحة لك</span>
        <AldeemReportExport end disabled={!alerts?.length} build={report} /></div>
      {!alerts ? <div className={p.skeleton} style={{ height: 200 }} role="status" aria-label="جار تحميل التنبيهات" aria-busy="true" />
        : alerts.length ? <section className={t.records}>
          <header className={t.caption}><h2>حد إعادة الطلب</h2><span>{count(alerts.length)}</span></header>
          <div className={t.tableWrap}><table className={t.registerTable}>
            <thead><tr><th>الصنف</th><th>المستودع</th><th>المتوفر</th><th>الحد الأدنى</th><th>المورد المعتاد</th><th>منذ</th><th><span className={t.srOnly}>إجراء</span></th></tr></thead>
            <tbody>{alerts.map(row => <tr key={row.warehouse + row.item} className={s.alertRow}>
              <td><span className={s.itemCell}><strong>{row.name}</strong>{row.sku && <small dir="ltr">{row.sku}</small>}</span></td>
              <td>{row.warehouseName}</td>
              <td className={s.short}>{qty(row.quantity)} {row.unit}</td>
              <td>{qty(row.minimum)} {row.unit}</td>
              <td>{row.supplier ?? "—"}</td>
              <td className={s.muted}>{when(row.since) || "—"}</td>
              <td>{canCreate && requestInto.some(site => site.id === row.warehouse) && <button type="button" className={p.action} disabled={requestsOff} title={requestsOff ? REQUESTS_OFF : undefined} onClick={() => setCreating({ kind: "request", target: row.warehouse, item: row.item })}><ClipboardList size={15} aria-hidden="true" />طلب توريد</button>}</td>
            </tr>)}</tbody>
          </table></div>
        </section>
        : <div className={p.empty}><span><CheckCircle2 size={28} aria-hidden="true" /></span><h2>كل الأرصدة فوق الحد الأدنى</h2><p>يظهر الصنف هنا عند وصوله إلى حد إعادة الطلب المحدد له في مستودعه</p></div>}
    </>}

    {creating && options && <CreateTransfer key={creating.kind + (creating.target ?? "")} kind={creating.kind} options={options} workshopOnly={scope === "workshop"} presetTarget={creating.target} presetItem={creating.item}
      onClose={() => setCreating(null)} onDone={id => { const sentToWorkshop = scope === "workshop" && !options.can.owner; setCreating(null); changed(); setOpenId(id); setNotice(sentToWorkshop ? "وصل طلبك للمعمل ويظهر هنا حتى يجهزه ويرسله" : ""); }} />}
    {openId && <TransferWindow key={openId} id={openId} scope={scope} may={may} showCost={showCost} onClose={() => setOpenId(null)} onChanged={changed} />}
  </div>;
}

type Draft = { item: TransferCatalogItem; quantity: string; unit: string };
/** The units an item can be requested in: its template units, or its base unit alone */
const unitsOf = (item: TransferCatalogItem): TransferUnit[] => item.units?.length ? item.units : [{ name: item.unit, factor: 1, price: null, barcode: item.barcode }];
const unitOf = (item: TransferCatalogItem, name: string) => unitsOf(item).find(unit => unit.name === name) ?? unitsOf(item)[0];
/** The item's photo as a small square tile, or its initial when no photo is stored */
function ItemThumb({ name, url }: { name: string; url?: string | null }) {
  const [failed, setFailed] = useState(false);
  return url && !failed
    ? <img className={s.thumb} src={url} alt={name} width={44} height={44} loading="lazy" onError={() => setFailed(true)} />
    : <span className={s.thumb} aria-hidden="true">{name.trim().charAt(0)}</span>;
}

function CreateTransfer({ kind, options, workshopOnly = false, presetTarget, presetItem, onClose, onDone }: { kind: TransferKind; options: TransferOptions; workshopOnly?: boolean; presetTarget?: string; presetItem?: string; onClose: () => void; onDone: (id: string) => void }) {
  const sources = kind === "transfer" ? options.sites.filter(site => site.rights.includes("transfer")) : options.sites.filter(site => !workshopOnly || site.kind === "workshop");
  const targets = kind === "request" ? options.sites.filter(site => site.rights.includes("request") && (!workshopOnly || site.kind !== "workshop")) : options.sites;
  const preferences = useAldeemInventoryPreferences(), requestsOff = kind === "request" && preferences?.stockRequests === false;
  // The employee's warehouse from «مستودعات الموظفين»: a transfer sends from it, a request or a workshop order receives into it, until another one is chosen
  const preferred = preferences?.defaultWarehouse;
  const [sourcePick, setSource] = useState<string | null>(null), [targetPick, setTarget] = useState<string | null>(null);
  const source = sourcePick ?? ((kind === "transfer" || workshopOnly) && sources.length === 1 ? sources[0].id : kind === "transfer" && preferred && sources.some(row => row.id === preferred) ? preferred : "");
  const target = targetPick ?? presetTarget ?? (kind === "request" && targets.length === 1 ? targets[0].id : kind === "request" && preferred && targets.some(row => row.id === preferred) ? preferred : "");
  const [catalog, setCatalog] = useState<TransferCatalogItem[] | null>(null);
  const [lines, setLines] = useState<Draft[]>([]);
  const [search, setSearch] = useState("");
  // The item list opens when the picker is used and closes after a pick, on Escape or when focus leaves it
  const [browsing, setBrowsing] = useState(false);
  const [note, setNote] = useState("");
  const [working, setWorking] = useState(false);
  const [message, setMessage] = useState("");
  const request = useRef<{ key: string; id: string } | null>(null);
  const presetUsed = useRef(false);

  useEffect(() => {
    if (!source) return;
    let live = true;
    readTransferCatalogAction(source).then(result => {
      if (!live) return;
      if (!result.ok) { setMessage(result.message); return; }
      setCatalog(result.data);
      if (presetItem && !presetUsed.current) {
        presetUsed.current = true;
        const item = result.data.find(row => row.id === presetItem);
        if (item) setLines([{ item, quantity: "1", unit: unitsOf(item)[0].name }]);
      }
    }, () => { if (live) setMessage("تعذر الاتصال"); });
    return () => { live = false; };
  }, [source, presetItem]);

  const term = search.trim().toLowerCase();
  // A workshop request lists the workshop items before anything is typed, so the branch sees what it can order
  const code = search.trim();
  const matches = (item: TransferCatalogItem) => item.barcode === code || unitsOf(item).some(unit => unit.barcode === code);
  const results = browsing && (term || workshopOnly) && catalog ? catalog.filter(item => !lines.some(line => line.item.id === item.id) && (!term || item.name.toLowerCase().includes(term) || item.sku?.toLowerCase().includes(term) || matches(item))).slice(0, 12) : [];
  // A unit barcode adds the item in that unit (a carton barcode orders cartons)
  const add = (item: TransferCatalogItem, unit?: string) => { setLines(current => current.some(line => line.item.id === item.id) ? current : [...current, { item, quantity: "1", unit: unit ?? unitsOf(item)[0].name }]); setSearch(""); setBrowsing(false); };
  const scan = () => {
    const exact = catalog?.find(item => matches(item) || item.sku === code);
    if (exact) add(exact, unitsOf(exact).find(unit => unit.barcode === code)?.name); else if (results.length === 1) add(results[0]);
  };
  const site = (id: string) => options.sites.find(row => row.id === id);
  const invalid = lines.find(line => { const value = parseQty(line.quantity), base = value * unitOf(line.item, line.unit).factor; return !(value > 0 && base <= 1_000_000 && Math.abs(base * 1000 - Math.round(base * 1000)) < 1e-6); });
  // A warehouse without a cost center cannot receive, so the order is not sent until both have one
  const uncentered = [source, target].some(id => id && !site(id)?.centered);
  const ready = source && target && source !== target && lines.length > 0 && lines.length <= 200 && !invalid && !uncentered && !requestsOff;

  async function save() {
    if (!ready) return;
    setWorking(true); setMessage("");
    const payload = { kind, source, target, note: note.trim() || undefined, lines: lines.map(line => ({ item: line.item.id, quantity: parseQty(line.quantity), unit: line.unit })) };
    const key = JSON.stringify(payload);
    if (request.current?.key !== key) request.current = { key, id: crypto.randomUUID() };
    try {
      const result = await writeTransferAction(request.current.id, "create", payload);
      if (result.ok) onDone(result.data); else setMessage(result.message);
    } catch { setMessage("تعذر الاتصال حاول مجددًا"); }
    finally { setWorking(false); }
  }

  return <AldeemDialog open title={workshopOnly ? "طلب منتجات من المعمل" : kind === "transfer" ? "أمر تحويل جديد" : "طلب توريد جديد"} subtitle={workshopOnly ? "اختر أصناف المعمل وكمياتها ويجهزها المعمل ويرسلها لفرعك" : kind === "transfer" ? "إرسال بضاعة من مستودعك إلى مستودع آخر" : "طلب بضاعة إلى مستودعك من مستودع آخر"}
    icon={kind === "transfer" ? <Send size={20} /> : <ClipboardList size={20} />} size="lg" onClose={() => { if (!working) onClose(); }}
    footer={<div className={s.footer}>
      <button type="button" onClick={onClose} disabled={working}>إلغاء</button>
      <button type="button" data-tone="primary" disabled={!ready || working} onClick={() => void save()}><Check size={17} aria-hidden="true" />{working ? "جار الحفظ" : options.can.owner ? "حفظ واعتماد" : workshopOnly ? "إرسال الطلب للمعمل" : "إرسال للاعتماد"}</button>
    </div>}>
    <div className={s.sheet}>
      <div className={s.route}>
        <label className={s.routeEnd}><small>من مستودع</small>
          <select value={source} onChange={event => { setSource(event.target.value); setCatalog(null); setLines([]); }} aria-label="من مستودع">
            <option value="">اختر المستودع المرسل</option>
            {sources.filter(row => row.id !== target).map(row => <option key={row.id} value={row.id}>{row.name} · {WAREHOUSE_KIND[row.kind] ?? row.kind}</option>)}
          </select></label>
        <span className={s.routeArrow} aria-hidden="true"><ArrowLeft size={22} /></span>
        <label className={s.routeEnd}><small>إلى مستودع</small>
          <select value={target} onChange={event => setTarget(event.target.value)} aria-label="إلى مستودع">
            <option value="">اختر المستودع المستلم</option>
            {targets.filter(row => row.id !== source).map(row => <option key={row.id} value={row.id}>{row.name}{row.branch ? ` · ${row.branch}` : ""}</option>)}
          </select></label>
      </div>
      {requestsOff && <p className={p.error} role="status">{REQUESTS_OFF}</p>}
      {[source, target].some(id => id && !site(id)?.centered) && <p className={p.error} role="status">حدد مركز التكلفة للمستودع من إعداداته قبل الإرسال حتى يُقيد على مركزه</p>}

      {source ? <div className={s.picker}>
        <label htmlFor="transfer-item-search" style={{ fontWeight: 600, fontSize: 14 }}>أضف الأصناف بالاسم أو الكود أو قارئ الباركود</label>
        <input id="transfer-item-search" value={search} autoComplete="off" placeholder={catalog ? "امسح الباركود أو اكتب اسم الصنف" : "جار تحميل أصناف المستودع"} disabled={!catalog}
          role="combobox" aria-expanded={results.length > 0} aria-controls="transfer-item-results"
          onFocus={() => setBrowsing(true)} onClick={() => setBrowsing(true)}
          onBlur={event => { if (!event.currentTarget.parentElement?.contains(event.relatedTarget as Node | null)) setBrowsing(false); }}
          onChange={event => { setSearch(event.target.value); setBrowsing(true); }} onKeyDown={event => { if (event.key === "Enter") { event.preventDefault(); scan(); } if (event.key === "Escape") setBrowsing(false); }} />
        <ScanBarcode size={18} aria-hidden="true" />
        {results.length > 0 && <div id="transfer-item-results" className={s.results} role="listbox" aria-label="نتائج الأصناف">{results.map(item => { const unit = unitsOf(item)[0]; return <button key={item.id} type="button" role="option" aria-selected="false" onClick={() => add(item)}>
          <span className={s.itemRow}><ItemThumb name={item.name} url={item.imageUrl} /><span className={s.itemCell}><strong>{item.name}</strong><small dir="ltr">{item.barcode ?? item.sku ?? ""}</small></span></span>
          <span className={s.itemCell}><small>المتوفر {qty(item.quantity)} {item.unit}</small>{unit.price !== null && <small>{money(unit.price)} ر.س / {unit.name}</small>}</span></button>; })}</div>}
        {browsing && term && catalog && !results.length && <span className={s.muted}>لا يوجد صنف مطابق في هذا المستودع</span>}
      </div> : <p className={s.note}>اختر المستودع المرسل لتظهر أصنافه وأرصدتها</p>}

      {lines.length > 0 && <div className={s.linesWrap}><table className={`${s.lines} ${s.entryLines}`}>
        <thead><tr><th>الصنف</th><th>الوحدة</th><th>سعر الوحدة</th><th>المتوفر في المصدر</th><th>الكمية المطلوبة</th><th><span className={t.srOnly}>حذف</span></th></tr></thead>
        <tbody>{lines.map((line, index) => {
          const value = parseQty(line.quantity), unit = unitOf(line.item, line.unit), base = Math.round(value * unit.factor * 1000) / 1000;
          return <tr key={line.item.id}>
            <td><span className={s.itemRow}><ItemThumb name={line.item.name} url={line.item.imageUrl} /><span className={s.itemCell}><strong>{line.item.name}</strong><small dir="ltr">{unit.barcode ?? line.item.barcode ?? line.item.sku ?? ""}</small></span></span></td>
            <td data-label="الوحدة">{unitsOf(line.item).length > 1 ? <select className={s.unitSelect} value={unit.name} aria-label={`وحدة ${line.item.name}`}
              onChange={event => setLines(current => current.map((row, at) => at === index ? { ...row, unit: event.target.value } : row))}>
              {unitsOf(line.item).map(option => <option key={option.name} value={option.name}>{option.name}{option.factor !== 1 ? ` (${qty(option.factor)} ${line.item.unit})` : ""}</option>)}</select> : unit.name}</td>
            <td className={s.value} data-label="سعر الوحدة">{unit.price !== null ? `${money(unit.price)} ر.س` : "—"}</td>
            <td className={base > line.item.quantity ? s.short : undefined} data-label="المتوفر في المصدر">{qty(line.item.quantity)} {line.item.unit}</td>
            <td data-label="الكمية المطلوبة"><input inputMode="decimal" value={line.quantity} aria-label={`كمية ${line.item.name}`} aria-invalid={!(value > 0)}
              onChange={event => setLines(current => current.map((row, at) => at === index ? { ...row, quantity: event.target.value } : row))} /> {unit.name}
              {unit.factor !== 1 && value > 0 && <small className={s.muted}> = {qty(base)} {line.item.unit}</small>}</td>
            <td><button type="button" className={s.remove} aria-label={`حذف ${line.item.name}`} onClick={() => setLines(current => current.filter((_, at) => at !== index))}><Trash2 size={15} aria-hidden="true" /></button></td>
          </tr>;
        })}</tbody>
      </table></div>}

      <label className={s.reason}>ملاحظة على الأمر<span className={s.muted}>اختياري</span>
        <textarea value={note} maxLength={1000} onChange={event => setNote(event.target.value)} placeholder="سبب التحويل أو تعليمات التسليم" /></label>
      {invalid && <p className={p.error} role="status">أدخل كمية أكبر من صفر وحتى مليون لكل صنف</p>}
      {lines.length > 200 && <p className={p.error} role="status">الطلب بحد أقصى 200 صنف</p>}
      {source && target && source === target && <p className={p.error} role="status">اختر مستودعين مختلفين للإرسال والاستلام</p>}
      {message && <p className={p.error} role="alert">{message}</p>}
    </div>
  </AldeemDialog>;
}

export function TransferWindow({ id, scope, may, showCost, trail = true, onClose, onChanged }: { id: string; scope: TransferScope; may: (action: PageAction) => boolean; showCost: boolean; trail?: boolean; onClose: () => void; onChanged: () => void }) {
  const [data, setData] = useState<TransferDetail | null>(null);
  const [mode, setMode] = useState<"view" | "dispatch" | "receive" | "reject" | "cancel">("view");
  const [amounts, setAmounts] = useState<Record<string, string>>({});
  const [reason, setReason] = useState("");
  const [courier, setCourier] = useState("");
  const [couriers, setCouriers] = useState<CourierOption[] | null>(null);
  const [working, setWorking] = useState(false);
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);
  const [reload, setReload] = useState(0);
  // Dispatch and receipt are entered in the unit the branch asked for and sent to the database in the base unit
  const factorOf = (item: string) => data?.lines.find(line => line.item === item)?.factor || 1;
  const inUnit = (base: number | null | undefined, factor = 1) => base === null || base === undefined ? base : Math.round(base / factor * 1000) / 1000;
  const request = useRef<{ key: string; id: string } | null>(null);

  useEffect(() => {
    let live = true;
    readTransferAction(id).then(result => {
      if (!live) return;
      if (result.ok) { setData(result.data); setMode("view"); setAmounts({}); setReason(""); } else setMessage({ text: result.message, error: true });
    }, () => { if (live) setMessage({ text: "تعذر الاتصال", error: true }); });
    return () => { live = false; };
  }, [id, reload]);

  const start = (next: "dispatch" | "receive" | "reject" | "cancel") => {
    if (!data) return;
    setMode(next); setMessage(null); setReason("");
    if (next === "dispatch") {
      setAmounts(Object.fromEntries(data.lines.map(line => [line.item, String(inUnit(Math.min(line.requested, Math.max(0, line.available ?? 0)), line.factor))])));
      if (scope === "workshop" && couriers === null) readCouriersAction().then(result => setCouriers(result.ok ? result.data : []), () => setCouriers([]));
    }
    if (next === "receive") setAmounts(Object.fromEntries(data.lines.filter(line => (line.sent ?? 0) > 0).map(line => [line.item, String(inUnit(line.sent, line.factor))])));
  };
  const baseOf = (item: string) => Math.round(parseQty(amounts[item] ?? "") * factorOf(item) * 1000) / 1000;
  const short = data && mode === "receive" && data.lines.some(line => (line.sent ?? 0) > 0 && baseOf(line.item) < (line.sent ?? 0));
  const invalid = data && (mode === "dispatch" || mode === "receive") && data.lines.some(line => {
    const limit = mode === "dispatch" ? line.requested : line.sent ?? 0;
    if (mode === "receive" && !(limit > 0)) return false;
    const value = baseOf(line.item);
    return !(value >= 0 && value <= limit);
  });
  const needsReason = mode === "reject" || (mode === "receive" && short);

  async function run(action: TransferAction) {
    if (!data) return;
    setWorking(true); setMessage(null);
    const lines = action === "dispatch" || action === "receive"
      ? Object.keys(amounts).map(item => ({ item, quantity: baseOf(item) })) : undefined;
    const payload = { id: data.id, revision: data.revision, reason: reason.trim() || undefined, lines, ...(action === "dispatch" && courier ? { courier } : {}) };
    const key = action + JSON.stringify(payload);
    if (request.current?.key !== key) request.current = { key, id: crypto.randomUUID() };
    try {
      const result = await writeTransferAction(request.current.id, action, payload);
      if (!result.ok) { setMessage({ text: result.message, error: true }); return; }
      request.current = null;
      setMessage({ text: { approve: scope === "workshop" ? "تم قبول الطلب" : "تم اعتماد الأمر", reject: "تم رفض الأمر", dispatch: "تم الإرسال وخرجت الكميات من المستودع", receive: "تم الاستلام ودخلت الكميات للمستودع", cancel: "تم إلغاء الأمر", pickup: "تم تأكيد استلامك للطلب من المعمل", deliver: "تم تأكيد تسليم الطلب للفرع", create: "" }[action], error: false });
      onChanged(); setReload(value => value + 1);
    } catch { setMessage({ text: "تعذر الاتصال حاول مجددًا", error: true }); }
    finally { setWorking(false); }
  }
  function print() {
    if (!data) return;
    const rows = data.lines.map(line => `<tr><td>${escapeHtml(line.name)}</td><td dir="ltr">${escapeHtml(line.barcode ?? line.sku ?? "")}</td><td>${escapeHtml(line.unitName ?? line.unit)}</td><td>${qty(inUnit(line.requested, line.factor))}</td><td>${qty(inUnit(line.sent, line.factor))}</td><td>${qty(inUnit(line.received, line.factor))}</td>${priced ? `<td>${line.price !== null && line.price !== undefined ? money(line.price) : "—"}</td>` : ""}</tr>`).join("");
    const html = `<!doctype html><html dir="rtl" lang="ar"><head><meta charset="utf-8"><title>${TRANSFER_KIND[data.kind]} ${data.number}</title><style>body{font-family:system-ui,sans-serif;padding:28px;color:#2f2232}h1{font-size:20px;margin:0 0 6px}p{margin:4px 0;color:#555}table{width:100%;border-collapse:collapse;margin-top:18px}th,td{border:1px solid #ddd;padding:8px 10px;text-align:right}th{background:#f6eef6}.sign{display:flex;justify-content:space-between;margin-top:48px}.sign div{width:30%;border-top:1px solid #999;padding-top:6px;text-align:center}</style></head><body>
      <h1>${TRANSFER_KIND[data.kind]} رقم ${data.number}</h1><p>من ${escapeHtml(data.source.name)} إلى ${escapeHtml(data.target.name)}</p><p>الحالة: ${TRANSFER_STATUS[data.status].label}</p>${data.note ? `<p>ملاحظة: ${escapeHtml(data.note)}</p>` : ""}
      ${data.courier ? `<p>المندوب: ${escapeHtml(data.courier.name)}</p>` : ""}
      <table><thead><tr><th>الصنف</th><th>الباركود</th><th>الوحدة</th><th>المطلوب</th><th>المرسل</th><th>المستلم</th>${priced ? "<th>سعر الوحدة</th>" : ""}</tr></thead><tbody>${rows}</tbody></table>
      <div class="sign"><div>المرسل</div><div>المندوب</div><div>المستلم</div></div><script>window.onload=()=>{window.print()}</script></body></html>`;
    const view = window.open("", "_blank", "noopener=no,width=900,height=700");
    if (!view) { setMessage({ text: "اسمح للمتصفح بفتح النوافذ المنبثقة لطباعة إذن التحويل", error: true }); return; }
    view.document.write(html);
    view.document.close();
  }

  const state = data ? { label: statusLabel(data.status, scope) } : null;
  // A courier-only role gets no prices from the database ('prices': false); the columns go with them, on screen and in print
  const priced = data?.prices !== false;
  const stopped = data && (data.status === "rejected" || data.status === "cancelled");
  const steps = data ? [
    { label: "الإنشاء", step: data.timeline.created, icon: <ClipboardList size={15} /> },
    { label: stopped && !data.timeline.approved ? (data.status === "rejected" ? "الرفض" : "الإلغاء") : "الاعتماد", step: stopped && !data.timeline.approved ? data.timeline.closed : data.timeline.approved, icon: stopped && !data.timeline.approved ? <XCircle size={15} /> : <Check size={15} />, stop: stopped && !data.timeline.approved },
    { label: "الإرسال", step: data.timeline.dispatched, icon: <Truck size={15} /> },
    ...(data.source.kind === "workshop" ? [{ label: "المندوب", step: data.timeline.delivered ?? data.timeline.pickedUp ?? null, icon: <Truck size={15} /> }] : []),
    { label: "الاستلام", step: data.timeline.received, icon: <PackageCheck size={15} /> },
  ] : [];
  const action = (name: "approve" | "dispatch" | "receive" | "cancel") => data?.can[name] && may(name === "approve" ? "approve" : name === "cancel" ? "view" : "update");

  return <AldeemDialog open title={data ? `${TRANSFER_KIND[data.kind]} #${data.number}` : "أمر التحويل"} subtitle={state?.label} icon={<Truck size={20} />} size="xl"
    onClose={() => { if (!working) onClose(); }}
    footer={data && <div className={s.footer}>
      {mode === "view" ? <>
        {trail && <TrailButton kind="transfer" id={data.id} />}
        <button type="button" onClick={print}><Printer size={16} aria-hidden="true" />طباعة إذن التحويل</button>
        {action("cancel") && <button type="button" data-tone="danger" disabled={working} onClick={() => start("cancel")}><X size={16} aria-hidden="true" />إلغاء الأمر</button>}
        {action("approve") && <button type="button" data-tone="danger" disabled={working} onClick={() => start("reject")}><XCircle size={16} aria-hidden="true" />رفض</button>}
        {action("approve") && <button type="button" data-tone="primary" disabled={working} onClick={() => void run("approve")}><Check size={16} aria-hidden="true" />{scope === "workshop" ? "قبول الطلب" : "اعتماد الأمر"}</button>}
        {action("dispatch") && <button type="button" data-tone="primary" disabled={working} onClick={() => start("dispatch")}><Truck size={16} aria-hidden="true" />تجهيز وإرسال</button>}
        {action("receive") && <button type="button" data-tone="primary" disabled={working} onClick={() => start("receive")}><PackageCheck size={16} aria-hidden="true" />تأكيد الاستلام</button>}
        {data.can.pickup && <button type="button" data-tone="primary" disabled={working} onClick={() => void run("pickup")}><Truck size={16} aria-hidden="true" />استلمت الطلب من المعمل</button>}
        {data.can.deliver && <button type="button" data-tone="primary" disabled={working} onClick={() => void run("deliver")}><PackageCheck size={16} aria-hidden="true" />سلّمت الطلب للفرع</button>}
      </> : <>
        <button type="button" disabled={working} onClick={() => setMode("view")}>رجوع</button>
        <button type="button" data-tone={mode === "reject" || mode === "cancel" ? "danger" : "primary"} disabled={working || !!invalid || (!!needsReason && !reason.trim())}
          onClick={() => void run(mode)}>{working ? "جار الحفظ" : { dispatch: "تأكيد الإرسال", receive: "تأكيد الاستلام", reject: "تأكيد الرفض", cancel: "تأكيد الإلغاء" }[mode]}</button>
      </>}
    </div>}>
    {!data ? message ? <p className={p.error} role="alert">{message.text}</p> : <div className={p.skeleton} style={{ height: 260 }} role="status" aria-label="جار فتح الأمر" aria-busy="true" />
      : <div className={s.sheet}>
        <div className={s.route}>
          <div className={s.routeEnd}><small>من</small><strong>{data.source.name}</strong></div>
          <span className={s.routeArrow} aria-hidden="true"><ArrowLeft size={22} /></span>
          <div className={s.routeEnd}><small>إلى</small><strong>{data.target.name}</strong></div>
        </div>
        <ol className={s.steps} aria-label="مراحل الأمر">{steps.map(item => <li key={item.label} className={s.step} data-done={!!item.step && !item.stop} data-stop={!!item.stop}>
          <span className={s.dot} aria-hidden="true">{item.icon}</span><strong>{item.label}</strong><span>{item.step ? `${item.step.by} · ${when(item.step.at)}` : "لم تتم"}</span></li>)}</ol>
        {data.note && <p className={s.note}>{data.note}</p>}
        {data.reason && <p className={s.note} style={{ borderColor: "#f0d6d4", background: "#fdf6f5" }}>السبب: {data.reason}</p>}

        <div className={s.linesWrap}><table className={s.lines}>
          <thead><tr><th>الصنف</th><th>الوحدة</th>{priced && <th>سعر الوحدة</th>}<th>المطلوب</th>{priced && (data.status === "approved" || data.status === "requested") ? <th>المتوفر في المصدر</th> : null}<th>المرسل</th><th>المستلم</th>{showCost && priced && <><th>قيمة المرسل</th><th>الفرق</th></>}</tr></thead>
          <tbody>{data.lines.map(line => {
            const editing = (mode === "dispatch") || (mode === "receive" && (line.sent ?? 0) > 0);
            const limit = mode === "dispatch" ? line.requested : line.sent ?? 0;
            const factor = line.factor || 1, unitName = line.unitName ?? line.unit;
            return <tr key={line.item}>
              <td><span className={s.itemRow}><ItemThumb name={line.name} url={line.imageUrl} /><span className={s.itemCell}><strong>{line.name}</strong><small dir="ltr">{line.barcode ?? line.sku ?? ""}</small></span></span></td>
              <td>{unitName}{factor !== 1 && <small className={s.muted}> = {qty(factor)} {line.unit}</small>}</td>
              {priced && <td className={s.value}>{line.price !== null && line.price !== undefined ? `${money(line.price)} ر.س` : "—"}</td>}
              <td>{qty(inUnit(line.requested, factor))} {unitName}</td>
              {priced && (data.status === "approved" || data.status === "requested") ? <td className={(line.available ?? 0) < line.requested ? s.short : undefined}>{qty(line.available ?? 0)} {line.unit}</td> : null}
              <td>{mode === "dispatch" ? <input inputMode="decimal" value={amounts[line.item] ?? ""} aria-label={`الكمية المرسلة من ${line.name}`} aria-invalid={!(baseOf(line.item) >= 0 && baseOf(line.item) <= limit)}
                onChange={event => setAmounts(current => ({ ...current, [line.item]: event.target.value }))} /> : line.sent === null || line.sent === undefined ? "—" : `${qty(inUnit(line.sent, factor))} ${unitName}`}</td>
              <td>{mode === "receive" && editing ? <input inputMode="decimal" value={amounts[line.item] ?? ""} aria-label={`الكمية المستلمة من ${line.name}`}
                onChange={event => setAmounts(current => ({ ...current, [line.item]: event.target.value }))} /> : line.received === null || line.received === undefined ? "—" : `${qty(inUnit(line.received, factor))} ${unitName}`}</td>
              {showCost && priced && <><td className={s.value}>{line.sentValue ? money(line.sentValue) : "—"}</td>
              <td className={line.difference ? s.short : undefined}>{line.difference ? money(line.difference) : "—"}</td></>}
            </tr>;
          })}</tbody>
        </table></div>

        {mode === "dispatch" && <p className={s.note}>تخرج الكميات من {data.source.name} بمتوسط تكلفتها وتبقى في حساب البضاعة في الطريق حتى يؤكد {data.target.name} الاستلام</p>}
        {mode === "dispatch" && scope === "workshop" && <label className={s.reason}>مندوب التوصيل<span className={s.muted}>اختياري ويظهر الطلب لكل المندوبين إن لم تحدده</span>
          <select className={s.unitSelect} value={courier} onChange={event => setCourier(event.target.value)} aria-label="مندوب التوصيل" disabled={couriers === null}>
            <option value="">{couriers === null ? "جار تحميل المندوبين" : couriers.length ? "أي مندوب متاح" : "لا يوجد مندوب معرف"}</option>
            {(couriers ?? []).map(row => <option key={row.id} value={row.id}>{row.name}{row.code ? ` · ${row.code}` : ""}</option>)}</select></label>}
        {data.courier && <p className={s.note}>المندوب: {data.courier.name}{data.timeline.pickedUp ? ` · استلم من المعمل ${when(data.timeline.pickedUp.at)}` : " · لم يستلم الطلب بعد"}{data.timeline.delivered ? ` · سلّم للفرع ${when(data.timeline.delivered.at)}` : ""}</p>}
        {(mode === "reject" || mode === "cancel" || needsReason) && <label className={s.reason}>{mode === "reject" ? "سبب الرفض" : mode === "cancel" ? "سبب الإلغاء" : "سبب النقص في الاستلام"}
          {mode === "cancel" && <span className={s.muted}>اختياري</span>}
          <textarea value={reason} maxLength={500} onChange={event => setReason(event.target.value)} placeholder={needsReason && mode === "receive" ? "مثل كرتون تالف أو كمية ناقصة عند التسليم" : ""} /></label>}
        {invalid && <p className={p.error} role="status">{mode === "dispatch" ? "الكمية المرسلة بين صفر والكمية المطلوبة لكل صنف" : "الكمية المستلمة بين صفر والكمية المرسلة لكل صنف"}</p>}
        {needsReason && !reason.trim() && <p className={s.muted}>اكتب السبب لتفعيل زر التأكيد</p>}
        {mode === "receive" && short && <p className={p.error} role="status">الفرق بين المرسل والمستلم يُقيد على حساب عجز وفروقات التحويلات المخزنية</p>}
        {message && <p className={message.error ? p.error : p.notice} role={message.error ? "alert" : "status"}>{message.text}</p>}
      </div>}
  </AldeemDialog>;
}

const escapeHtml = (value: string) => value.replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" }[char] ?? char));

/** «طلب من المعمل» anywhere the employee works (the cashier first): shown only with the workshop order tick, opens the same request form */
export function WorkshopRequestButton({ className }: { className?: string }) {
  const order = usePageCan("workshop-product-order");
  const [options, setOptions] = useState<TransferOptions | null>(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  if (!order.can("create")) return null;
  async function start() {
    setBusy(true); setMessage("");
    try {
      const result = await readTransferOptionsAction();
      if (!result.ok) { setMessage(result.message); return; }
      if (!result.data.sites.some(site => site.kind === "workshop")) { setMessage("لا يوجد مستودع معمل معرف بعد"); return; }
      setOptions(result.data);
    } catch { setMessage("تعذر الاتصال"); }
    finally { setBusy(false); }
  }
  return <>
    <button type="button" className={className} disabled={busy} onClick={() => void start()}><ClipboardList size={16} aria-hidden="true" />{busy ? "جار الفتح" : "طلب من المعمل"}</button>
    {message && <span role="status" className={s.muted}>{message}</span>}
    {options && <CreateTransfer kind="request" options={options} workshopOnly onClose={() => setOptions(null)} onDone={() => { setOptions(null); setMessage("وصل طلبك للمعمل وتتابعه من واجهة طلب المنتجات"); }} />}
  </>;
}
