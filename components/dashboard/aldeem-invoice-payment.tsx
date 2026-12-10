"use client";

import { useEffect, useRef, useState } from "react";
import { Wallet } from "lucide-react";
import { AldeemDialog } from "@/components/aldeem/people/dialog";
import { executeBrandFinanceAction } from "@/app/actions/brand-finance";
import { getAldeemInvoicePaymentOptions } from "@/app/actions/aldeem-invoice-lookups";
import type { FinanceSnapshot } from "@/lib/finance/brand-finance";
import css from "./aldeem-invoice-payment.module.css";

const money = (value: number) => new Intl.NumberFormat("ar-SA-u-nu-latn", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value);
const methods = [["cash", "نقدي"], ["pos", "شبكة أو فيزا"], ["bank", "تحويل بنكي"]] as const;

/** A collection against a credit or partly paid sales invoice: «تحصيل وسداد» on «فواتير المبيعات» (sales.pay), checked by the database */
export function InvoicePaymentDialog({ documentId, number, total, outstanding, slug, onClose, onPaid }: { documentId: string; number: string; total: number; outstanding: number; slug: string; onClose: () => void; onPaid: (amount: number) => void }) {
  const [options, setOptions] = useState<Pick<FinanceSnapshot, "accounts" | "warehouses" | "settings"> | null>(null);
  const [method, setMethod] = useState<"cash" | "pos" | "bank">("cash");
  const [account, setAccount] = useState("");
  const [amount, setAmount] = useState(String(outstanding.toFixed(2)));
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  const request = useRef({ signature: "", id: "" });
  useEffect(() => {
    let live = true;
    void getAldeemInvoicePaymentOptions().then(result => { if (!live) return; if (result.ok) setOptions(result.data); else setError(result.message); }).catch(() => { if (live) setError("تعذر تحميل حسابات التحصيل أعد المحاولة"); });
    return () => { live = false; };
  }, []);
  const accounts = (options?.accounts ?? []).filter(row => row.active && !row.is_cashier_drawer && row.kind === method);
  const value = Math.round(Number(amount) * 100) / 100;
  async function submit() {
    if (busy) return;
    setError("");
    if (!Number.isFinite(value) || value < 0.01 || value > outstanding + 0.001) { setError(`أدخل مبلغًا بين 0.01 و${money(outstanding)} ريال`); return; }
    if (!account) { setError("اختر حساب التحصيل"); return; }
    const payload = { documentId, accountId: account, amount: value, note: note.trim() || `تحصيل الفاتورة ${number}` };
    const signature = JSON.stringify(payload);
    if (request.current.signature !== signature) request.current = { signature, id: crypto.randomUUID() };
    setBusy(true);
    try {
      const result = await executeBrandFinanceAction({ operation: "settlement", requestId: request.current.id, payload }, slug);
      if (!result.ok) { setError(result.message); return; }
      request.current = { signature: "", id: "" };
      onPaid(value);
    } catch { setError("تعذر تأكيد تسجيل الدفعة حدّث التفاصيل قبل إعادة المحاولة"); }
    finally { setBusy(false); }
  }
  return <AldeemDialog open title={`تسجيل دفعة للفاتورة ${number}`} subtitle="تحصيل جزئي أو كامل من العميل يخفض المتبقي ويُقيد في الحساب المختار" icon={<Wallet size={20} />} onClose={() => { if (!busy) onClose(); }}
    footer={<div className={css.actions}><button type="button" className={css.secondary} disabled={busy} onClick={onClose}>إلغاء</button><button type="button" className={css.primary} disabled={busy || !options} onClick={() => void submit()}>{busy ? "جار تسجيل الدفعة" : "تسجيل الدفعة"}</button></div>}>
    <div className={css.form}>
      <div className={css.summary}><div><span>إجمالي الفاتورة</span><strong>{money(total)}</strong></div><div><span>المحصّل</span><strong>{money(Math.max(0, total - outstanding))}</strong></div><div><span>المتبقي</span><strong>{money(outstanding)}</strong></div></div>
      <div className={css.fields}>
        <label className={css.field}>مبلغ الدفعة<input type="number" inputMode="decimal" min="0.01" max={outstanding} step="0.01" value={amount} disabled={busy} onChange={event => setAmount(event.target.value)} /><small>المبلغ بالريال ولا يتجاوز المتبقي</small></label>
        <label className={css.field}>وسيلة الدفع<select value={method} disabled={busy} onChange={event => { setMethod(event.target.value as typeof method); setAccount(""); }}>{methods.map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
        <label className={css.field}>حساب التحصيل<select value={account} disabled={busy || !options} onChange={event => setAccount(event.target.value)}><option value="">{options ? (accounts.length ? "اختر الحساب" : "لا يوجد حساب لهذه الوسيلة") : "جار تحميل الحسابات"}</option>{accounts.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}</select></label>
      </div>
      <div className={css.quick} role="group" aria-label="مبالغ سريعة"><button type="button" disabled={busy} onClick={() => setAmount(outstanding.toFixed(2))}>كامل المتبقي</button><button type="button" disabled={busy} onClick={() => setAmount((Math.round(outstanding * 50) / 100).toFixed(2))}>نصف المتبقي</button></div>
      <label className={css.field}>البيان<textarea maxLength={500} value={note} disabled={busy} placeholder={`تحصيل الفاتورة ${number}`} onChange={event => setNote(event.target.value)} /></label>
      {error && <p className={css.error} role="alert">{error}</p>}
    </div>
  </AldeemDialog>;
}
