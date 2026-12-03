"use client";

import { useEffect, useState } from "react";
import { ArrowRight, BookOpenCheck, Download, FileStack, History, ListTree, PackageSearch, Printer, Route, ScrollText } from "lucide-react";
import { AldeemDialog } from "@/components/aldeem/people/dialog";
import { readRecordTrailAction } from "@/app/actions/aldeem-trail";
import type { RecordTrail, TrailKind } from "@/lib/aldeem/trail";
import { downloadAldeemSheet } from "@/lib/export/aldeem-sheet";
import s from "./record-trail.module.css";

type Target = { kind: TrailKind; id: string };
type Tab = "journal" | "movements" | "lines" | "related" | "events" | "timeline";

const money = (value: number | null | undefined) => (value ?? 0).toLocaleString("ar-SA", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const qty = (value: number | null | undefined) => value === null || value === undefined ? "—" : value.toLocaleString("ar-SA", { maximumFractionDigits: 3 });
const when = (value: string | null | undefined) => value ? new Intl.DateTimeFormat("ar-SA-u-ca-gregory", { timeZone: "Asia/Riyadh", year: "numeric", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(value)) : "—";
const day = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Riyadh" }).format(new Date());
const escapeHtml = (value: string) => value.replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" }[char] ?? char));
const TAB_LABEL: Record<Tab, string> = { journal: "القيود", movements: "الحركات المخزنية", lines: "البنود", related: "المستندات المرتبطة", events: "سجل الإجراءات", timeline: "مسار الصنف" };

/** A small button that opens a record's full trail: entries, stock movements, related documents and events */
export function TrailButton({ kind, id, label = "الحركات والقيود", className }: { kind: TrailKind; id: string; label?: string; className?: string }) {
  const [open, setOpen] = useState(false);
  return <>
    <button type="button" className={className ?? s.trigger} onClick={event => { event.stopPropagation(); setOpen(true); }}><ListTree size={15} aria-hidden="true" />{label}</button>
    {open && <RecordTrailDialog kind={kind} id={id} onClose={() => setOpen(false)} />}
  </>;
}

/** The trail itself. Related documents open inside the same window with a way back, so the story can be followed end to end */
export function RecordTrailDialog({ kind, id, onClose }: { kind: TrailKind; id: string; onClose: () => void }) {
  const [stack, setStack] = useState<Target[]>([{ kind, id }]);
  const [offset, setOffset] = useState(0);
  const [data, setData] = useState<RecordTrail | null>(null);
  const [error, setError] = useState("");
  const [tab, setTab] = useState<Tab>(kind === "item" ? "timeline" : "journal");
  const [exporting, setExporting] = useState(false);
  const current = stack[stack.length - 1];

  useEffect(() => {
    let live = true;
    readRecordTrailAction(current.kind, current.id, offset).then(result => {
      if (!live) return;
      if (result.ok) { setData(result.data); setError(""); } else setError(result.message);
    }, () => { if (live) setError("تعذر الاتصال حاول مجددًا"); });
    return () => { live = false; };
  }, [current.kind, current.id, offset]);

  const open = (target: Target) => { setData(null); setError(""); setOffset(0); setTab(target.kind === "item" ? "timeline" : "journal"); setStack(value => [...value, target]); };
  const back = () => {
    const next = stack.slice(0, -1), last = next[next.length - 1];
    setData(null); setError(""); setOffset(0); setStack(next); setTab(last.kind === "item" ? "timeline" : "journal");
  };

  const header = data?.header;
  const journal = data?.journal ?? [], movements = data?.movements ?? [], lines = data?.lines ?? [], related = data?.related ?? [], events = data?.events ?? [], timeline = data?.timeline ?? [];
  const debit = journal.reduce((sum, row) => sum + Number(row.debit || 0), 0), credit = journal.reduce((sum, row) => sum + Number(row.credit || 0), 0);
  const balanced = Math.abs(debit - credit) < 0.005;
  const tabs: Tab[] = current.kind === "item" ? ["timeline"] : (["journal", "movements", "lines", "related", "events"] as Tab[]).filter(name => name === "journal" || name === "movements" || (name === "lines" ? lines.length : name === "related" ? related.length : events.length) > 0);
  const counts: Record<Tab, number> = { journal: journal.length, movements: movements.length, lines: lines.length, related: related.length, events: events.length, timeline: timeline.length };
  const title = header ? `${header.label}${header.number ? ` #${header.number}` : header.code ? ` · ${header.code}` : ""}${header.name ? ` · ${header.name}` : ""}` : "سجل الحركات";

  function sheet(): { columns: string[]; rows: (string | number | null)[][] } {
    if (tab === "journal") return { columns: ["رقم المستند", "الحساب", "اسم الحساب", "مدين", "دائن", "الطرف", "مركز التكلفة", "البيان", "التاريخ"],
      rows: journal.map(row => [row.number, row.account, row.accountName, Number(row.debit), Number(row.credit), row.party, row.centerName ? `${row.center} · ${row.centerName}` : null, row.memo, when(row.at)]) };
    if (tab === "movements") return { columns: ["المستودع", "الصنف", "الكمية", "تكلفة الوحدة", "القيمة", "الرصيد بعد الحركة", "التاريخ"],
      rows: movements.map(row => [row.warehouse, row.item, Number(row.quantity), row.unitCost === null ? null : Number(row.unitCost), Number(row.value), Number(row.running), when(row.at)]) };
    if (tab === "lines") return { columns: ["البند", "الكمية", "الوحدة", "السعر", "الصافي", "الضريبة"], rows: lines.map(row => [row.name, Number(row.quantity), row.unit ?? null, row.unitPrice ?? null, row.net ?? null, row.tax ?? null]) };
    if (tab === "related") return { columns: ["المستند", "العلاقة", "الرقم", "التاريخ"], rows: related.map(row => [row.label, row.relation, row.number ?? row.code ?? null, when(row.date)]) };
    if (tab === "events") return { columns: ["الإجراء", "بواسطة", "ملاحظة", "التاريخ"], rows: events.map(row => [row.action, row.by, row.note ?? null, when(row.at)]) };
    return { columns: ["التاريخ", "الحركة", "المستودع", "من", "إلى", "الكمية", "تكلفة الوحدة", "القيمة", "الرصيد بعد الحركة", "رقم المستند"],
      rows: timeline.map(row => [when(row.at), row.direction, row.warehouse, row.source, row.destination, Number(row.quantity), row.unitCost === null ? null : Number(row.unitCost), Number(row.value), Number(row.running), row.number]) };
  }
  async function exportSheet() {
    setExporting(true);
    try { const { columns, rows } = sheet(); await downloadAldeemSheet(`${title}-${TAB_LABEL[tab]}-${day()}`.replace(/[\\/:*?"<>|#]/g, "-"), TAB_LABEL[tab], columns, rows); }
    catch { setError("تعذر تجهيز ملف Excel"); }
    finally { setExporting(false); }
  }
  function print() {
    const { columns, rows } = sheet();
    const html = `<!doctype html><html dir="rtl" lang="ar"><head><meta charset="utf-8"><title>${escapeHtml(title)}</title><style>body{font-family:system-ui,sans-serif;padding:26px;color:#2f2232}h1{font-size:19px;margin:0 0 4px}p{margin:2px 0 14px;color:#666}table{width:100%;border-collapse:collapse;font-size:12.5px}th,td{border:1px solid #ddd;padding:7px 9px;text-align:right}th{background:#f6eef6}</style></head><body>
      <h1>${escapeHtml(title)}</h1><p>${escapeHtml(TAB_LABEL[tab])} · طُبع ${escapeHtml(when(new Date().toISOString()))}</p>
      <table><thead><tr>${columns.map(name => `<th>${escapeHtml(name)}</th>`).join("")}</tr></thead><tbody>${rows.map(row => `<tr>${row.map(cell => `<td>${escapeHtml(cell === null || cell === undefined ? "—" : typeof cell === "number" ? cell.toLocaleString("ar-SA", { maximumFractionDigits: 3 }) : String(cell))}</td>`).join("")}</tr>`).join("")}</tbody></table>
      <script>window.onload=()=>{window.print()}</script></body></html>`;
    const view = window.open("", "_blank", "width=1000,height=720");
    if (!view) return;
    view.document.write(html);
    view.document.close();
  }

  return <AldeemDialog open title={title} subtitle={header?.date ? when(header.date) : undefined} icon={current.kind === "item" ? <PackageSearch size={20} /> : <ScrollText size={20} />} size="xl" onClose={onClose}
    footer={<div className={s.footer}>
      {stack.length > 1 && <button type="button" onClick={back}><ArrowRight size={16} aria-hidden="true" />رجوع للسجل السابق</button>}
      <button type="button" disabled={!data} onClick={print}><Printer size={16} aria-hidden="true" />طباعة</button>
      <button type="button" disabled={!data || exporting} onClick={() => void exportSheet()}><Download size={16} aria-hidden="true" />{exporting ? "جار التجهيز" : "تصدير Excel"}</button>
    </div>}>
    {error ? <p className={s.error} role="alert">{error}</p> : !data || !header ? <div className={s.skeleton} role="status" aria-label="جار فتح السجل" aria-busy="true" /> : <div className={s.sheet}>
      <dl className={s.facts}>
        {header.warehouse && <div><dt>{header.target ? "من مستودع" : "المستودع"}</dt><dd>{header.warehouse}</dd></div>}
        {header.target && <div><dt>إلى مستودع</dt><dd>{header.target}</dd></div>}
        {header.branch && <div><dt>الفرع</dt><dd>{header.branch}</dd></div>}
        {header.party && <div><dt>الطرف</dt><dd>{header.party}</dd></div>}
        {header.center && <div><dt>مركز التكلفة</dt><dd>{header.center}</dd></div>}
        {header.actor && <div><dt>بواسطة</dt><dd>{header.actor}</dd></div>}
        {header.total !== undefined && header.total !== null && <div><dt>الإجمالي</dt><dd className={s.num}>{money(header.total)} ر.س</dd></div>}
        {header.tax !== undefined && header.tax !== null && <div><dt>الضريبة{header.vatRate ? ` ${header.vatRate}٪` : ""}</dt><dd className={s.num}>{money(header.tax)} ر.س</dd></div>}
        {header.sku && <div><dt>الكود</dt><dd dir="ltr">{header.sku}</dd></div>}
        {header.barcode && <div><dt>الباركود</dt><dd dir="ltr">{header.barcode}</dd></div>}
        {header.stock?.map(row => <div key={row.warehouse}><dt>رصيد {row.warehouse}</dt><dd className={s.num}>{qty(row.quantity)} {header.unit} · {money(row.value)} ر.س</dd></div>)}
        {(header.note || header.reason) && <div style={{ gridColumn: "1 / -1" }}><dt>ملاحظة</dt><dd>{[header.note, header.reason].filter(Boolean).join(" · ")}</dd></div>}
      </dl>

      <div className={s.tabs} role="tablist" aria-label="أقسام السجل">{tabs.map(name => <button key={name} type="button" role="tab" aria-selected={tab === name} onClick={() => setTab(name)}>
        {name === "journal" ? <BookOpenCheck size={15} aria-hidden="true" /> : name === "related" ? <FileStack size={15} aria-hidden="true" /> : name === "events" ? <History size={15} aria-hidden="true" /> : name === "timeline" ? <Route size={15} aria-hidden="true" /> : <ListTree size={15} aria-hidden="true" />}
        {TAB_LABEL[name]}<span className={s.count}>{counts[name].toLocaleString("ar-SA")}</span></button>)}</div>

      {tab === "journal" && (journal.length ? <div className={s.wrap}><table className={s.table}>
        <thead><tr><th>الحساب</th><th>مدين</th><th>دائن</th><th>الطرف</th><th>مركز التكلفة</th><th>المستند</th></tr></thead>
        <tbody>{journal.map((row, index) => <tr key={index}>
          <td><strong>{row.accountName ?? "—"}</strong><span className={s.sub} dir="ltr">{row.account}</span>{row.memo && <span className={s.sub}>{row.memo}</span>}</td>
          <td className={s.num}>{Number(row.debit) ? money(row.debit) : "—"}</td><td className={s.num}>{Number(row.credit) ? money(row.credit) : "—"}</td>
          <td>{row.party ?? "—"}</td><td>{row.centerName ? `${row.center} · ${row.centerName}` : "—"}</td>
          <td><span className={s.num}>#{row.number}</span><span className={s.sub}>{when(row.at)}</span></td></tr>)}</tbody>
        <tfoot><tr><td>الإجمالي <span className={balanced ? s.balanced : s.unbalanced}>{balanced ? "القيد متوازن" : "القيد غير متوازن"}</span></td><td className={s.num}>{money(debit)}</td><td className={s.num}>{money(credit)}</td><td colSpan={3} /></tr></tfoot>
      </table></div> : <p className={s.empty}>لا توجد قيود محاسبية لهذا السجل</p>)}

      {tab === "movements" && (movements.length ? <div className={s.wrap}><table className={s.table}>
        <thead><tr><th>الصنف</th><th>المستودع</th><th>الكمية</th><th>تكلفة الوحدة</th><th>القيمة</th><th>الرصيد بعد الحركة</th><th>التاريخ</th></tr></thead>
        <tbody>{movements.map((row, index) => <tr key={index}>
          <td><strong>{row.item ?? "—"}</strong>{row.sku && <span className={s.sub} dir="ltr">{row.sku}</span>}</td><td>{row.warehouse ?? "—"}</td>
          <td className={`${s.num} ${Number(row.quantity) >= 0 ? s.in : s.out}`}>{Number(row.quantity) >= 0 ? "+" : ""}{qty(row.quantity)} {row.unit}</td>
          <td className={s.num}>{row.unitCost === null ? "—" : money(row.unitCost)}</td><td className={s.num}>{money(row.value)}</td><td className={s.num}>{qty(row.running)}</td><td>{when(row.at)}</td></tr>)}</tbody>
      </table></div> : <p className={s.empty}>لا توجد حركات مخزنية لهذا السجل</p>)}

      {tab === "lines" && <div className={s.wrap}><table className={s.table}>
        <thead><tr><th>البند</th><th>الكمية</th><th>السعر أو التكلفة</th><th>الصافي</th><th>الضريبة أو الفرق</th></tr></thead>
        <tbody>{lines.map((row, index) => <tr key={index}>
          <td><strong>{row.name}</strong>{row.counted !== undefined && row.counted !== null && <span className={s.sub}>المتوقع {qty(row.expected)} · المعدود {qty(row.counted)}</span>}
            {row.sent !== undefined && <span className={s.sub}>المرسل {qty(row.sent)} · المستلم {qty(row.received)}</span>}</td>
          <td className={s.num}>{qty(row.quantity)} {row.unit}</td><td className={s.num}>{row.unitPrice === undefined || row.unitPrice === null ? "—" : money(row.unitPrice)}</td>
          <td className={s.num}>{row.net === undefined || row.net === null ? "—" : money(row.net)}</td>
          <td className={s.num}>{row.difference ? money(row.difference) : row.tax === undefined || row.tax === null ? "—" : money(row.tax)}</td></tr>)}</tbody>
      </table></div>}

      {tab === "related" && <div className={s.wrap}><table className={s.table}>
        <thead><tr><th>المستند</th><th>العلاقة</th><th>الإجمالي</th><th>التاريخ</th></tr></thead>
        <tbody>{related.map(row => <tr key={row.kind + row.id}>
          <td><button type="button" className={s.link} onClick={() => open({ kind: row.kind, id: row.id })}>{row.label}{row.number ? ` #${row.number}` : row.code ? ` · ${row.code}` : ""}</button></td>
          <td>{row.relation}</td><td className={s.num}>{row.total === undefined || row.total === null ? "—" : money(row.total)}</td><td>{when(row.date)}</td></tr>)}</tbody>
      </table></div>}

      {tab === "events" && <div className={s.wrap}><table className={s.table}>
        <thead><tr><th>الإجراء</th><th>بواسطة</th><th>ملاحظة</th><th>التاريخ</th></tr></thead>
        <tbody>{events.map((row, index) => <tr key={index}><td><strong>{row.action}</strong></td><td>{row.by ?? "—"}</td><td>{row.note ?? "—"}</td><td>{when(row.at)}</td></tr>)}</tbody>
      </table></div>}

      {tab === "timeline" && <>{timeline.length ? <div className={s.wrap}><table className={s.table}>
        <thead><tr><th>التاريخ</th><th>الحركة</th><th>المستودع</th><th>من</th><th>إلى</th><th>الكمية</th><th>القيمة</th><th>الرصيد بعد الحركة</th><th>المستند</th></tr></thead>
        <tbody>{timeline.map((row, index) => <tr key={index}>
          <td>{when(row.at)}</td><td><span className={s.direction}>{row.direction}</span></td><td>{row.warehouse ?? "—"}</td><td>{row.source ?? "—"}</td><td>{row.destination ?? "—"}</td>
          <td className={`${s.num} ${Number(row.quantity) >= 0 ? s.in : s.out}`}>{Number(row.quantity) >= 0 ? "+" : ""}{qty(row.quantity)}</td><td className={s.num}>{money(row.value)}</td><td className={s.num}>{qty(row.running)}</td>
          <td>{row.transfer ? <button type="button" className={s.link} onClick={() => open({ kind: "transfer", id: row.transfer!.id })}>أمر #{row.transfer.number}</button>
            : <button type="button" className={s.link} onClick={() => open({ kind: "finance_document", id: row.document })}>#{row.number}</button>}</td></tr>)}</tbody>
      </table></div> : <p className={s.empty}>لا توجد حركات على هذا الصنف بعد</p>}
        {(header.offset !== undefined) && <div className={s.pager}>
          <button type="button" disabled={offset === 0} onClick={() => { setData(null); setOffset(value => Math.max(0, value - 50)); }}>الأحدث</button>
          <span>{(offset + 1).toLocaleString("ar-SA")} إلى {(offset + timeline.length).toLocaleString("ar-SA")}</span>
          <button type="button" disabled={timeline.length < 50} onClick={() => { setData(null); setOffset(value => value + 50); }}>الأقدم</button>
        </div>}</>}
    </div>}
  </AldeemDialog>;
}
