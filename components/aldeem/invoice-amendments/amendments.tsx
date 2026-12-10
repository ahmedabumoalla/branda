"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { BadgeCheck, FilePenLine, Printer, ReceiptText, ShieldCheck, UserCheck, X } from "lucide-react";
import { AldeemDialog } from "@/components/aldeem/people/dialog";
import { useAldeemConfirm } from "@/components/aldeem/use-confirm";
import { AldeemReportExport } from "@/components/aldeem/report-export";
import { readInvoiceDetailAction } from "@/app/actions/finance-invoice-management";
import { readAmendmentApprovers, readAmendmentLines, readAmendmentMe, readAmendments, reviewAmendment, setAmendmentApprover, submitAmendment } from "@/app/actions/aldeem-invoice-amendments";
import { amendmentAmount, amendmentKindLabels, amendmentStatusLabels, validVat, type AmendmentApprovers, type AmendmentLine, type AmendmentMe, type AmendmentRequest } from "@/lib/aldeem/invoice-amendments";
import { financeReceiptQr } from "@/lib/finance/receipt-tax";
import type { FinanceDocument, FinanceDocumentLine } from "@/lib/finance/brand-finance";
import s from "./amendments.module.css";

const TillQueue = dynamic(() => import("@/components/aldeem/tax-counter-workspace").then(module => module.TaxApprovalQueue));

// Editing a confirmed invoice and adding the buyer's VAT number after it: an employee with the «تعديل» tick on sales
// invoices files a request, one of the approvers the owner named approves or rejects it with a reason; the database
// enforces both on every call and the buttons here only follow what it allows
const slug = "khayal-aldeem";
const locale = "ar-SA-u-nu-latn";
const money = new Intl.NumberFormat(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format;
const qty = new Intl.NumberFormat(locale, { maximumFractionDigits: 3 }).format;
const stamp = (value: string | null | undefined) => {
  const parsed = value ? new Date(value) : null;
  return parsed && !Number.isNaN(parsed.getTime()) ? new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short", calendar: "gregory", timeZone: "Asia/Riyadh" }).format(parsed) : "—";
};
const changed = () => window.dispatchEvent(new Event("aldeem-amendments"));

function useAmendmentMe() {
  const [me, setMe] = useState<AmendmentMe | null>(null);
  const [version, setVersion] = useState(0);
  useEffect(() => {
    let active = true;
    void readAmendmentMe().then(result => { if (active) setMe(result.ok ? result.data : null); }).catch(() => { if (active) setMe(null); });
    const refresh = () => setVersion(value => value + 1);
    window.addEventListener("aldeem-amendments", refresh);
    return () => { active = false; window.removeEventListener("aldeem-amendments", refresh); };
  }, [version]);
  return me;
}

/** The changes a request asks for, as the approver reads them before deciding */
function Changes({ row }: { row: AmendmentRequest }) {
  if (row.kind === "buyer") {
    const buyer = row.payload.buyer, previous = row.payload.previous;
    return <div className={s.scroll}><table className={s.changes}><thead><tr><th scope="col">البيان</th><th scope="col">قبل</th><th scope="col">بعد</th></tr></thead><tbody>
      <tr><td>الرقم الضريبي للمشتري</td><td><bdi>{previous?.vat || row.customerVat || "—"}</bdi></td><td><bdi>{buyer?.vat}</bdi></td></tr>
      <tr><td>الاسم القانوني</td><td>{previous?.name || row.customer || "—"}</td><td>{buyer?.name}</td></tr>
      <tr><td>العنوان</td><td>—</td><td>{buyer?.address}</td></tr>
    </tbody></table></div>;
  }
  return <div className={s.scroll}><table className={s.changes}><thead><tr><th scope="col">الصنف</th><th scope="col">الكمية الحالية</th><th scope="col">الكمية الجديدة</th><th scope="col">قيمة الإشعار</th></tr></thead><tbody>
    {(row.payload.lines ?? []).map(line => <tr key={line.lineId}><td>{line.name}{line.unit && <small> · {line.unit}</small>}</td><td>{qty(line.from)}</td><td>{qty(line.to)}</td><td>{money(line.amount)}</td></tr>)}
    <tr><th scope="row" colSpan={3}>إجمالي الإشعار الدائن شامل الضريبة</th><th>{money(Number(row.payload.total ?? 0))}</th></tr>
  </tbody></table></div>;
}

/** One request with the actions its viewer may take */
function RequestCard({ row, showInvoice, onDone }: { row: AmendmentRequest; showInvoice?: boolean; onDone: (row: AmendmentRequest) => void }) {
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [ask, confirmWindow] = useAldeemConfirm();
  async function decide(decision: "approve" | "reject" | "cancel") {
    if (busy) return;
    setError("");
    if (decision === "reject" && reason.trim().length < 3) { setError("اكتب سبب الرفض بثلاثة أحرف على الأقل"); return; }
    const message = decision === "approve"
      ? row.kind === "buyer" ? `يصدر إشعار دائن يلغي الفاتورة ${row.number} وفاتورة بديلة باسم المشتري ورقمه الضريبي هل تعتمد الطلب؟` : `يصدر إشعار دائن بقيمة ${money(Number(row.payload.total ?? 0))} ريال ويعود المخزون إلى مستودع الفاتورة هل تعتمد الطلب؟`
      : decision === "reject" ? "يُرفض الطلب ويصل السبب إلى مقدمه هل تتابع؟" : "يُلغى طلب التعديل هل تتابع؟";
    if (!await ask(message, decision === "approve" ? "اعتماد التعديل" : decision === "reject" ? "رفض الطلب" : "إلغاء الطلب")) return;
    setBusy(true);
    try {
      const result = await reviewAmendment(row.id, decision, reason);
      if (!result.ok) { setError(result.message); return; }
      setRejecting(false); setReason(""); onDone(result.data); changed();
    } catch { setError("تعذر تأكيد المراجعة حدّث الصفحة للتحقق من حالة الطلب"); }
    finally { setBusy(false); }
  }
  async function print() {
    setError("");
    try { await printAmendment(row); } catch (cause) { setError(cause instanceof Error ? cause.message : "تعذر تجهيز المستند للطباعة"); }
  }
  return <article className={s.item} aria-label={`${amendmentKindLabels[row.kind]} للفاتورة ${row.number}`}>
    {confirmWindow}
    <div className={s.itemHead}>
      <strong>{amendmentKindLabels[row.kind]}{showInvoice && <> · فاتورة <bdi>#{row.number}</bdi></>}</strong>
      <span className={s.badge} data-status={row.status}>{amendmentStatusLabels[row.status]}</span>
    </div>
    <div className={s.meta}>
      <span>طلبه {row.requester} · {stamp(row.requestedAt)}</span>
      {showInvoice && <span>العميل {row.customer} · إجمالي الفاتورة {money(Number(row.total))}</span>}
      {row.reviewer && <span>{row.status === "cancelled" ? "ألغاه" : row.status === "approved" ? "اعتمده" : "راجعه"} {row.reviewer} · {stamp(row.reviewedAt)}</span>}
    </div>
    <p className={s.note}>سبب التعديل · {row.reason}</p>
    <Changes row={row} />
    {row.reviewReason && <p className={s.error}>سبب الرفض · {row.reviewReason}</p>}
    {row.status === "approved" && row.result && <p className={s.success}>{row.kind === "buyer"
      ? <>صدر الإشعار الدائن <bdi>{row.result.credit}</bdi> والفاتورة البديلة <bdi>{row.result.replacement}</bdi></>
      : <>صدر إشعار المرتجع <bdi>{row.result.refundNumber}</bdi> بقيمة {money(Number(row.result.refundTotal ?? 0))} ريال منها {money(Number(row.result.refundPaid ?? 0))} مسترد</>}</p>}
    {rejecting && <label className={s.field}>سبب الرفض<textarea value={reason} maxLength={300} onChange={event => setReason(event.target.value)} placeholder="يظهر السبب لمقدم الطلب" /></label>}
    {error && <p className={s.error} role="alert">{error}</p>}
    <div className={s.actions}>
      {row.status === "pending" && row.canReview && !rejecting && <button type="button" className={s.primary} disabled={busy} onClick={() => void decide("approve")}><BadgeCheck size={16} aria-hidden="true" />{busy ? "جار الاعتماد" : "اعتماد التعديل"}</button>}
      {row.status === "pending" && row.canReview && (rejecting
        ? <><button type="button" className={s.danger} disabled={busy} onClick={() => void decide("reject")}>تأكيد الرفض</button><button type="button" className={s.ghost} disabled={busy} onClick={() => { setRejecting(false); setError(""); }}>تراجع</button></>
        : <button type="button" className={s.danger} disabled={busy} onClick={() => setRejecting(true)}><X size={16} aria-hidden="true" />رفض مع السبب</button>)}
      {row.status === "pending" && row.mine && !rejecting && <button type="button" className={s.button} disabled={busy} onClick={() => void decide("cancel")}>إلغاء طلبي</button>}
      {row.status === "approved" && <button type="button" className={s.button} onClick={() => void print()}><Printer size={16} aria-hidden="true" />{row.kind === "buyer" ? "طباعة الإشعار والفاتورة البديلة" : "طباعة الإشعار الدائن"}</button>}
    </div>
  </article>;
}

/** The invoice's amendment history and the request buttons, inside the invoice details */
export function InvoiceAmendmentPanel({ documentId, number, onChanged }: { documentId: string; number: string; onChanged: () => void }) {
  const me = useAmendmentMe();
  const [rows, setRows] = useState<AmendmentRequest[] | null>(null);
  const [error, setError] = useState("");
  const [dialog, setDialog] = useState<"" | "lines" | "buyer">("");
  const [version, setVersion] = useState(0);
  useEffect(() => {
    let active = true;
    setError("");
    void readAmendments({ documentId }).then(result => { if (!active) return; if (result.ok) setRows(result.data); else setError(result.message); })
      .catch(() => { if (active) setError("تعذر تحميل طلبات التعديل"); });
    return () => { active = false; };
  }, [documentId, version]);
  const pending = rows?.some(row => row.status === "pending");
  const buyerDone = rows?.some(row => row.kind === "buyer" && (row.status === "approved" || row.status === "pending"));
  if (!me || (!me.canRequest && !me.approver && !rows?.length)) return null;
  const done = (row: AmendmentRequest) => { setRows(previous => previous ? [row, ...previous.filter(item => item.id !== row.id)] : [row]); if (row.status === "approved") onChanged(); };
  return <section className={s.panel} aria-labelledby="aldeem-amend-title">
    <div className={s.head}>
      <div className={s.title}><span><FilePenLine size={20} aria-hidden="true" /></span><div><h3 id="aldeem-amend-title">تعديل الفاتورة بعد تأكيدها</h3><p>يُقدَّم الطلب ويعتمده المسؤول المحدد من المالك ويصدر عنه مستند ضريبي مرتبط بالفاتورة</p></div></div>
      {me.canRequest && <div className={s.actions}>
        <button type="button" className={s.button} disabled={!rows || pending} onClick={() => setDialog("lines")}><ReceiptText size={16} aria-hidden="true" />طلب تعديل كميات الفاتورة</button>
        <button type="button" className={s.primary} disabled={!rows || pending || buyerDone} onClick={() => setDialog("buyer")}><ShieldCheck size={16} aria-hidden="true" />إضافة رقم ضريبي للمشتري</button>
      </div>}
    </div>
    {pending && me.canRequest && <p className={s.note}>على الفاتورة طلب بانتظار الاعتماد ويُقدَّم طلب جديد بعد البت فيه</p>}
    {error && <p className={s.error} role="alert">{error} <button type="button" className={s.ghost} onClick={() => setVersion(value => value + 1)}>إعادة المحاولة</button></p>}
    {rows && rows.length > 0 && <div className={s.list}>{rows.map(row => <RequestCard key={row.id} row={row} onDone={done} />)}</div>}
    {rows && !rows.length && <p className={s.note}>لا توجد طلبات تعديل على هذه الفاتورة</p>}
    {dialog && <AmendmentRequestDialog kind={dialog} documentId={documentId} number={number} onClose={() => setDialog("")} onSaved={row => { setDialog(""); done(row); changed(); }} />}
  </section>;
}

function AmendmentRequestDialog({ kind, documentId, number, onClose, onSaved }: { kind: "lines" | "buyer"; documentId: string; number: string; onClose: () => void; onSaved: (row: AmendmentRequest) => void }) {
  const requestId = useRef(crypto.randomUUID());
  const [lines, setLines] = useState<AmendmentLine[] | null>(kind === "lines" ? null : []);
  const [wanted, setWanted] = useState<Record<string, string>>({});
  const [buyer, setBuyer] = useState({ vat: "", name: "", address: "" });
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    if (kind !== "lines") return;
    let active = true;
    void readAmendmentLines(documentId).then(result => {
      if (!active) return;
      if (!result.ok) { setError(result.message); setLines([]); return; }
      setLines(result.data); setWanted(Object.fromEntries(result.data.map(line => [line.lineId, String(Number(line.remaining))])));
    }).catch(() => { if (active) { setError("تعذر تحميل بنود الفاتورة"); setLines([]); } });
    return () => { active = false; };
  }, [kind, documentId]);
  const changes = useMemo(() => (lines ?? []).map(line => {
    const to = Number(wanted[line.lineId] ?? line.remaining);
    return { line, to, back: Number.isFinite(to) ? Math.max(0, Number(line.remaining) - to) : 0, valid: Number.isFinite(to) && to >= 0 && to <= Number(line.remaining) };
  }), [lines, wanted]);
  const total = changes.reduce((sum, change) => sum + amendmentAmount(change.line, change.back), 0);
  async function save() {
    if (busy) return;
    setError("");
    if (reason.trim().length < 3) { setError("اكتب سبب التعديل بثلاثة أحرف على الأقل"); return; }
    if (kind === "buyer" && !validVat(buyer.vat.trim())) { setError("الرقم الضريبي 15 رقمًا يبدأ وينتهي بالرقم 3"); return; }
    if (kind === "buyer" && (buyer.name.trim().length < 2 || buyer.address.trim().length < 3)) { setError("أكمل الاسم القانوني وعنوان المشتري"); return; }
    if (kind === "lines" && changes.some(change => !change.valid)) { setError("الكمية الجديدة بين صفر والكمية الحالية"); return; }
    if (kind === "lines" && !changes.some(change => change.back > 0)) { setError("خفّض كمية بند واحد على الأقل"); return; }
    setBusy(true);
    try {
      const result = await submitAmendment(kind === "buyer"
        ? { kind, documentId, requestId: requestId.current, reason: reason.trim(), buyer: { vat: buyer.vat.trim(), name: buyer.name.trim(), address: buyer.address.trim() } }
        : { kind, documentId, requestId: requestId.current, reason: reason.trim(), lines: changes.filter(change => change.back > 0).map(change => ({ lineId: change.line.lineId, quantity: change.to })) });
      if (!result.ok) { setError(result.message); return; }
      onSaved(result.data);
    } catch { setError("تعذر تأكيد حفظ الطلب حدّث الفاتورة للتحقق منه"); }
    finally { setBusy(false); }
  }
  return <AldeemDialog open size="lg" icon={kind === "buyer" ? <ShieldCheck size={20} /> : <FilePenLine size={20} />} title={kind === "buyer" ? "إضافة رقم ضريبي للمشتري" : "طلب تعديل كميات الفاتورة"} subtitle={`الفاتورة #${number} · يصل الطلب إلى المسؤول المحدد للاعتماد`} onClose={onClose}
    footer={<div className={s.actions}><button type="button" className={s.primary} disabled={busy || lines === null} onClick={() => void save()}>{busy ? "جار إرسال الطلب" : "إرسال الطلب للاعتماد"}</button><button type="button" className={s.button} disabled={busy} onClick={onClose}>إلغاء</button></div>}>
    <div className={s.form}>
      {kind === "buyer" ? <>
        <p className={s.note}>عند الاعتماد يصدر إشعار دائن يلغي الفاتورة الحالية وفاتورة ضريبية بديلة باسم المشتري ورقمه الضريبي بالمبالغ نفسها</p>
        <div className={s.grid}>
          <label className={s.field}>الرقم الضريبي للمشتري<input inputMode="numeric" dir="ltr" maxLength={15} value={buyer.vat} onChange={event => setBuyer({ ...buyer, vat: event.target.value.replace(/[^0-9]/g, "") })} placeholder="3XXXXXXXXXXXXX3" /><small>15 رقمًا يبدأ وينتهي بالرقم 3</small></label>
          <label className={s.field}>الاسم القانوني للمشتري<input maxLength={150} value={buyer.name} onChange={event => setBuyer({ ...buyer, name: event.target.value })} /></label>
        </div>
        <label className={s.field}>عنوان المشتري<input maxLength={400} value={buyer.address} onChange={event => setBuyer({ ...buyer, address: event.target.value })} placeholder="المدينة والحي والشارع" /></label>
      </> : <>
        <p className={s.note}>تخفيض الكمية يصدر عند الاعتماد إشعارًا دائنًا عبر سجل المرتجعات ويعيد الكمية إلى مستودع الفاتورة ويرد المدفوع إلى حسابه</p>
        {lines === null ? <p className={s.note}>جار تحميل بنود الفاتورة</p> : <div className={s.scroll}><table className={s.changes}><thead><tr><th scope="col">الصنف</th><th scope="col">الكمية الحالية</th><th scope="col">الكمية الجديدة</th><th scope="col">قيمة الإشعار</th></tr></thead><tbody>
          {changes.map(({ line, back, valid }) => <tr key={line.lineId}><td>{line.name}{line.unit && <small> · {line.unit}</small>}{Number(line.returned) > 0 && <small> · سبق إرجاع {qty(Number(line.returned))}</small>}</td><td>{qty(Number(line.remaining))}</td>
            <td><input className={s.qty} type="number" min={0} max={Number(line.remaining)} step="any" aria-label={`الكمية الجديدة لـ ${line.name}`} aria-invalid={!valid} value={wanted[line.lineId] ?? ""} onChange={event => setWanted({ ...wanted, [line.lineId]: event.target.value })} disabled={Number(line.remaining) <= 0} /></td>
            <td>{money(amendmentAmount(line, back))}</td></tr>)}
          <tr><th scope="row" colSpan={3}>إجمالي الإشعار الدائن شامل الضريبة</th><th>{money(total)}</th></tr>
        </tbody></table></div>}
      </>}
      <label className={s.field}>سبب التعديل<textarea maxLength={300} value={reason} onChange={event => setReason(event.target.value)} placeholder="يظهر السبب للمسؤول ويُحفظ في سجل الفاتورة" /></label>
      {error && <p className={s.error} role="alert">{error}</p>}
    </div>
  </AldeemDialog>;
}

type Tab = "pending" | "approved" | "rejected" | "cancelled" | "" | "till";
const tabs: [Tab, string][] = [["pending", "بانتظار الاعتماد"], ["approved", "المعتمدة"], ["rejected", "المرفوضة"], ["cancelled", "الملغاة"], ["", "الكل"]];

/** The toolbar entry of the sales invoices register: the approvers' queue, and a requester's own requests */
export function AmendmentQueueButton({ className, countClassName }: { className?: string; countClassName?: string }) {
  const me = useAmendmentMe();
  const [open, setOpen] = useState(false);
  if (!me || (!me.canRequest && !me.approver)) return null;
  const pending = me.approver ? me.pending : 0;
  return <>
    <button type="button" className={className} onClick={() => setOpen(true)}><FilePenLine size={16} aria-hidden="true" />{me.approver ? "طلبات تعديل الفواتير" : "طلبات التعديل التي قدمتها"}{pending > 0 && <span className={countClassName ?? s.count} aria-label={`${pending} طلب بانتظار الاعتماد`}>{pending}</span>}</button>
    {open && <AldeemDialog open size="xl" icon={<FilePenLine size={20} />} title={me.approver ? "طلبات تعديل الفواتير" : "طلبات التعديل التي قدمتها"} subtitle={me.approver ? "اعتماد أو رفض تعديل الفواتير المؤكدة وإضافة الرقم الضريبي للمشتري" : "حالة طلباتك وسبب الرفض إن وجد"} onClose={() => setOpen(false)}><AmendmentQueue approver={me.approver} /></AldeemDialog>}
  </>;
}

export function AmendmentQueue({ approver }: { approver: boolean }) {
  const [tab, setTab] = useState<Tab>(approver ? "pending" : "");
  const [rows, setRows] = useState<AmendmentRequest[] | null>(null);
  const [error, setError] = useState("");
  const [version, setVersion] = useState(0);
  useEffect(() => {
    if (tab === "till") return;
    let active = true;
    setRows(null); setError("");
    void readAmendments({ status: tab }).then(result => { if (!active) return; if (result.ok) setRows(result.data); else { setError(result.message); setRows([]); } })
      .catch(() => { if (active) { setError("تعذر تحميل طلبات التعديل"); setRows([]); } });
    return () => { active = false; };
  }, [tab, version]);
  const report = useCallback(async () => ({
    title: "طلبات تعديل فواتير المبيعات", period: tabs.find(([value]) => value === tab)?.[1],
    columns: ["الفاتورة", "النوع", "العميل", { label: "إجمالي الفاتورة", kind: "money" as const, total: true }, { label: "قيمة الإشعار", kind: "money" as const, total: true }, "مقدم الطلب", { label: "تاريخ الطلب", kind: "datetime" as const }, "السبب", "الحالة", "المراجع", "سبب الرفض", "المستند الصادر"],
    rows: (rows ?? []).map(row => [`#${row.number}`, amendmentKindLabels[row.kind], row.customer, Number(row.total), row.kind === "lines" ? Number(row.payload.total ?? 0) : 0, row.requester, row.requestedAt, row.reason, amendmentStatusLabels[row.status], row.reviewer, row.reviewReason,
      row.result ? row.kind === "buyer" ? `${row.result.credit} · ${row.result.replacement}` : row.result.refundNumber : null]),
    notes: ["قيمة الإشعار لتعديل الكميات شاملة الضريبة وتصحيح المشتري لا يغير المبالغ"],
  }), [rows, tab]);
  return <div className={s.form}>
    <div className={s.head}>
      <div className={s.tabs} role="group" aria-label="حالة الطلب">{tabs.map(([value, label]) => <button type="button" key={label} aria-pressed={tab === value} onClick={() => setTab(value)}>{label}</button>)}{approver && <button type="button" aria-pressed={tab === "till"} onClick={() => setTab("till")}>طلبات الكاشير</button>}</div>
      {tab !== "till" && <AldeemReportExport disabled={!rows?.length} build={report} />}
    </div>
    {tab === "till" ? <TillQueue demo={false} /> : <>
    {error && <p className={s.error} role="alert">{error} <button type="button" className={s.ghost} onClick={() => setVersion(value => value + 1)}>إعادة المحاولة</button></p>}
    {rows === null ? <p className={s.note}>جار تحميل الطلبات</p> : rows.length ? <div className={s.list}>{rows.map(row => <RequestCard key={row.id} row={row} showInvoice onDone={next => setRows(previous => (previous ?? []).map(item => item.id === next.id ? next : item).filter(item => !tab || item.status === tab))} />)}</div>
      : <div className={s.empty}><strong>{tab === "pending" ? "لا توجد طلبات بانتظار الاعتماد" : "لا توجد طلبات في هذه القائمة"}</strong><span>تظهر هنا طلبات تعديل الفواتير المؤكدة فور تقديمها</span></div>}
    </>}
  </div>;
}

/** Sales invoice settings: who approves amendments; the owner, or whoever may edit these settings, names them */
export function AmendmentApproversCard() {
  const [data, setData] = useState<AmendmentApprovers | null>(null);
  const [hidden, setHidden] = useState(false);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [version, setVersion] = useState(0);
  useEffect(() => {
    let active = true;
    void readAmendmentApprovers().then(result => { if (!active) return; if (result.ok) setData(result.data); else setHidden(true); }).catch(() => { if (active) setHidden(true); });
    return () => { active = false; };
  }, [version]);
  if (hidden) return null;
  const named = new Set(data?.approvers.map(row => row.userId));
  async function toggle(userId: string, on: boolean) {
    if (busy) return;
    setBusy(userId); setError("");
    try {
      const result = await setAmendmentApprover(userId, on);
      if (!result.ok) { setError(result.message); return; }
      setVersion(value => value + 1); changed();
    } catch { setError("تعذر حفظ مسؤول الاعتماد"); }
    finally { setBusy(""); }
  }
  return <section className={s.panel} aria-labelledby="aldeem-amend-approvers">
    <div className={s.title}><span><UserCheck size={20} aria-hidden="true" /></span><div><h3 id="aldeem-amend-approvers">مسؤولو اعتماد تعديل الفواتير</h3><p>يعتمد المحددون هنا تعديل الفواتير المؤكدة وإضافة الرقم الضريبي للمشتري ومنها طلبات الكاشير ويبقى المالك معتمدًا دائمًا</p></div></div>
    {!data ? <p className={s.note}>جار تحميل الموظفين</p> : <div className={s.people}>
      {data.candidates.map(person => {
        const on = named.has(person.userId);
        return <div className={s.person} key={person.userId}>
          <span><strong>{person.name || "موظف"}{person.code && <small> · <bdi>{person.code}</bdi></small>}</strong>
            <small>{on ? person.opensInvoices ? "مسؤول اعتماد" : "محدد ولا يملك عرض فواتير المبيعات فلن يعتمد حتى يُمنح العرض" : person.opensInvoices ? "يعرض فواتير المبيعات" : "لا يملك عرض فواتير المبيعات"}</small></span>
          <button type="button" className={on ? s.danger : s.button} disabled={!data.canManage || !!busy || person.self} title={person.self ? "لا يعين أحد نفسه مسؤولًا" : undefined} onClick={() => void toggle(person.userId, !on)}>{busy === person.userId ? "جار الحفظ" : on ? "إزالة من المسؤولين" : "تعيين مسؤولًا"}</button>
        </div>;
      })}
      {data.approvers.filter(row => !data.candidates.some(person => person.userId === row.userId)).map(row => <div className={s.person} key={row.userId}><span><strong>{row.name}</strong><small>حساب غير نشط ولا يعتمد</small></span>
        <button type="button" className={s.danger} disabled={!data.canManage || !!busy} onClick={() => void toggle(row.userId, false)}>إزالة من المسؤولين</button></div>)}
      {!data.candidates.length && <p className={s.note}>لا يوجد موظفون نشطون لهم دخول بعد</p>}
    </div>}
    {error && <p className={s.error} role="alert">{error}</p>}
  </section>;
}

const escape = (value: unknown) => String(value ?? "").replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]!);

/** The tax documents an approved request issued, as Aldeem A4 pages with the ZATCA QR, read from the ledger */
async function printAmendment(row: AmendmentRequest) {
  const view = window.open("", "_blank");
  if (!view) throw new Error("اسمح للمتصفح بفتح نافذة الطباعة ثم أعد المحاولة");
  view.document.write("<p dir=rtl style='font-family:Tahoma;padding:24px'>جار تجهيز المستند</p>");
  try {
    const original = await readInvoiceDetailAction(row.documentId, slug);
    if (!original.ok) throw new Error(original.message);
    const invoice = original.data.document;
    const seller = invoice.receipt_seller ?? (row.seller?.vatNumber ? { name: row.seller.name ?? "", vatNumber: row.seller.vatNumber } : null);
    const pages: string[] = [];
    if (row.kind === "buyer" && row.result) {
      const buyer = row.result.buyer ?? row.payload.buyer;
      const issued = row.result.issuedAt ?? row.reviewedAt ?? new Date().toISOString();
      pages.push(page({ title: "إشعار دائن", subtitle: `يلغي الفاتورة الضريبية #${row.number}`, number: row.result.credit ?? "", issued, seller, buyerName: row.customer, buyerVat: row.customerVat, lines: invoice.lines, total: invoice.total, tax: invoice.tax, discount: invoice.discount, kind: "refund", reason: row.reason }));
      pages.push(page({ title: "فاتورة ضريبية", subtitle: `بديلة للفاتورة #${row.number} بعد إضافة بيانات المشتري`, number: row.result.replacement ?? "", issued, seller, buyerName: buyer?.name ?? "", buyerVat: buyer?.vat ?? "", buyerAddress: buyer?.address, lines: invoice.lines, total: invoice.total, tax: invoice.tax, discount: invoice.discount, kind: "sale", reason: "" }));
    } else if (row.kind === "lines" && row.result?.refundId) {
      const refund = await readInvoiceDetailAction(row.result.refundId, slug);
      if (!refund.ok) throw new Error(refund.message);
      const doc = refund.data.document;
      pages.push(page({ title: "إشعار دائن", subtitle: `تعديل كميات الفاتورة الضريبية #${row.number}`, number: row.result.refundNumber ?? "", issued: doc.created_at, seller: doc.receipt_seller ?? seller, buyerName: row.customer, buyerVat: row.customerVat, lines: doc.lines, total: doc.total, tax: doc.tax, discount: doc.discount, kind: "refund", reason: row.reason }));
    } else throw new Error("لم يصدر مستند لهذا الطلب");
    view.document.open();
    view.document.write(`<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>${escape(row.kind === "buyer" ? `تصحيح الفاتورة ${row.number}` : `إشعار دائن ${row.result?.refundNumber ?? ""}`)}</title><style>${printCss}</style></head><body>${pages.join("")}<script>window.onload=function(){setTimeout(function(){window.print()},150)}</script></body></html>`);
    view.document.close();
  } catch (cause) { view.close(); throw cause; }
}

function page(input: { title: string; subtitle: string; number: string; issued: string; seller: { name: string; vatNumber: string } | null; buyerName: string; buyerVat: string; buyerAddress?: string; lines: FinanceDocumentLine[]; total: number; tax: number; discount: number; kind: "sale" | "refund"; reason: string }) {
  const qr = financeReceiptQr({ kind: input.kind, receipt_seller: input.seller, total: Number(input.total), tax: Number(input.tax), created_at: input.issued, local_created_at: null } as Pick<FinanceDocument, "kind" | "receipt_seller" | "total" | "tax" | "created_at" | "local_created_at">);
  const net = Number(input.total) - Number(input.tax);
  return `<section class="page"><header><div><span class="brand">${escape(input.seller?.name ?? "")}</span><small>الرقم الضريبي <bdi>${escape(input.seller?.vatNumber ?? "")}</bdi></small></div><div class="doc"><h1>${escape(input.title)}</h1><p>${escape(input.subtitle)}</p></div></header>
  <dl class="facts"><div><dt>رقم المستند</dt><dd><bdi>${escape(input.number)}</bdi></dd></div><div><dt>تاريخ الإصدار</dt><dd>${escape(stamp(input.issued))}</dd></div><div><dt>المشتري</dt><dd>${escape(input.buyerName || "عميل نقدي")}</dd></div><div><dt>الرقم الضريبي للمشتري</dt><dd><bdi>${escape(input.buyerVat || "—")}</bdi></dd></div>${input.buyerAddress ? `<div><dt>عنوان المشتري</dt><dd>${escape(input.buyerAddress)}</dd></div>` : ""}</dl>
  <table><thead><tr><th>الصنف</th><th>الكمية</th><th>سعر الوحدة</th><th>الصافي</th><th>الضريبة</th><th>الإجمالي</th></tr></thead><tbody>${input.lines.map(line => `<tr><td>${escape(line.name)}${line.unit_label ? ` <small>${escape(line.unit_label)}</small>` : ""}</td><td>${qty(Number(line.quantity))}</td><td>${money(Number(line.unit_price))}</td><td>${money(Number(line.net))}</td><td>${money(Number(line.tax))}</td><td>${money(Number(line.net) + Number(line.tax))}</td></tr>`).join("")}</tbody></table>
  <div class="foot">${qr ? `<svg viewBox="0 0 ${qr.size} ${qr.size}" width="132" height="132" role="img" aria-label="رمز الفاتورة الضريبي"><rect width="100%" height="100%" fill="#fff"/><path d="${qr.path}" fill="#2b1633"/></svg>` : "<span></span>"}
  <dl class="totals">${Number(input.discount) > 0 ? `<div><dt>الخصم</dt><dd>${money(Number(input.discount))}</dd></div>` : ""}<div><dt>الإجمالي قبل الضريبة</dt><dd>${money(net)}</dd></div><div><dt>ضريبة القيمة المضافة 15%</dt><dd>${money(Number(input.tax))}</dd></div><div class="grand"><dt>الإجمالي شامل الضريبة</dt><dd>${money(Number(input.total))} ريال</dd></div></dl></div>
  ${input.reason ? `<p class="reason">سبب الإصدار · ${escape(input.reason)}</p>` : ""}</section>`;
}

const printCss = `@page{size:A4;margin:14mm}*{box-sizing:border-box}body{margin:0;font-family:Aldeem,"Segoe UI",Tahoma,sans-serif;color:#2b1633;background:#fff}
.page{page-break-after:always;padding:6mm 2mm;display:grid;gap:16px}.page:last-child{page-break-after:auto}
header{display:flex;justify-content:space-between;align-items:flex-start;gap:16px;padding-bottom:14px;border-bottom:3px solid #e9bf6c}
.brand{display:block;font-size:20px;font-weight:800;color:#4f2360}header small{color:#766379;font-size:12px}
.doc{text-align:left}.doc h1{margin:0;font-size:24px;color:#6b347e}.doc p{margin:4px 0 0;color:#766379;font-size:12.5px}
.facts{display:grid;grid-template-columns:repeat(2,1fr);gap:8px 18px;margin:0;padding:12px 14px;border:1px solid #eadde7;border-radius:12px;background:#fffafd}
.facts div{display:flex;justify-content:space-between;gap:10px;font-size:12.5px}dt{color:#766379}dd{margin:0;font-weight:700}
table{width:100%;border-collapse:collapse;font-size:12.5px}th{background:#4f2360;color:#fff;font-weight:700;padding:8px;text-align:start}td{padding:8px;border-bottom:1px solid #eadde7}td small{color:#766379}
.foot{display:flex;justify-content:space-between;align-items:flex-end;gap:18px}.totals{min-width:280px;margin:0;display:grid;gap:6px}.totals div{display:flex;justify-content:space-between;gap:14px;font-size:13px}
.grand{padding-top:8px;border-top:2px solid #e9bf6c;font-size:15px!important;color:#4f2360}.reason{margin:0;padding:10px 12px;border-radius:10px;background:#fbe9f1;font-size:12.5px}`;
