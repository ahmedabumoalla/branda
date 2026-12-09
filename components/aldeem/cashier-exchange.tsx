"use client";

import { useRef, useState } from "react";
import { Banknote, CreditCard, Repeat, Search } from "lucide-react";
import { findAldeemExchangeSales, writeAldeemPos } from "@/app/actions/aldeem-pos";
import { posMoney, type AldeemExchangeLine, type AldeemExchangeSale } from "@/lib/aldeem/pos";
import { Modal } from "@/components/aldeem/aldeem-modal";
import css from "@/components/dashboard/aldeem-demo-cashier.module.css";

const round = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100;
const digits = (value: string) => value.replace(/[٠-٩]/g, d => String(d.charCodeAt(0) - 1632)).replace(",", ".");
// The same proportional split the original refund posting uses, so the expected total matches the database
function preview(sale: AldeemExchangeSale, quantities: Record<string, number>) {
  const lines = sale.lines.map(line => {
    const quantity = quantities[line.id] ?? 0, returned = line.returned_quantity;
    const net = quantity > 0 ? round(line.net * (returned + quantity) / line.quantity) - line.returned_net : 0;
    const tax = quantity > 0 ? round(line.tax * (returned + quantity) / line.quantity) - line.returned_tax : 0;
    return { line, quantity, available: Math.max(0, round(line.quantity - returned)), total: round(net + tax) };
  });
  const total = round(lines.reduce((sum, row) => sum + row.total, 0));
  return { lines, total, paid: round(total - Math.min(total, sale.outstanding)) };
}

/** counterPayout and counterCashReturn come from the bound counter's «سند صرف لاستبدال» and «مرتجعات نقدية», the database checks them too */
export type ExchangeRights = { other: boolean; payout: boolean; showInvoice: boolean; loadLines: boolean; whole: boolean; cash: boolean; card: boolean; counterPayout?: boolean; counterCashReturn?: boolean };

/** «مرتجعات استبدال»: returns items from an earlier sale and sells the current basket in one operation at this counter */
export function CashierExchange({ pointId, rights, disabled, replacementTotal, issue, buildPayload, onDone, className }: {
  pointId: string; rights: ExchangeRights; disabled: boolean; replacementTotal: number; issue: string; className?: string;
  buildPayload: (method: "cash" | "card") => Record<string, unknown>;
  onDone: (message: string, sale: { id: string; number: string; total: number }) => void;
}) {
  const [open, setOpen] = useState(false), [query, setQuery] = useState(""), [results, setResults] = useState<AldeemExchangeSale[]>([]);
  const [sale, setSale] = useState<AldeemExchangeSale | null>(null), [quantities, setQuantities] = useState<Record<string, number>>({});
  const [listed, setListed] = useState<string[]>([]), [scan, setScan] = useState(""), [method, setMethod] = useState<"cash" | "card">(rights.cash ? "cash" : "card");
  const [busy, setBusy] = useState(false), [error, setError] = useState(""), [note, setNote] = useState(""), [authorization, setAuthorization] = useState("");
  const request = useRef<{ body: string; id: string } | null>(null);
  const view = sale ? preview(sale, quantities) : null;
  const difference = view ? round(replacementTotal - view.paid) : 0;
  const shown = sale ? sale.lines.filter(line => rights.loadLines || listed.includes(line.id)) : [];
  const whole = !!sale && !!view && sale.lines.every(line => line.returned_quantity === 0) && view.lines.every(row => row.quantity === row.line.quantity);
  const problem = issue || (!sale ? "اختر فاتورة البيع الأصلية" : !view?.lines.some(row => row.quantity > 0) ? "حدد كمية صنف مرتجع واحد على الأقل"
    : view.lines.some(row => row.quantity > row.available || row.quantity < 0 || !Number.isFinite(row.quantity)) ? "الكمية المرتجعة تتجاوز المتبقي في الفاتورة"
    : whole && !rights.whole ? "إرجاع الفاتورة بكاملها غير مسموح لك في تعريف البائع"
    : difference < 0 && !rights.payout ? "صرف فرق الاستبدال للعميل غير مسموح لك اختر أصنافًا بقيمة المرتجع أو أكثر"
    : difference < 0 && rights.counterPayout === false ? "هذا الكاونتر لا يصرف فرق الاستبدال للعميل اختر أصنافًا بقيمة المرتجع أو أكثر"
    : difference < 0 && method === "cash" && rights.counterCashReturn === false ? "هذا الكاونتر لا يرد المبالغ نقدًا اختر تسوية الفرق بالشبكة"
    : method === "cash" && !rights.cash ? "البيع النقدي غير مسموح لك في تعريف البائع" : method === "card" && !rights.card ? "الدفع بالشبكة غير مسموح لك في تعريف البائع" : "");

  function reset() { setQuery(""); setResults([]); setSale(null); setQuantities({}); setListed([]); setScan(""); setNote(""); setAuthorization(""); setError(""); request.current = null; }
  async function search() {
    if (busy || !query.trim()) return;
    setBusy(true); setError("");
    try {
      const result = await findAldeemExchangeSales(pointId, query.trim());
      if (!result.ok) { setError(result.message); return; }
      setResults(result.data);
      if (!result.data.length) setError("لا توجد فاتورة بيع مطابقة");
    } catch { setError("تعذر البحث أعد المحاولة"); } finally { setBusy(false); }
  }
  function choose(row: AldeemExchangeSale) {
    if (row.otherCounter && !rights.other) { setError("هذه الفاتورة من كاونتر آخر والاستبدال منها غير مسموح لك في تعريف البائع"); return; }
    setSale(row); setQuantities({}); setListed([]); setError(""); request.current = null;
  }
  function addScanned() {
    if (!sale) return;
    const code = digits(scan.trim()).toLowerCase();
    const line = sale.lines.find(l => [l.barcode, l.sku].some(v => v && v.toLowerCase() === code) && l.quantity > l.returned_quantity);
    if (!line) { setError("الصنف غير موجود في الفاتورة أو أُرجع بالكامل"); return; }
    setListed(current => current.includes(line.id) ? current : [...current, line.id]);
    setQuantities(current => ({ ...current, [line.id]: Math.min(round((current[line.id] ?? 0) + 1), round(line.quantity - line.returned_quantity)) }));
    setScan(""); setError("");
  }
  async function submit() {
    if (!sale || !view || busy || problem) return;
    setBusy(true); setError("");
    const payload = { ...buildPayload(method), saleId: sale.id, returnTotal: view.total, note: note.trim(), ...(method === "card" ? { cardAuthorization: authorization.trim() } : {}),
      returnLines: view.lines.filter(row => row.quantity > 0).map(row => ({ lineId: row.line.id, quantity: row.quantity, expectedReturnedQuantity: row.line.returned_quantity })) };
    const command = { action: "exchange" as const, payload }, body = JSON.stringify(command);
    if (request.current?.body !== body) request.current = { body, id: crypto.randomUUID() };
    try {
      const result = await writeAldeemPos(command, request.current.id);
      if (!result.ok) { setError(result.message); if (!result.uncertain) request.current = null; return; }
      const data = result.data as typeof result.data & { refundNumber?: number; refundDisplayNumber?: string; displayNumber?: string; difference?: number };
      const diff = Number(data.difference ?? difference);
      onDone(`تم الاستبدال: مرتجع رقم ${data.refundDisplayNumber ?? data.refundNumber ?? ""} وفاتورة رقم ${data.displayNumber ?? data.number ?? ""} · ${diff > 0 ? "المحصّل من العميل " + posMoney(diff) : diff < 0 ? "المصروف للعميل " + posMoney(-diff) : "دون فرق"} ر س`,
        { id: data.id, number: String(data.displayNumber ?? data.number ?? data.id), total: replacementTotal });
      setOpen(false); reset();
    } catch { setError("تعذر تأكيد الاستبدال أعد المحاولة بنفس البيانات"); } finally { setBusy(false); }
  }
  const line = (row: { line: AldeemExchangeLine; quantity: number; available: number; total: number }) => <div className={css.line} key={row.line.id}>
    <div className={css.lineTitle}><strong>{row.line.name}</strong>{rights.showInvoice && <span>{posMoney(row.line.unit_price)} ر س</span>}</div>
    <div className={css.lineBottom}><span>المتبقي للإرجاع {row.available}</span>
      <input className={css.weight} inputMode="decimal" aria-label={`الكمية المرتجعة من ${row.line.name}`} disabled={busy || row.available <= 0} value={quantities[row.line.id] ?? 0}
        onChange={event => { const v = Number(digits(event.target.value)); setQuantities(current => ({ ...current, [row.line.id]: Number.isFinite(v) ? v : 0 })); }} />
      <span>{posMoney(row.total)} ر س</span></div>
  </div>;
  return <>
    <button type="button" className={className} disabled={disabled} title={issue || undefined} onClick={() => { reset(); setOpen(true); }}><Repeat size={17} />استبدال</button>
    <Modal open={open} title="استبدال أصناف من فاتورة سابقة" onClose={() => { if (!busy) setOpen(false); }} size="lg">
      <div className={css.sheet}>
        <p className={css.hint}>تُرجع الأصناف من الفاتورة الأصلية وتُباع أصناف السلة الحالية في عملية واحدة ويتحرك الصندوق بالفرق فقط</p>
        {!sale ? <>
          <form className={css.customerSearch} onSubmit={event => { event.preventDefault(); void search(); }}><Search size={16} /><input autoFocus value={query} maxLength={100} onChange={event => setQuery(event.target.value)} placeholder="رقم الفاتورة أو اسم العميل أو جواله" aria-label="البحث عن فاتورة البيع" /><button type="submit" disabled={busy || !query.trim()}>{busy ? "جار البحث" : "بحث"}</button></form>
          <div className={css.customerChoices}>{results.map(row => <button type="button" key={row.id} disabled={busy} onClick={() => choose(row)}>
            <span>#{row.displayNumber} · {row.customerName}{row.otherCounter ? " · " + (row.counter || "خارج نقاط البيع") : ""}</span>
            <span>{rights.showInvoice ? posMoney(row.total) + " ر س" : new Intl.DateTimeFormat("ar-SA", { dateStyle: "short", timeZone: "Asia/Riyadh" }).format(new Date(row.createdAt))}</span></button>)}</div>
        </> : <>
          <div className={css.customer}><div><strong>الفاتورة #{sale.displayNumber}</strong><span>{sale.customerName}{sale.counter ? " · " + sale.counter : ""}</span></div><button type="button" disabled={busy} onClick={() => { setSale(null); setQuantities({}); setListed([]); }}>تغيير الفاتورة</button></div>
          {rights.showInvoice && <dl className={css.summary}><div><dt>تاريخ البيع</dt><dd>{new Intl.DateTimeFormat("ar-SA", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Riyadh" }).format(new Date(sale.createdAt))}</dd></div><div><dt>إجمالي الفاتورة</dt><dd>{posMoney(sale.total)} ر س</dd></div>{sale.outstanding > 0 && <div><dt>المتبقي على العميل</dt><dd>{posMoney(sale.outstanding)} ر س</dd></div>}</dl>}
          {!rights.loadLines && <form className={css.customerSearch} onSubmit={event => { event.preventDefault(); addScanned(); }}><Search size={16} /><input autoFocus value={scan} onChange={event => setScan(event.target.value)} placeholder="امسح باركود الصنف المرتجع أو اكتب رقمه" aria-label="الصنف المرتجع" /><button type="submit" disabled={busy || !scan.trim()}>إضافة</button></form>}
          {rights.whole && <button type="button" disabled={busy} onClick={() => { setListed(sale.lines.map(l => l.id)); setQuantities(Object.fromEntries(sale.lines.map(l => [l.id, round(l.quantity - l.returned_quantity)]))); }}>إرجاع الفاتورة بكاملها</button>}
          <div className={css.cartLines}>{shown.length ? view!.lines.filter(row => shown.includes(row.line)).map(line) : <p className={css.hint}>{rights.loadLines ? "لا توجد أصناف متبقية للإرجاع" : "امسح الأصناف التي يعيدها العميل"}</p>}</div>
          <dl className={css.summary}><div><dt>قيمة المرتجع</dt><dd>{posMoney(view!.total)} ر س</dd></div>{view!.total > view!.paid && <div><dt>تخفيض المتبقي على العميل</dt><dd>{posMoney(round(view!.total - view!.paid))} ر س</dd></div>}<div><dt>أصناف السلة البديلة</dt><dd>{posMoney(replacementTotal)} ر س</dd></div><div className={css.total}><dt>{difference >= 0 ? "يحصّل من العميل" : "يصرف للعميل"}</dt><dd>{posMoney(Math.abs(difference))} <small>ر س</small></dd></div></dl>
          <label>ملاحظة الاستبدال<input maxLength={200} disabled={busy} value={note} onChange={event => setNote(event.target.value)} /></label>
          {method === "card" && <label>رقم مصادقة الشبكة<input dir="ltr" maxLength={64} disabled={busy} value={authorization} onChange={event => setAuthorization(event.target.value)} /></label>}
          <div className={css.paymentMethods} aria-label="تسوية الفرق"><button type="button" disabled={busy || !rights.cash} aria-pressed={method === "cash"} onClick={() => setMethod("cash")}><Banknote size={20} />نقدي</button><button type="button" disabled={busy || !rights.card} aria-pressed={method === "card"} onClick={() => setMethod("card")}><CreditCard size={20} />شبكة</button></div>
        </>}
        {(error || (sale && problem)) && <p className={css.error} role="alert">{error || problem}</p>}
        {sale && <button type="button" className={css.pay} disabled={busy || !!problem} onClick={() => void submit()}><span>{busy ? "جار تنفيذ الاستبدال" : difference < 0 ? "إتمام الاستبدال وسند الصرف" : "إتمام الاستبدال"}</span><strong>{posMoney(Math.abs(difference))} ر س</strong></button>}
      </div>
    </Modal>
  </>;
}
