"use client";

import { useEffect, useRef, useState } from "react";
import { CheckCircle2, ClipboardList, PackagePlus, ScanBarcode, Trash2, XCircle } from "lucide-react";
import { AldeemDialog } from "@/components/aldeem/people/dialog";
import { usePageCan } from "@/components/aldeem/people/page-capability";
import {
  decideAldeemCounterReceiptAction, readAldeemCounterOptionsAction, readAldeemCounterReceiptsAction, recordAldeemCounterReceiptAction,
} from "@/app/actions/aldeem-families";
import { familyDate, familyQty, type CounterOptions, type CounterReceipt, type FamilyOptions } from "@/lib/aldeem/families";
import { ReceiveDialog } from "./family-dialogs";
import t from "@/components/erp/hr/employee-register.module.css";
import s from "./families.module.css";

// User's word of 2026-12-05 («نفذ مع استلام»): the cashier records a productive family's goods with quantities only.
// Nothing enters the warehouse and nothing is owed until whoever holds «استلام منتجات الأسر» approves it with the costs

const parseQty = (value: string) => { const n = Number(value.replace(/[٠-٩]/g, d => String("٠١٢٣٤٥٦٧٨٩".indexOf(d))).replace(",", ".")); return Number.isFinite(n) ? Math.round(n * 1000) / 1000 : NaN; };

/** «استلام من أسرة منتجة» at the counter: family, products and quantities, without prices */
export function CounterReceiptButton({ warehouseId, className }: { warehouseId: string; className?: string }) {
  const [options, setOptions] = useState<CounterOptions | null>(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  async function start() {
    setBusy(true); setMessage("");
    try {
      const result = await readAldeemCounterOptionsAction();
      if (!result.ok) { setMessage(result.message); return; }
      if (!result.data.families.length) { setMessage("لا توجد أسرة منتجة فعالة"); return; }
      setOptions(result.data);
    } catch { setMessage("تعذر الاتصال"); }
    finally { setBusy(false); }
  }
  return <>
    <button type="button" className={className ?? s.ghost} disabled={busy} onClick={() => void start()}><PackagePlus size={16} aria-hidden="true" />{busy ? "جار الفتح" : "استلام من أسرة منتجة"}</button>
    {message && <span role="status" className={s.muted}>{message}</span>}
    {options && <CounterDialog options={options} warehouseId={warehouseId} onClose={() => setOptions(null)} onDone={() => { setOptions(null); setMessage("سُجل الاستلام وينتظر اعتماد المسؤول"); }} />}
  </>;
}

function CounterDialog({ options, warehouseId, onClose, onDone }: { options: CounterOptions; warehouseId: string; onClose: () => void; onDone: () => void }) {
  const [family, setFamily] = useState(options.families.length === 1 ? options.families[0].id : "");
  const [lines, setLines] = useState<{ item: string; quantity: string }[]>([]);
  const [scan, setScan] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const request = useRef<{ key: string; id: string } | null>(null);
  const items = options.families.find(f => f.id === family)?.items ?? [];
  const add = (id: string) => { if (!items.some(i => i.id === id) || lines.some(l => l.item === id)) return; setLines(current => [...current, { item: id, quantity: "1" }]); };
  const badLine = lines.find(line => !(parseQty(line.quantity) > 0));
  const ready = family && lines.length > 0 && !badLine;
  const issue = !family ? "" : !lines.length ? "أضف منتجًا واحدًا على الأقل من القائمة أو بمسح الباركود" : badLine ? `أدخل كمية أكبر من صفر لـ${items.find(i => i.id === badLine.item)?.name ?? "المنتج"}` : "";
  async function save() {
    const payload = { family, warehouse: warehouseId, note: note.trim() || undefined, lines: lines.map(line => ({ item: line.item, quantity: parseQty(line.quantity) })) };
    const key = JSON.stringify(payload);
    if (request.current?.key !== key) request.current = { key, id: crypto.randomUUID() };
    setBusy(true); setError("");
    try {
      const result = await recordAldeemCounterReceiptAction(request.current.id, payload);
      if (!result.ok) { setError(result.message); return; }
      request.current = null; onDone();
    } catch { setError("تعذر الاتصال حاول مجددًا"); }
    finally { setBusy(false); }
  }
  return <AldeemDialog open title="استلام من أسرة منتجة" subtitle="سجّل المنتجات والكميات فقط والمسؤول يعتمدها بالتكلفة من لوحة التحكم" icon={<PackagePlus size={20} />} size="lg"
    onClose={() => { if (!busy) onClose(); }}
    footer={<div className={s.footer}><button type="button" disabled={busy} onClick={onClose}>إلغاء</button>
      <button type="button" data-tone="primary" disabled={!ready || busy} onClick={() => void save()}>{busy ? "جار الحفظ" : "تسجيل الاستلام"}</button></div>}>
    <div className={s.sheet}>
      <div className={s.grid2}>
        <label className={s.field}>الأسرة المنتجة<select value={family} onChange={event => { setFamily(event.target.value); setLines([]); }}>
          <option value="">اختر الأسرة</option>{options.families.map(f => <option key={f.id} value={f.id}>{f.name}</option>)}</select></label>
        <label className={s.field}>إضافة منتج<select value="" disabled={!family} onChange={event => add(event.target.value)}>
          <option value="">{family ? "اختر منتجًا من منتجات الأسرة" : "اختر الأسرة أولًا"}</option>
          {items.filter(i => !lines.some(l => l.item === i.id)).map(i => <option key={i.id} value={i.id}>{i.name}</option>)}</select></label>
        <label className={`${s.field} ${s.wide}`}><span><ScanBarcode size={15} aria-hidden="true" /> أو امسح باركود المنتج</span>
          <input value={scan} disabled={!family} dir="ltr" onChange={event => setScan(event.target.value)} onKeyDown={event => {
            if (event.key !== "Enter") return; event.preventDefault();
            const code = scan.trim(); if (!code) return; const hit = items.find(i => i.barcode === code || i.sku === code); if (hit) { add(hit.id); setError(""); } else setError("لا يوجد منتج بهذا الباركود ضمن منتجات الأسرة المختارة"); setScan("");
          }} /></label>
      </div>
      {lines.length > 0 && <div className={s.linesWrap}><table className={s.lines}>
        <thead><tr><th>المنتج</th><th>الكمية</th><th><span className="sr-only">حذف</span></th></tr></thead>
        <tbody>{lines.map((line, index) => {
          const item = items.find(i => i.id === line.item);
          return <tr key={line.item}>
            <td><strong>{item?.name}</strong><div className={s.muted}>{item?.unit}</div></td>
            <td><input inputMode="decimal" value={line.quantity} aria-label={`كمية ${item?.name ?? ""}`} onChange={event => setLines(current => current.map((row, at) => at === index ? { ...row, quantity: event.target.value } : row))} /></td>
            <td><button type="button" className={s.remove} style={{ width: 44, height: 44 }} aria-label={`حذف ${item?.name ?? ""}`} onClick={() => setLines(current => current.filter((_, at) => at !== index))}><Trash2 size={15} aria-hidden="true" /></button></td>
          </tr>;
        })}</tbody>
      </table></div>}
      <label className={s.field}>ملاحظة<small>اختياري</small><textarea value={note} maxLength={1000} onChange={event => setNote(event.target.value)} /></label>
      {!error && issue && lines.length > 0 && <p className={s.muted} role="status">{issue}</p>}
      {error && <p className={s.error} role="alert">{error}</p>}
    </div>
  </AldeemDialog>;
}

/** «استلامات الكاشير بانتظار الاعتماد» on the family receiving page: approve with costs, or reject with a reason */
export function CounterReceiptsPanel({ options, onApproved }: { options: FamilyOptions | null; onApproved: () => void }) {
  const receiving = usePageCan("producer-receiving");
  const [rows, setRows] = useState<CounterReceipt[] | null>(null);
  const [error, setError] = useState("");
  const [approving, setApproving] = useState<CounterReceipt | null>(null);
  const [rejecting, setRejecting] = useState<CounterReceipt | null>(null);
  const [reason, setReason] = useState("");
  const [rejectError, setRejectError] = useState("");
  const [busy, setBusy] = useState(false);
  const [version, setVersion] = useState(0);
  const request = useRef<{ key: string; id: string } | null>(null);
  useEffect(() => {
    let live = true;
    readAldeemCounterReceiptsAction("pending").then(result => { if (!live) return; if (result.ok) setRows(result.data); else setError(result.message); }, () => { if (live) setError("تعذر الاتصال"); });
    return () => { live = false; };
  }, [version]);
  // «اعتماد» on the receiving page decides a cashier's receipt; the employee who recorded it never decides it
  const canDecide = receiving.owner || (receiving.can("approve") && !!options?.can.approveCounter);
  async function decide(receipt: CounterReceipt, decision: "approve" | "reject", payload: unknown): Promise<{ ok: true } | { ok: false; message: string }> {
    const key = receipt.id + decision + JSON.stringify(payload);
    if (request.current?.key !== key) request.current = { key, id: crypto.randomUUID() };
    const result = await decideAldeemCounterReceiptAction(request.current.id, receipt.id, decision, payload);
    if (!result.ok) return { ok: false, message: result.message };
    request.current = null; setVersion(value => value + 1);
    return { ok: true };
  }
  if (!rows?.length && !error) return null;
  return <section className={t.records} aria-label="استلامات الكاشير بانتظار الاعتماد">
    <header className={t.caption}><h2><ClipboardList size={17} aria-hidden="true" /> استلامات الكاشير بانتظار الاعتماد</h2><span>{(rows?.length ?? 0).toLocaleString("ar-SA")}</span></header>
    {error && <p className={s.error} role="alert">{error}</p>}
    {rows && rows.length > 0 && <div className={t.tableWrap}><table className={t.registerTable}>
      <thead><tr><th>الرقم</th><th>التاريخ</th><th>الأسرة</th><th>المستودع</th><th>المنتجات</th><th>سجّله</th><th><span className="sr-only">إجراءات</span></th></tr></thead>
      <tbody>{rows.map(row => <tr key={row.id}>
        <td>#{row.number}</td><td className={s.muted}>{familyDate(row.at)}</td><td><strong>{row.family}</strong></td><td>{row.warehouse}</td>
        <td>{row.lines.map(line => `${line.name} × ${familyQty(line.quantity)}`).join("، ")}{row.note ? <div className={s.muted}>{row.note}</div> : null}</td>
        <td className={s.muted}>{row.by}</td>
        <td>{canDecide && <div className={s.toolbar}>
          <button type="button" className={s.ghost} disabled={!options || (row.mine && !options.can.owner)} title={row.mine && !options?.can.owner ? "يعتمد الاستلام موظف غير الذي سجله" : undefined} onClick={() => setApproving(row)}><CheckCircle2 size={15} aria-hidden="true" />اعتماد</button>
          <button type="button" className={s.ghost} disabled={row.mine && !options?.can.owner} title={row.mine && !options?.can.owner ? "يرفض الاستلام موظف غير الذي سجله" : undefined} onClick={() => { setReason(""); setRejectError(""); setRejecting(row); }}><XCircle size={15} aria-hidden="true" />رفض</button>
        </div>}</td>
      </tr>)}</tbody>
    </table></div>}
    {approving && options && <ReceiveDialog options={options}
      preset={{ family: approving.familyId, warehouse: approving.warehouseId, mode: approving.mode, note: approving.note, number: approving.number,
        lines: approving.lines.map(line => ({ item: line.item, quantity: String(line.quantity), cost: line.cost === null ? "" : String(line.cost) })) }}
      submit={payload => decide(approving, "approve", { mode: payload.mode, note: payload.note, lines: payload.lines })}
      onClose={() => setApproving(null)} onDone={() => { setApproving(null); onApproved(); }} />}
    {rejecting && <AldeemDialog open title={`رفض استلام الكاشير رقم ${rejecting.number}`} subtitle="يبقى السجل محفوظًا مع سبب الرفض ولا تدخل الكميات المستودع" icon={<XCircle size={20} />} size="md"
      onClose={() => { if (!busy) setRejecting(null); }}
      footer={<div className={s.footer}><button type="button" disabled={busy} onClick={() => setRejecting(null)}>إلغاء</button>
        <button type="button" data-tone="danger" disabled={busy || reason.trim().length < 2} onClick={() => {
          setBusy(true); setRejectError("");
          void decide(rejecting, "reject", { reason: reason.trim() }).then(result => { if (result.ok) setRejecting(null); else setRejectError(result.message); }, () => setRejectError("تعذر الاتصال حاول مجددًا")).finally(() => setBusy(false));
        }}>{busy ? "جار الحفظ" : "رفض الاستلام"}</button></div>}>
      <div className={s.sheet}><label className={s.field}>سبب الرفض<small>حرفان على الأقل</small><textarea value={reason} maxLength={500} onChange={event => { setReason(event.target.value); setRejectError(""); }} /></label>
        {rejectError && <p className={s.error} role="alert">{rejectError}</p>}</div>
    </AldeemDialog>}
  </section>;
}
