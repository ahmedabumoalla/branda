"use client";

import { Fragment, useCallback, useEffect, useMemo, useState, useTransition } from "react";
import { CalendarClock, CalendarPlus, Check, ClipboardCheck, FileText, HandCoins, IdCard, ReceiptText, RefreshCw, Undo2, UserRound, X } from "lucide-react";
import { cancelAldeemSelfAdvanceAction, cancelAldeemSelfLeaveAction, decideAldeemSelfLeaveAction, readAldeemSelfFileAction, requestAldeemSelfAdvanceAction, requestAldeemSelfLeaveAction } from "@/app/actions/aldeem-self-service";
import { payslipView, SELF_DAY_STATUS, SELF_LOAN_STATUS, SELF_PAYSLIP_STATUS, SELF_REQUEST_STATUS, SELF_REQUEST_TYPES, type AldeemSelfApproval, type AldeemSelfFile, type AldeemSelfLoan, type AldeemSelfPayslip, type AldeemSelfRequest } from "@/lib/aldeem/self-service";
import { hrIdTypes } from "@/lib/erp/hr";
import { periodLabel } from "@/lib/export/aldeem-report";
import { AldeemReportExport } from "@/components/aldeem/report-export";
import { AldeemDialog } from "./dialog";
import { AldeemSkeleton } from "@/components/aldeem/skeleton";
import s from "./employee-self.module.css";

type Tab = "profile" | "attendance" | "requests" | "payslips" | "loans" | "approvals";
const TABS: { id: Tab; title: string; icon: typeof UserRound }[] = [
  { id: "profile", title: "ملفي", icon: IdCard },
  { id: "attendance", title: "حضوري", icon: CalendarClock },
  { id: "requests", title: "طلباتي", icon: FileText },
  { id: "payslips", title: "قسائم راتبي", icon: ReceiptText },
  { id: "loans", title: "سلفي", icon: HandCoins },
  { id: "approvals", title: "بانتظار اعتمادي", icon: ClipboardCheck },
];
const money = (value: number | null | undefined, currency = "SAR") => `${Number(value ?? 0).toLocaleString("ar-SA", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${currency === "SAR" ? "ر.س" : currency}`;
const day = (value: string | null | undefined) => value ? new Intl.DateTimeFormat("ar-SA-u-ca-gregory", { day: "numeric", month: "short", year: "numeric" }).format(new Date(value.slice(0, 10) + "T12:00:00")) : "—";
const hours = (minutes: number) => minutes ? `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, "0")}` : "—";
const tone = (status: string) => ["approved", "paid", "present", "closed", "active"].includes(status) ? "green" : ["rejected", "absent"].includes(status) ? "red" : ["pending", "partial", "draft"].includes(status) ? "gold" : status === "cancelled" ? "muted" : undefined;
const nextMonth = (today: string) => { const [y, m] = today.split("-").map(Number); return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`; };
const installmentsLabel = (n: number) => n === 1 ? "قسط شهري واحد" : n === 2 ? "قسطين شهريين" : n <= 10 ? `${n.toLocaleString("ar-SA")} أقساط شهرية` : `${n.toLocaleString("ar-SA")} قسطًا شهريًا`;
const emptyAdvance = (today: string) => ({ amount: "", installmentAmount: "", month: nextMonth(today), note: "" });
const emptyRequest = (today: string) => ({ type: "leave" as AldeemSelfRequest["type"], leaveTypeId: "", from: today, to: today, minutes: 30, description: "" });

/** «بياناتي»: the employee's own file, attendance of a month, leave and permission requests, payslips and advances */
export function AldeemSelfService() {
  const [tab, setTab] = useState<Tab>("profile");
  const [file, setFile] = useState<AldeemSelfFile | null>(null);
  const [month, setMonth] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [loading, startLoading] = useTransition();
  const [saving, startSaving] = useTransition();
  const [draft, setDraft] = useState<ReturnType<typeof emptyRequest> | null>(null);
  const [slip, setSlip] = useState<AldeemSelfPayslip | null>(null);
  const [advance, setAdvance] = useState<ReturnType<typeof emptyAdvance> | null>(null);
  const [decision, setDecision] = useState<{ row: AldeemSelfApproval; kind: "approve" | "reject"; note: string } | null>(null);
  // «attempted» keeps the page in its loading state until a read has actually finished: the server HTML and the first
  // paint before the read starts must never show the failure notice. A dropped connection or a timeout is retried twice
  const [attempted, setAttempted] = useState(false);
  const load = useCallback((target?: string) => startLoading(async () => {
    const offline = { ok: false as const, message: "تعذر الاتصال بالخادم حاول مجددًا" };
    let result: Awaited<ReturnType<typeof readAldeemSelfFileAction>> | typeof offline = offline;
    for (let attempt = 0; attempt < 3; attempt++) {
      result = await readAldeemSelfFileAction(target ? `${target}-01` : null).catch(() => offline);
      if (result.ok || !/^تعذر (الاتصال بالخادم|تحميل بياناتك حاول مجددًا)/.test(result.message)) break;
      if (attempt < 2) await new Promise(resolve => setTimeout(resolve, 1500 * (attempt + 1)));
    }
    if (result.ok) { setFile(result.data); setError(""); if (!target) setMonth(result.data.month.slice(0, 7)); }
    else setError(result.message);
    setAttempted(true);
  }), []);
  useEffect(() => { load(); }, [load]);
  const pending = file?.requests.filter(request => request.status === "pending").length ?? 0;
  const attendanceTotals = useMemo(() => (file?.attendance ?? []).reduce((sum, row) => ({ worked: sum.worked + row.worked, late: sum.late + row.late, overtime: sum.overtime + row.overtime, absent: sum.absent + (row.status === "absent" ? 1 : 0) }), { worked: 0, late: 0, overtime: 0, absent: 0 }), [file]);

  function submit() {
    if (!draft) return;
    setError("");
    startSaving(async () => {
      const short = draft.type === "delay" || draft.type === "early";
      const result = await requestAldeemSelfLeaveAction({ type: draft.type, leaveTypeId: short ? null : draft.leaveTypeId || null, from: draft.from, to: short ? draft.from : draft.to, minutes: short ? Number(draft.minutes) : 0, description: draft.description });
      if (!result.ok) { setError(result.message); return; }
      setDraft(null); setNotice("أُرسل طلبك إلى معتمدك وستظهر حالته هنا"); setTab("requests"); load(month);
    });
  }
  function withdraw(request: AldeemSelfRequest) {
    setError("");
    startSaving(async () => {
      const result = await cancelAldeemSelfLeaveAction(request.id, request.revision);
      if (!result.ok) { setError(result.message); return; }
      setNotice("سُحب الطلب"); load(month);
    });
  }

  function sendAdvance() {
    if (!advance) return;
    setError("");
    startSaving(async () => {
      const result = await requestAldeemSelfAdvanceAction({ amount: Number(advance.amount), installmentAmount: Number(advance.installmentAmount), startsOn: `${advance.month}-01`, note: advance.note });
      if (!result.ok) { setError(result.message); return; }
      setAdvance(null); setNotice("أُرسل طلب السلفة إلى الموارد البشرية وستظهر حالته هنا"); load(month);
    });
  }
  function withdrawAdvance(loan: AldeemSelfLoan) {
    setError("");
    startSaving(async () => {
      const result = await cancelAldeemSelfAdvanceAction(loan.id, loan.revision ?? 0);
      if (!result.ok) { setError(result.message); return; }
      setNotice("سُحب طلب السلفة"); load(month);
    });
  }
  function decide() {
    if (!decision) return;
    setError("");
    startSaving(async () => {
      const result = await decideAldeemSelfLeaveAction(decision.row.id, decision.row.revision, decision.kind, decision.note);
      if (!result.ok) { setError(result.message); return; }
      setDecision(null); setNotice(decision.kind === "approve" ? "اعتُمد الطلب" : "رُفض الطلب وأُبلغ الموظف بالسبب في صفحته"); load(month);
    });
  }
  const p = file?.profile;
  const tabs = TABS.filter(item => item.id !== "approvals" || tab === "approvals" || (file?.toApprove.length ?? 0) > 0);
  return <section className={s.wrap} aria-labelledby="self-title">
    <div className={s.head}>
      <h2 id="self-title"><span aria-hidden="true"><UserRound size={20} /></span>بياناتي</h2>
      <div className={s.tabs} role="tablist" aria-label="أقسام بياناتي">
        {tabs.map(({ id, title, icon: Icon }) => <button key={id} type="button" role="tab" aria-selected={tab === id} aria-controls={`self-${id}`} onClick={() => setTab(id)}><Icon size={16} aria-hidden="true" />{title}{id === "requests" && pending > 0 && <b aria-label="طلبات بانتظار الاعتماد">{pending}</b>}{id === "approvals" && (file?.toApprove.length ?? 0) > 0 && <b aria-label="طلبات بانتظار قرارك">{file?.toApprove.length}</b>}</button>)}
      </div>
    </div>
    {error && <p className={s.error} role="alert">{error}</p>}
    {notice && <p className={s.notice} role="status">{notice}</p>}
    {!file ? loading || !attempted ? <div className={s.panel}><p className={s.hint}>جار تحميل بياناتك</p><AldeemSkeleton label="جار تحميل بياناتك" rows={4} /></div> : <div className={s.panel}><p className={s.hint}>تعذر تحميل بياناتك</p><button type="button" className={s.ghost} style={{ justifySelf: "start" }} onClick={() => load()}><RefreshCw size={15} aria-hidden="true" />إعادة المحاولة</button></div> : <>
      {tab === "profile" && p && <div className={s.panel} id="self-profile" role="tabpanel">
        <div className={s.panelHead}><h3>ملفي الوظيفي</h3><span className={s.status}>{p.code}</span></div>
        <dl className={s.facts}>
          {([["الاسم", p.name], ["القسم", p.department], ["المسمى الوظيفي", p.designation], ["نوع الوظيفة", p.type], ["المستوى", p.level], ["الفرع", p.branch], ["المدير المباشر", p.manager], ["الوردية", p.shift], ["تاريخ المباشرة", day(p.joinDate)], ["الجوال", p.mobile], ["البريد", p.email],
            [hrIdTypes[p.idType as keyof typeof hrIdTypes] ?? "وثيقة الإثبات", p.idExpiry ? `تنتهي ${day(p.idExpiry)}` : null], ["آيبان الراتب", p.iban]] as [string, string | null][]).map(([label, value]) => <div key={label}><dt>{label}</dt><dd dir={label === "آيبان الراتب" || label === "الجوال" || label === "البريد" ? "ltr" : undefined} style={label === "آيبان الراتب" || label === "الجوال" || label === "البريد" ? { textAlign: "end" } : undefined}>{value || "—"}</dd></div>)}
        </dl>
        <p className={s.hint}>لتصحيح أي بيان في ملفك راجع الموارد البشرية</p>
      </div>}
      {tab === "attendance" && <div className={s.panel} id="self-attendance" role="tabpanel">
        <div className={s.panelHead}><h3>حضوري في الشهر</h3>
          <div className={s.tools}>
            <label className={s.month}>الشهر<input type="month" value={month} max={file.today.slice(0, 7)} onChange={event => { setMonth(event.target.value); if (event.target.value) load(event.target.value); }} /></label>
            <AldeemReportExport disabled={!file.attendance.length} build={() => ({ title: "حضوري", fileName: `حضور ${p?.code ?? ""} ${month}`, period: periodLabel(`${month}-01`, null), filters: [p ? `الموظف: ${p.name}` : null],
              columns: [{ label: "اليوم", kind: "date" }, "الوردية", "الحالة", "الدخول", "الخروج", { label: "ساعات العمل بالدقائق", kind: "number", total: true }, { label: "تأخير بالدقائق", kind: "number", total: true }, { label: "إضافي بالدقائق", kind: "number", total: true }],
              rows: file.attendance.map(row => [row.date, row.shift ?? "", SELF_DAY_STATUS[row.status] ?? row.status, row.checkIn ?? "", row.checkOut ?? "", row.worked, row.late, row.overtime]), totalLabel: "الإجمالي" })} />
          </div>
        </div>
        <div className={s.summary}>
          <div><strong>{hours(attendanceTotals.worked)}</strong><small>ساعات العمل</small></div>
          <div><strong>{attendanceTotals.late.toLocaleString("ar-SA")}</strong><small>دقائق تأخير</small></div>
          <div><strong>{hours(attendanceTotals.overtime)}</strong><small>ساعات إضافية</small></div>
          <div><strong>{attendanceTotals.absent.toLocaleString("ar-SA")}</strong><small>أيام غياب</small></div>
        </div>
        {file.attendance.length ? <div className={s.tableWrap}><table className={s.table}><thead><tr><th>اليوم</th><th>الوردية</th><th>الحالة</th><th>الدخول</th><th>الخروج</th><th>ساعات العمل</th><th>التأخير</th><th>الإضافي</th></tr></thead>
          <tbody>{file.attendance.map(row => <tr key={row.date + row.slot}><td>{day(row.date)}</td><td>{row.shift ?? "—"}</td><td><span className={s.status} data-tone={tone(row.status)}>{SELF_DAY_STATUS[row.status] ?? row.status}</span></td><td className={s.num}>{row.checkIn ?? "—"}</td><td className={s.num}>{row.checkOut ?? "—"}</td><td className={s.num}>{hours(row.worked)}</td><td className={s.num}>{row.late ? `${row.late} د` : "—"}</td><td className={s.num}>{hours(row.overtime)}</td></tr>)}</tbody></table></div>
          : file.logs.length ? <div className={s.tableWrap}><table className={s.table}><thead><tr><th>الوقت</th><th>الحركة</th></tr></thead><tbody>{file.logs.map(log => <tr key={log.at + log.direction}><td className={s.num}>{log.at}</td><td>{log.direction === "in" ? "دخول" : "خروج"}</td></tr>)}</tbody></table></div>
          : <div className={s.empty}><span><CalendarClock size={24} aria-hidden="true" /></span><p>لا توجد سجلات حضور في هذا الشهر</p></div>}
      </div>}
      {tab === "requests" && <div className={s.panel} id="self-requests" role="tabpanel">
        <div className={s.panelHead}><h3>طلبات الإجازة والاستئذان</h3><div className={s.tools}>
          <AldeemReportExport disabled={!file.requests.length} build={() => ({ title: "طلباتي", fileName: `طلبات ${p?.code ?? ""}`, filters: [p ? `الموظف: ${p.name}` : null],
            columns: ["الطلب", "نوع الإجازة", { label: "من", kind: "date" }, { label: "إلى", kind: "date" }, { label: "الأيام", kind: "number", total: true }, { label: "الدقائق", kind: "number", total: true }, "الحالة", "ملاحظة الاعتماد"],
            rows: file.requests.map(row => [SELF_REQUEST_TYPES[row.type], row.leaveType ?? "", row.from, row.to, Number(row.days), Number(row.minutes), SELF_REQUEST_STATUS[row.status] ?? row.status, row.decisions.filter(item => item.note).map(item => item.note).join(" · ")]), totalLabel: "الإجمالي" })} />
          <button type="button" className={s.primary} onClick={() => { setNotice(""); setError(""); setDraft({ ...emptyRequest(file.today), leaveTypeId: file.leaveTypes[0]?.id ?? "" }); }}><CalendarPlus size={17} aria-hidden="true" />طلب جديد</button></div></div>
        {file.leaveTypes.length > 0 && <div className={s.balances} aria-label="أرصدة الإجازات">{file.leaveTypes.map(type => <span key={type.id}>{type.name}<b>{Number(type.balance?.available ?? 0).toLocaleString("ar-SA")} يوم متاح</b></span>)}</div>}
        {file.requests.length ? <div className={s.tableWrap}><table className={s.table}><thead><tr><th>الطلب</th><th>الفترة</th><th>المدة</th><th>الحالة</th><th>ملاحظة الاعتماد</th><th><span className="sr-only">إجراء</span></th></tr></thead>
          <tbody>{file.requests.map(request => <tr key={request.id}><td>{SELF_REQUEST_TYPES[request.type]}{request.leaveType ? ` · ${request.leaveType}` : ""}</td><td className={s.num}>{request.from === request.to ? day(request.from) : `${day(request.from)} إلى ${day(request.to)}`}</td>
            <td className={s.num}>{request.minutes ? `${Number(request.minutes).toLocaleString("ar-SA")} دقيقة` : `${Number(request.days).toLocaleString("ar-SA")} يوم`}</td>
            <td><span className={s.status} data-tone={tone(request.status)}>{SELF_REQUEST_STATUS[request.status] ?? request.status}</span>{request.status === "pending" && request.levels > 1 ? <small className={s.hint}> المستوى {request.level + 1} من {request.levels}</small> : null}</td>
            <td>{request.decisions.filter(decision => decision.note).map(decision => decision.note).join(" · ") || "—"}</td>
            <td>{["draft", "pending"].includes(request.status) && <button type="button" className={s.ghost} data-tone="danger" disabled={saving} onClick={() => withdraw(request)}><Undo2 size={14} aria-hidden="true" />سحب الطلب</button>}</td></tr>)}</tbody></table></div>
          : <div className={s.empty}><span><FileText size={24} aria-hidden="true" /></span><p>لم ترسل طلبات بعد واطلب إجازتك أو إذنك من زر طلب جديد</p></div>}
      </div>}
      {tab === "payslips" && <div className={s.panel} id="self-payslips" role="tabpanel">
        <div className={s.panelHead}><h3>قسائم راتبي</h3>
          <AldeemReportExport disabled={!file.payslips.length} build={() => ({ title: "قسائم راتبي", fileName: `قسائم ${p?.code ?? ""}`, filters: [p ? `الموظف: ${p.name}` : null],
            columns: ["القسيمة", { label: "من", kind: "date" }, { label: "إلى", kind: "date" }, "الحالة", { label: "الإجمالي", kind: "money", total: true }, { label: "الاستقطاعات", kind: "money", total: true }, { label: "الصافي", kind: "money", total: true }, { label: "المدفوع", kind: "money", total: true }],
            rows: file.payslips.map(row => { const view = payslipView(row); return [row.code, row.from, row.to, SELF_PAYSLIP_STATUS[row.status] ?? row.status, view.gross, view.deductions, view.net, row.paid]; }), totalLabel: "الإجمالي" })} />
        </div>
        {file.payslips.length ? <div className={s.cards}>{file.payslips.map(row => <button key={row.id} type="button" className={s.slip} onClick={() => setSlip(row)}>
          <div className={s.panelHead}><h4>{periodLabel(row.from, row.to)}</h4><span className={s.status} data-tone={tone(row.status)}>{SELF_PAYSLIP_STATUS[row.status] ?? row.status}</span></div>
          <strong>{money(row.net ?? row.amount, row.currency)}</strong><p>صافي الراتب · القسيمة {row.code}</p></button>)}</div>
          : <div className={s.empty}><span><ReceiptText size={24} aria-hidden="true" /></span><p>تظهر قسائم راتبك هنا بعد اعتماد مسير الرواتب</p></div>}
      </div>}
      {tab === "loans" && <div className={s.panel} id="self-loans" role="tabpanel">
        <div className={s.panelHead}><h3>سلفي</h3><div className={s.tools}>
          <AldeemReportExport disabled={!file.loans.length} build={() => ({ title: "سلفي", fileName: `سلف ${p?.code ?? ""}`, filters: [p ? `الموظف: ${p.name}` : null],
            columns: ["السلفة", "السبب", { label: "التاريخ", kind: "date" }, { label: "المبلغ", kind: "money", total: true }, { label: "القسط", kind: "money" }, { label: "المتبقي", kind: "money", total: true }, "الحالة"],
            rows: file.loans.map(loan => { const open = ["approved", "active", "paid", "closed"].includes(loan.status); return [loan.code, loan.decisionNote ? `${loan.note ?? ""} · السبب: ${loan.decisionNote}` : loan.note ?? "", loan.date, Number(loan.amount), loan.installment ? Number(loan.installment) : null, open ? Number(loan.remaining) : 0, SELF_LOAN_STATUS[loan.status] ?? loan.status]; }), totalLabel: "الإجمالي" })} />
          <button type="button" className={s.primary} onClick={() => { setNotice(""); setError(""); setAdvance(emptyAdvance(file.today)); }}><HandCoins size={17} aria-hidden="true" />طلب سلفة</button></div></div>
        {file.loans.length ? <div className={s.tableWrap}><table className={s.table}><thead><tr><th>السلفة</th><th>الحالة</th><th>التاريخ</th><th>المبلغ</th><th>القسط</th><th>المتبقي</th><th>القسط القادم</th><th><span className="sr-only">إجراء</span></th></tr></thead>
          <tbody>{file.loans.map(loan => { const open = ["approved", "active", "paid", "closed"].includes(loan.status); return <Fragment key={loan.id}><tr data-joined={loan.decisionNote ? "true" : undefined}><td>{loan.code}{loan.note ? <><br /><small className={s.hint}>{loan.note}</small></> : null}</td>
            {/* The status comes second so it stays in view on a phone, and a refusal reason gets its own full row under the request */}
            <td><span className={s.status} data-tone={tone(loan.status)}>{SELF_LOAN_STATUS[loan.status] ?? loan.status}</span></td><td className={s.num}>{day(loan.date)}</td><td className={s.num}>{money(loan.amount, loan.currency)}</td><td className={s.num}>{loan.installment ? money(loan.installment, loan.currency) : "—"}</td><td className={s.num}>{open ? money(loan.remaining, loan.currency) : "—"}</td><td className={s.num}>{open ? day(loan.nextDue) : "—"}</td>
            <td>{loan.self && loan.status === "draft" && <button type="button" className={s.ghost} data-tone="danger" disabled={saving} onClick={() => withdrawAdvance(loan)}><Undo2 size={14} aria-hidden="true" />سحب الطلب</button>}</td></tr>
            {loan.decisionNote ? <tr className={s.reasonRow}><td colSpan={8}><div><strong>سبب الرفض</strong>{loan.decisionNote}</div></td></tr> : null}</Fragment>; })}</tbody></table></div>
          : <div className={s.empty}><span><HandCoins size={24} aria-hidden="true" /></span><p>لا توجد سلف مسجلة باسمك واطلب سلفتك من زر طلب سلفة</p></div>}
      </div>}
      {tab === "approvals" && <div className={s.panel} id="self-approvals" role="tabpanel">
        <div className={s.panelHead}><h3>طلبات موظفيك بانتظار قرارك</h3></div>
        {file.toApprove.length ? <div className={s.tableWrap}><table className={s.table}><thead><tr><th>الموظف</th><th>الطلب</th><th>الفترة</th><th>المدة</th><th>السبب</th><th><span className="sr-only">القرار</span></th></tr></thead>
          <tbody>{file.toApprove.map(row => <tr key={row.id}><td>{row.employee}<br /><small className={s.hint}>{row.code}</small></td><td>{SELF_REQUEST_TYPES[row.type]}{row.leaveType ? ` · ${row.leaveType}` : ""}{row.levels > 1 ? <><br /><small className={s.hint}>المستوى {row.level + 1} من {row.levels}</small></> : null}</td>
            <td className={s.num}>{row.from === row.to ? day(row.from) : `${day(row.from)} إلى ${day(row.to)}`}</td><td className={s.num}>{row.minutes ? `${Number(row.minutes).toLocaleString("ar-SA")} دقيقة` : `${Number(row.days).toLocaleString("ar-SA")} يوم`}</td><td>{row.note || "—"}</td>
            <td><div className={s.tools}><button type="button" className={s.ghost} disabled={saving} onClick={() => setDecision({ row, kind: "approve", note: "" })}><Check size={14} aria-hidden="true" />اعتماد</button><button type="button" className={s.ghost} data-tone="danger" disabled={saving} onClick={() => setDecision({ row, kind: "reject", note: "" })}><X size={14} aria-hidden="true" />رفض</button></div></td></tr>)}</tbody></table></div>
          : <div className={s.empty}><span><ClipboardCheck size={24} aria-hidden="true" /></span><p>لا توجد طلبات بانتظار قرارك</p></div>}
      </div>}
    </>}
    <AldeemDialog open={!!draft} onClose={() => setDraft(null)} title="طلب إجازة أو استئذان" subtitle="يصل الطلب إلى معتمدك حسب قواعد الحضور" icon={<CalendarPlus size={20} />}
      footer={<><button type="button" className={s.primary} disabled={saving} onClick={submit}>{saving ? "جار الإرسال" : "إرسال الطلب"}</button><button type="button" className={s.ghost} onClick={() => setDraft(null)}>إلغاء</button></>}>
      {draft && file && <div className={s.form}>
        <label className={s.field}>نوع الطلب<select value={draft.type} onChange={event => setDraft({ ...draft, type: event.target.value as AldeemSelfRequest["type"] })}>{Object.entries(SELF_REQUEST_TYPES).map(([id, title]) => <option key={id} value={id}>{title}</option>)}</select></label>
        {(draft.type === "leave" || draft.type === "half_leave") ? <label className={s.field}>نوع الإجازة<select value={draft.leaveTypeId} onChange={event => setDraft({ ...draft, leaveTypeId: event.target.value })}>{file.leaveTypes.length ? file.leaveTypes.map(type => <option key={type.id} value={type.id}>{type.name}</option>) : <option value="">لا توجد أنواع إجازات معرفة</option>}</select></label>
          : <label className={s.field}>المدة بالدقائق<input type="number" min={1} max={720} value={draft.minutes} onChange={event => setDraft({ ...draft, minutes: Number(event.target.value) })} /></label>}
        <label className={s.field}>{draft.type === "delay" || draft.type === "early" ? "اليوم" : "من تاريخ"}<input type="date" value={draft.from} onChange={event => setDraft({ ...draft, from: event.target.value, to: draft.to < event.target.value ? event.target.value : draft.to })} /></label>
        {(draft.type === "leave" || draft.type === "half_leave") && <label className={s.field}>إلى تاريخ<input type="date" min={draft.from} value={draft.to} onChange={event => setDraft({ ...draft, to: event.target.value })} /></label>}
        <label className={`${s.field} ${s.wide}`}>السبب<textarea maxLength={2000} value={draft.description} onChange={event => setDraft({ ...draft, description: event.target.value })} /></label>
        {error && <p className={`${s.error} ${s.wide}`} role="alert">{error}</p>}
      </div>}
    </AldeemDialog>
    <AldeemDialog open={!!advance} onClose={() => setAdvance(null)} title="طلب سلفة" subtitle="يصل الطلب إلى الموارد البشرية ويُخصم قسطه من راتبك بعد اعتماده" icon={<HandCoins size={20} />}
      footer={<><button type="button" className={s.primary} disabled={saving || !advance?.amount || !advance?.installmentAmount || !advance?.note.trim()} onClick={sendAdvance}>{saving ? "جار الإرسال" : "إرسال الطلب"}</button><button type="button" className={s.ghost} onClick={() => setAdvance(null)}>إلغاء</button></>}>
      {advance && file && <div className={s.form}>
        <label className={s.field}>مبلغ السلفة بالريال<input type="number" inputMode="decimal" min={1} max={50000} step="0.01" value={advance.amount} onChange={event => setAdvance({ ...advance, amount: event.target.value })} /></label>
        <label className={s.field}>القسط الشهري بالريال<input type="number" inputMode="decimal" min={1} step="0.01" value={advance.installmentAmount} onChange={event => setAdvance({ ...advance, installmentAmount: event.target.value })} /></label>
        <label className={s.field}>شهر أول قسط<input type="month" min={file.today.slice(0, 7)} value={advance.month} onChange={event => setAdvance({ ...advance, month: event.target.value })} /></label>
        {Number(advance.amount) > 0 && Number(advance.installmentAmount) > 0 && <p className={s.hint}>تُسدد خلال {installmentsLabel(Math.ceil(Number(advance.amount) / Number(advance.installmentAmount)))} والحد الأعلى ٢٤ قسطًا</p>}
        <label className={`${s.field} ${s.wide}`}>سبب الطلب<textarea maxLength={1000} value={advance.note} onChange={event => setAdvance({ ...advance, note: event.target.value })} /></label>
        {error && <p className={`${s.error} ${s.wide}`} role="alert">{error}</p>}
      </div>}
    </AldeemDialog>
    <AldeemDialog open={!!slip} onClose={() => setSlip(null)} title={slip ? `قسيمة راتب ${periodLabel(slip.from, slip.to)}` : ""} subtitle={slip ? `القسيمة ${slip.code}` : undefined} icon={<ReceiptText size={20} />}
      footer={slip ? <AldeemReportExport build={() => ({ title: `قسيمة راتب ${p?.name ?? ""}`, fileName: `قسيمة ${slip.code}`, period: periodLabel(slip.from, slip.to), filters: [p ? `الموظف: ${p.name} (${p.code})` : null, p?.designation ? `المسمى: ${p.designation}` : null],
        columns: ["البند", "النوع", { label: "المبلغ", kind: "money" }],
        rows: [["الراتب الأساسي", "استحقاق", slip.basic ?? 0], ...payslipView(slip).lines.map(line => [line.name, line.kind === "deduction" ? "استقطاع" : "استحقاق", line.kind === "deduction" ? -Number(line.amount) : Number(line.amount)])],
        notes: [`إجمالي المستحقات: ${money(payslipView(slip).gross, slip.currency)}`, `الاستقطاعات: ${money(payslipView(slip).deductions, slip.currency)}`, `صافي الراتب: ${money(slip.net ?? slip.amount, slip.currency)}`, `المدفوع: ${money(slip.paid, slip.currency)}`] })} /> : undefined}>
      {slip && <ul className={s.lines}>
        <li><span>الراتب الأساسي</span><span>{money(slip.basic, slip.currency)}</span></li>
        {payslipView(slip).lines.map(line => <li key={line.name + line.kind} data-kind={line.kind}><span>{line.name}</span><span>{line.kind === "deduction" ? "−" : ""}{money(line.amount, slip.currency)}</span></li>)}
        <li><span>إجمالي المستحقات</span><span>{money(payslipView(slip).gross, slip.currency)}</span></li>
        <li data-kind="deduction"><span>الاستقطاعات</span><span>{money(payslipView(slip).deductions, slip.currency)}</span></li>
        <li className={s.total}><span>صافي الراتب</span><span>{money(slip.net ?? slip.amount, slip.currency)}</span></li>
        <li><span>المدفوع</span><span>{money(slip.paid, slip.currency)}</span></li>
      </ul>}
    </AldeemDialog>
    <AldeemDialog open={!!decision} onClose={() => setDecision(null)} title={decision?.kind === "approve" ? "اعتماد الطلب" : "رفض الطلب"} subtitle={decision ? `${decision.row.employee} · ${SELF_REQUEST_TYPES[decision.row.type]}` : undefined} icon={<ClipboardCheck size={20} />}
      footer={<><button type="button" className={s.primary} disabled={saving || (decision?.kind === "reject" && !decision.note.trim())} onClick={decide}>{saving ? "جار الحفظ" : decision?.kind === "approve" ? "اعتماد" : "رفض الطلب"}</button><button type="button" className={s.ghost} onClick={() => setDecision(null)}>إلغاء</button></>}>
      {decision && <div className={s.form}>
        <label className={`${s.field} ${s.wide}`}>{decision.kind === "reject" ? "سبب الرفض" : "ملاحظة للموظف"}<textarea maxLength={2000} value={decision.note} onChange={event => setDecision({ ...decision, note: event.target.value })} /></label>
        {error && <p className={`${s.error} ${s.wide}`} role="alert">{error}</p>}
      </div>}
    </AldeemDialog>
  </section>;
}
