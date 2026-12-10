"use client";

import { useEffect, useRef, useState } from "react";
import { BadgeCheck, Percent, ReceiptText, TriangleAlert } from "lucide-react";
import { readAldeemTaxStatusAction, saveAldeemTaxIdentityAction, saveAldeemVatAction, type AldeemTaxStatus } from "@/app/actions/aldeem-tax-settings";
import { ALDEEM_INVOICE_VAT_RATE } from "@/lib/finance/aldeem-sales-policy";
import { ALDEEM_IDENTIFIER_TYPES, aldeemTaxIdentityFields, aldeemTaxIdentityIssues, type AldeemTaxIdentity } from "@/lib/aldeem/tax-identity";
import s from "./tax-settings.module.css";

const emptyIdentity: AldeemTaxIdentity = { taxNumber: "", identifierType: "", identifier: "", building: "", street: "", secondary: "", district: "", city: "", postal: "", shortAddress: "" };
const pick = (status: AldeemTaxStatus): AldeemTaxIdentity => Object.fromEntries(aldeemTaxIdentityFields.map(key => [key, key === "taxNumber" ? status.vatNumber : String(status[key] ?? "")])) as AldeemTaxIdentity;

/** «ضريبة القيمة المضافة» in Aldeem's «إعدادات الضرائب»: every sale is a tax invoice built from these values. The VAT number, the seller
 *  identifier and the national address are entered here and saved into the central account settings; the rate is fixed at 15 */
export function AldeemTaxSettingsCard(_props: { onIdentity?: () => void } = {}) {
  const [status, setStatus] = useState<AldeemTaxStatus | null>(null);
  const [inclusive, setInclusive] = useState(true);
  const [identity, setIdentity] = useState<AldeemTaxIdentity>(emptyIdentity);
  const [touched, setTouched] = useState<Partial<Record<keyof AldeemTaxIdentity, boolean>>>({});
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);
  const [version, setVersion] = useState(0);
  const request = useRef<{ key: string; id: string } | null>(null);
  const identityRequest = useRef<{ key: string; id: string } | null>(null);

  useEffect(() => {
    let live = true;
    readAldeemTaxStatusAction().then(result => {
      if (!live) return;
      if (!result.ok) { setMessage({ text: result.message, error: true }); return; }
      setStatus(result.data);
      setInclusive(result.data.taxInclusive);
      setIdentity(pick(result.data));
      setTouched({}); setTried(false);
    }, () => { if (live) setMessage({ text: "تعذر الاتصال", error: true }); });
    return () => { live = false; };
  }, [version]);

  async function save() {
    if (!status) return;
    // Aldeem invoices are fixed at the Saudi rate and the database keeps the central rate at it, so only the pricing mode changes here
    const input = { vatRate: ALDEEM_INVOICE_VAT_RATE, taxInclusive: inclusive, closedThrough: status.closedThrough };
    const key = JSON.stringify(input);
    if (request.current?.key !== key) request.current = { key, id: crypto.randomUUID() };
    setBusy(true); setMessage(null);
    try {
      const result = await saveAldeemVatAction(input, request.current.id);
      if (!result.ok) { setMessage({ text: result.message, error: true }); return; }
      request.current = null;
      setMessage({ text: "تم حفظ الضريبة وتطبق على الفواتير الجديدة فقط", error: false });
      setVersion(current => current + 1);
    } catch { setMessage({ text: "تعذر الاتصال حاول مجددًا", error: true }); }
    finally { setBusy(false); }
  }

  const issues = aldeemTaxIdentityIssues(identity);
  async function saveIdentity() {
    if (!status || busy) return;
    setTried(true);
    if (Object.keys(issues).length) { setMessage({ text: "راجع الحقول المظللة ثم احفظ", error: true }); return; }
    const input = { ...identity, revision: status.revision };
    const key = JSON.stringify(input);
    if (identityRequest.current?.key !== key) identityRequest.current = { key, id: crypto.randomUUID() };
    setBusy(true); setMessage(null);
    try {
      const result = await saveAldeemTaxIdentityAction(input, identityRequest.current.id);
      if (!result.ok) { setMessage({ text: result.message, error: true }); return; }
      identityRequest.current = null;
      setMessage({ text: result.data.missing.length ? "تم حفظ بيانات الضريبة" : "تم حفظ بيانات الضريبة والحساب جاهز لإصدار الفواتير الضريبية", error: false });
      setVersion(current => current + 1);
    } catch { setMessage({ text: "تعذر الاتصال حاول مجددًا", error: true }); }
    finally { setBusy(false); }
  }

  const ready = !!status && status.missing.length === 0;
  const editable = !!status?.canEditIdentity && !busy;
  const field = (key: keyof AldeemTaxIdentity, label: string, extra: { ltr?: boolean; hint?: string; inputMode?: "numeric" | "text"; maxLength?: number } = {}) => {
    const issue = (tried || touched[key]) ? issues[key] : undefined;
    const id = `aldeem-tax-${key}`;
    return <label className={s.field} htmlFor={id}>{label}
      <input id={id} className={s.input} dir={extra.ltr ? "ltr" : undefined} inputMode={extra.inputMode} maxLength={extra.maxLength ?? 200} value={identity[key]} disabled={!editable}
        aria-invalid={!!issue} aria-describedby={issue ? `${id}-issue` : extra.hint ? `${id}-hint` : undefined}
        onChange={event => { const value = event.target.value; setMessage(null); setIdentity(current => ({ ...current, [key]: value })); }} onBlur={() => setTouched(current => ({ ...current, [key]: true }))} />
      {issue ? <small id={`${id}-issue`} className={s.fieldError} role="alert">{issue}</small> : extra.hint ? <small id={`${id}-hint`}>{extra.hint}</small> : null}
    </label>;
  };
  const typeIssue = (tried || touched.identifierType) ? issues.identifierType : undefined;

  return <section className={s.card} dir="rtl" aria-labelledby="aldeem-tax-title">
    <header className={s.head}>
      <span className={s.icon} aria-hidden="true"><ReceiptText size={22} /></span>
      <div><h2 id="aldeem-tax-title">ضريبة القيمة المضافة والفواتير الضريبية</h2>
        <p>كل فاتورة بيع وكل إيصال كاشير يصدر فاتورة ضريبية برمز QR من هذه الإعدادات</p></div>
      {status && <span className={s.state} data-ready={ready}>{ready ? <><BadgeCheck size={15} aria-hidden="true" />جاهز لإصدار الفواتير الضريبية</> : <><TriangleAlert size={15} aria-hidden="true" />البيع متوقف حتى الإكمال</>}</span>}
    </header>
    {!status ? message ? <p className={s.error} role="alert">{message.text}</p> : <div className={s.skeleton} role="status" aria-label="جار قراءة إعدادات الضريبة" aria-busy="true" /> : <>
      {!ready && <p className={s.warning} role="status">أكمل {status.missing.join(" و")} حتى تعمل نقاط البيع والفواتير</p>}
      <form className={s.identity} noValidate onSubmit={event => { event.preventDefault(); void saveIdentity(); }}>
        <fieldset className={s.group} disabled={!editable}>
          <legend>بيانات البائع في الفاتورة</legend>
          <div className={s.grid}>
            <div className={`${s.field} ${s.readonly}`}><span>اسم البائع في الفاتورة</span><strong>{status.legalName || "—"}</strong><small>يُعدَّل اسم العلامة من إعدادات الحساب</small></div>
            {field("taxNumber", "الرقم الضريبي", { ltr: true, inputMode: "numeric", maxLength: 15, hint: "15 رقمًا يبدأ وينتهي بالرقم 3" })}
            <label className={s.field} htmlFor="aldeem-tax-identifierType">نوع معرّف المنشأة
              <select id="aldeem-tax-identifierType" className={s.input} value={identity.identifierType} disabled={!editable} aria-invalid={!!typeIssue}
                aria-describedby={typeIssue ? "aldeem-tax-identifierType-issue" : undefined}
                onChange={event => { const value = event.target.value; setMessage(null); setIdentity(current => ({ ...current, identifierType: value })); setTouched(current => ({ ...current, identifierType: true })); }}>
                <option value="">اختر نوع المعرّف</option>
                {Object.entries(ALDEEM_IDENTIFIER_TYPES).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
              {typeIssue && <small id="aldeem-tax-identifierType-issue" className={s.fieldError} role="alert">{typeIssue}</small>}
            </label>
            {field("identifier", "رقم المعرّف", { ltr: true, maxLength: 50 })}
          </div>
        </fieldset>
        <fieldset className={s.group} disabled={!editable}>
          <legend>العنوان الوطني</legend>
          <div className={s.grid}>
            {field("building", "رقم المبنى", { ltr: true, inputMode: "numeric", maxLength: 4 })}
            {field("street", "الشارع")}
            {field("secondary", "الرقم الإضافي", { ltr: true, inputMode: "numeric", maxLength: 4, hint: "اختياري" })}
            {field("district", "الحي")}
            {field("city", "المدينة")}
            {field("postal", "الرمز البريدي", { ltr: true, inputMode: "numeric", maxLength: 5 })}
            {field("shortAddress", "العنوان المختصر", { ltr: true, maxLength: 8, hint: "اختياري مثل RRRD2929" })}
          </div>
        </fieldset>
        {status.canEditIdentity ? <div className={s.form}><button type="submit" className={s.save} disabled={busy}>{busy ? "جار الحفظ" : "حفظ بيانات الضريبة"}</button></div>
          : <p className={s.hint}>تعديل بيانات الضريبة متاح لمالك الحساب ولمن لديه صلاحية التعديل في إعدادات الضرائب</p>}
      </form>
      <div className={s.form}>
        <label className={s.field}>نسبة ضريبة القيمة المضافة
          <span className={s.rate}><input readOnly value={ALDEEM_INVOICE_VAT_RATE} aria-describedby="aldeem-tax-rate-hint" /><Percent size={16} aria-hidden="true" /></span>
          <small id="aldeem-tax-rate-hint">النسبة النظامية في المملكة ثابتة لكل فواتير الديم ونقاط البيع</small></label>
        <fieldset className={s.mode} disabled={!status.canEdit || busy}>
          <legend>أسعار الأصناف المسجلة</legend>
          <label><input type="radio" name="aldeem-tax-inclusive" checked={inclusive} onChange={() => { setMessage(null); setInclusive(true); }} />شاملة الضريبة</label>
          <label><input type="radio" name="aldeem-tax-inclusive" checked={!inclusive} onChange={() => { setMessage(null); setInclusive(false); }} />غير شاملة وتضاف الضريبة عند البيع</label>
        </fieldset>
        {status.canEdit ? <button type="button" className={s.save} disabled={busy} onClick={() => void save()}>{busy ? "جار الحفظ" : "حفظ الضريبة"}</button>
          : <p className={s.hint}>تعديل طريقة التسعير متاح لمالك الحساب</p>}
      </div>
      {message && <p className={message.error ? s.error : s.notice} role={message.error ? "alert" : "status"}>{message.text}</p>}
    </>}
  </section>;
}
