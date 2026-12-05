"use client";

import { useRef, useState } from "react";
import { ArrowDownToLine, ArrowUpFromLine } from "lucide-react";
import { writeAldeemPos } from "@/app/actions/aldeem-pos";
import { posMoney } from "@/lib/aldeem/pos";
import { Modal } from "@/components/aldeem/aldeem-modal";
import css from "@/components/dashboard/aldeem-demo-cashier.module.css";

type Kind = "receipt" | "expense";
const categories: Record<Kind, [string, string][]> = {
  receipt: [["other_income", "إيراد آخر"], ["owner_funding", "تمويل من المالك"]],
  expense: [["operating_expense", "مصروف تشغيلي"]],
};
const expenseTypes: [string, string][] = [["", "دون تحديد"], ["maintenance", "صيانة"], ["utilities", "خدمات ومرافق"], ["rent", "إيجار"], ["wages", "أجور"], ["other", "أخرى"]];

/** «مقبوضات» and «مصروفات»: money received into or paid out of the open shift's drawer, posted by the database to the shift */
export function CashierCashMove({ pointId, allowReceipt, allowExpense, disabled, balance, className, onDone }: {
  pointId: string; allowReceipt: boolean; allowExpense: boolean; disabled: boolean; balance: number; className?: string;
  onDone: (message: string, delta: number) => void;
}) {
  const [kind, setKind] = useState<Kind | null>(null);
  const [amount, setAmount] = useState(""), [category, setCategory] = useState(""), [subcategory, setSubcategory] = useState(""), [note, setNote] = useState("");
  const [saving, setSaving] = useState(false), [error, setError] = useState(""), [tried, setTried] = useState(false);
  const request = useRef<{ body: string; id: string } | null>(null);
  if (!allowReceipt && !allowExpense) return null;
  const value = Number(amount.replace(/[٠-٩]/g, d => String(d.charCodeAt(0) - 1632)).replace(",", "."));
  const issue = !(value > 0) || Math.round(value * 100) !== value * 100 ? "أدخل مبلغًا صحيحًا بهللتين على الأكثر"
    : kind === "expense" && value > balance ? "نقدية الصندوق لا تكفي لهذا المصروف"
    : !category ? "اختر التصنيف" : note.trim().length < 3 ? "اكتب بيان الحركة" : "";
  function open(next: Kind) { setKind(next); setAmount(""); setCategory(categories[next][0][0]); setSubcategory(""); setNote(""); setError(""); setTried(false); request.current = null; }
  async function save() {
    if (!kind || saving) return;
    setTried(true);
    if (issue) return;
    setSaving(true); setError("");
    const command = { action: "cash_move" as const, payload: { pointId, kind, amount: value, category, subcategory: kind === "expense" ? subcategory : "", note: note.trim() } };
    const body = JSON.stringify(command);
    if (request.current?.body !== body) request.current = { body, id: crypto.randomUUID() };
    try {
      const result = await writeAldeemPos(command, request.current.id);
      if (!result.ok) { setError(result.message); if (!result.uncertain) request.current = null; return; }
      request.current = null; setKind(null);
      onDone(`${kind === "receipt" ? "سُجل سند القبض" : "سُجل سند الصرف"} رقم ${result.data.number ?? ""} بمبلغ ${posMoney(value)} ر س`, kind === "receipt" ? value : -value);
    } catch { setError("تعذر تأكيد الحفظ أعد المحاولة بنفس البيانات"); }
    finally { setSaving(false); }
  }
  return <>
    {allowReceipt && <button type="button" className={className} disabled={disabled} onClick={() => open("receipt")}><ArrowDownToLine size={17} />سند قبض</button>}
    {allowExpense && <button type="button" className={className} disabled={disabled} onClick={() => open("expense")}><ArrowUpFromLine size={17} />سند صرف</button>}
    <Modal open={!!kind} title={kind === "receipt" ? "سند قبض إلى الصندوق" : "سند صرف من الصندوق"} onClose={() => { if (!saving) setKind(null); }} size="md">
      {kind && <form className={css.sheet} noValidate onSubmit={event => { event.preventDefault(); void save(); }}>
        <p className={css.hint}>يُسجل على درج الوردية المفتوحة ويدخل في النقدية المتوقعة عند إغلاقها · رصيد الصندوق {posMoney(balance)} ر س</p>
        <label>المبلغ<input dir="ltr" inputMode="decimal" required autoFocus disabled={saving} value={amount} onChange={event => setAmount(event.target.value)} /></label>
        <label>التصنيف<select disabled={saving} value={category} onChange={event => setCategory(event.target.value)}>{categories[kind].map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></label>
        {kind === "expense" && <label>نوع المصروف<select disabled={saving} value={subcategory} onChange={event => setSubcategory(event.target.value)}>{expenseTypes.map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></label>}
        <label>البيان<input required minLength={3} maxLength={240} disabled={saving} value={note} onChange={event => setNote(event.target.value)} placeholder={kind === "receipt" ? "مثل مبلغ مستلم من الإدارة" : "مثل شراء أكياس تغليف"} /></label>
        {(error || ((amount || tried) && issue)) && <p className={css.error} role="alert">{error || issue}</p>}
        <button type="submit" className={css.pay} disabled={saving || (tried && !!issue)}><span>{saving ? "جار الحفظ" : kind === "receipt" ? "حفظ سند القبض" : "حفظ سند الصرف"}</span><strong>{value > 0 ? posMoney(value) : "0"} ر س</strong></button>
      </form>}
    </Modal>
  </>;
}
