"use client";

import { useEffect, useRef, useState } from "react";
import { getAldeemSalesPolicy, saveAldeemSalesPolicy } from "@/app/actions/aldeem-sales-policy";
import { aldeemPolicyChanged } from "@/lib/finance/aldeem-sales-policy-client";
import { normalizeAldeemPolicy, type AldeemSalesPolicyState, type Policy } from "@/lib/finance/aldeem-sales-policy";
import { writeAldeemLocation } from "@/lib/aldeem/location";
import { pageCan } from "@/lib/aldeem/page-permissions";
import { useCapability } from "@/components/aldeem/people/page-capability";
import type { FinanceAccount } from "@/lib/finance/brand-finance";
import s from "@/components/erp/settings/settings.module.css";

/** Khayal Aldeem: the sales invoice settings own the payment methods and the invoice numbering, so the shared
 *  settings pages show them from that one source instead of a second copy that the invoice would ignore */
function openSalesSettings() {
  writeAldeemLocation("route", null);
  writeAldeemLocation("settingsSection", "sales-invoices");
}

function usePolicy() {
  const [state, setState] = useState<AldeemSalesPolicyState | null>(null);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    void getAldeemSalesPolicy().then(result => {
      if (!live) return;
      if (result.ok) { setState(result.data); setError(""); } else setError(result.message);
    }, () => { if (live) setError("تعذر الاتصال حاول مجددًا"); });
    return () => { live = false; };
  }, [attempt]);
  return { state, setState, error, setError, retry: () => { setError(""); setAttempt(value => value + 1); } };
}

type MethodKey = "cash" | "network" | "visa" | "transfer";
const methods: readonly [MethodKey, string, FinanceAccount["kind"]][] = [["cash", "كاش", "cash"], ["network", "شبكة", "pos"], ["visa", "فيزا", "pos"], ["transfer", "تحويل بنكي", "bank"]];

export function AldeemPaymentMethods({ accounts }: { accounts: FinanceAccount[] }) {
  const { state, setState, error, setError, retry } = usePolicy();
  // The links open other pages: an employee sees each one only when that page is ticked for him
  const { actions } = useCapability();
  const [draft, setDraft] = useState<Policy | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const lock = useRef(false);
  const current = draft ?? state?.policy ?? null;
  const dirty = !!state && !!draft && JSON.stringify(draft) !== JSON.stringify(state.policy);
  // Invoices collect into active non-drawer accounts of the method's kind; the primary account is preselected
  const eligible = (kind: FinanceAccount["kind"]) => accounts.filter(account => account.active && !account.is_cashier_drawer && account.kind === kind);
  async function save() {
    if (!state || !draft || lock.current) return;
    if (!methods.some(([key]) => draft[key])) { setError("اختر طريقة دفع واحدة على الأقل"); return; }
    lock.current = true; setBusy(true); setError(""); setMessage("");
    try {
      const result = await saveAldeemSalesPolicy(normalizeAldeemPolicy(draft), state.revision);
      if (!result.ok) { setError(result.message); return; }
      setState(result.data); setDraft(null); setMessage("تم حفظ طرق الدفع وتطبق على فواتير المبيعات الجديدة");
      window.dispatchEvent(new Event(aldeemPolicyChanged));
    } catch { setError("لم يتم تأكيد الحفظ تحقق من الاتصال ثم أعد المحاولة"); }
    finally { lock.current = false; setBusy(false); }
  }
  return <section className={s.card} aria-labelledby="aldeem-payment-methods">
    <div className={s.toolbar}><h2 id="aldeem-payment-methods">طرق الدفع في فواتير المبيعات</h2>
      {current && <button type="button" className={s.primary} disabled={busy || !dirty} onClick={() => void save()}>{busy ? "جار الحفظ" : "حفظ طرق الدفع"}</button>}</div>
    <p className={s.muted}>الطريقة المغلقة لا تظهر في فاتورة البيع ويرفضها النظام عند الإصدار وتحصل كل طريقة في حسابها المحدد أدناه</p>
    {error && <p role="alert" className={s.status}>{error}{!state && <> <button type="button" className={s.button} onClick={retry}>إعادة المحاولة</button></>}</p>}
    {message && <p role="status" className={s.status}>{message}</p>}
    {!current && !error && <p className={s.muted} role="status">جار تحميل طرق الدفع</p>}
    {current && <fieldset disabled={busy} style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
      <div className={s.tableWrap}><table className={s.table}><thead><tr><th>طريقة الدفع</th><th>الحالة</th><th>حساب التحصيل</th></tr></thead><tbody>
        {methods.map(([key, label, kind]) => {
          const list = eligible(kind);
          const primary = list.find(account => account.is_primary) ?? list[0];
          return <tr key={key}>
            <td>{label}</td>
            <td><label className={s.check}><input type="checkbox" role="switch" checked={current[key]} onChange={event => { setMessage(""); setError(""); setDraft({ ...current, [key]: event.target.checked }); }} />{current[key] ? "مفعلة" : "مغلقة"}</label></td>
            <td>{primary ? <>{primary.name}{list.length > 1 && <span className={s.muted}> ويمكن اختيار {list.length - 1} غيره عند التحصيل</span>}</> : <span role={current[key] ? "alert" : undefined}>{current[key] ? "لا يوجد حساب نشط لهذه الطريقة أضفه من شجرة الحسابات" : "—"}</span>}</td>
          </tr>;
        })}
        <tr><td>البيع الآجل</td><td><label className={s.check}><input type="checkbox" role="switch" checked={current.credit} onChange={event => { setMessage(""); setError(""); setDraft({ ...current, credit: event.target.checked }); }} />{current.credit ? "مفعل" : "مغلق"}</label></td><td>مديونية العميل</td></tr>
      </tbody></table></div>
    </fieldset>}
    <div className={s.inline}>
      {pageCan(actions, "finance-chart-of-accounts", "view") && <button type="button" className={s.button} disabled={busy} onClick={() => { if (dirty && !window.confirm("لديك تغييرات غير محفوظة هل تريد تركها")) return; writeAldeemLocation("section", "finance-chart-of-accounts"); }}>فتح شجرة الحسابات</button>}
      {pageCan(actions, "config-sales-invoices", "view") && <button type="button" className={s.button} disabled={busy} onClick={() => { if (dirty && !window.confirm("لديك تغييرات غير محفوظة هل تريد تركها")) return; openSalesSettings(); }}>بقية إعدادات فواتير المبيعات</button>}
    </div>
  </section>;
}

export function AldeemInvoiceNumberingCard() {
  const { state, error, retry } = usePolicy();
  const { actions } = useCapability();
  const policy = state?.policy;
  const next = state?.nextNumber ?? policy?.firstNumber;
  return <section className={s.card} aria-labelledby="aldeem-invoice-numbering">
    <div className={s.toolbar}><h2 id="aldeem-invoice-numbering">ترقيم فواتير المبيعات</h2>{pageCan(actions, "config-sales-invoices", "view") && <button type="button" className={s.button} onClick={openSalesSettings}>تعديل من إعدادات فواتير المبيعات</button>}</div>
    {error && <p role="alert" className={s.status}>{error} <button type="button" className={s.button} onClick={retry}>إعادة المحاولة</button></p>}
    {!policy && !error && <p className={s.muted} role="status">جار تحميل ترقيم الفواتير</p>}
    {policy && <p className={s.muted}>{policy.autoNumber
      ? <>الترقيم تلقائي والفاتورة التالية تحمل الرقم <bdi>{String(next).padStart(6, "0")}</bdi>{policy.editNumber ? " ويمكن تعديله قبل الإصدار" : ""}</>
      : "يُدخل رقم كل فاتورة يدويًا عند إصدارها"} ولا يتكرر رقم فاتورة صادرة</p>}
  </section>;
}
