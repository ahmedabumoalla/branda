"use client";

import { useEffect, useRef, useState } from "react";
import { BadgeCheck, Percent, ReceiptText, TriangleAlert } from "lucide-react";
import { readAldeemTaxStatusAction, saveAldeemVatAction, type AldeemTaxStatus } from "@/app/actions/aldeem-tax-settings";
import s from "./tax-settings-card.module.css";

const IDENTIFIERS: Record<string, string> = { CRN: "السجل التجاري", MOM: "ترخيص البلدية", MLS: "ترخيص الموارد البشرية", SAG: "ترخيص الاستثمار", "700": "رقم 700", TIN: "الرقم المميز", NAT: "الهوية الوطنية", IQA: "الإقامة", GCC: "هوية خليجية" };

/** «ضريبة القيمة المضافة» in Aldeem's account settings: every sale is a tax invoice built from these values.
 *  The VAT number, identifier and address are edited in the general form below; the rate and pricing mode here */
export function AldeemTaxSettingsCard() {
  const [status, setStatus] = useState<AldeemTaxStatus | null>(null);
  const [rate, setRate] = useState("");
  const [inclusive, setInclusive] = useState(true);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);
  const [version, setVersion] = useState(0);
  const request = useRef<{ key: string; id: string } | null>(null);

  useEffect(() => {
    let live = true;
    readAldeemTaxStatusAction().then(result => {
      if (!live) return;
      if (!result.ok) { setMessage({ text: result.message, error: true }); return; }
      setStatus(result.data);
      setRate(result.data.vatRate > 0 ? String(result.data.vatRate) : "15");
      setInclusive(result.data.taxInclusive);
    }, () => { if (live) setMessage({ text: "تعذر الاتصال", error: true }); });
    return () => { live = false; };
  }, [version]);

  async function save() {
    if (!status) return;
    const value = Number(rate.replace(",", "."));
    if (!(value > 0 && value <= 100)) { setMessage({ text: "أدخل نسبة ضريبة صحيحة", error: true }); return; }
    const input = { vatRate: value, taxInclusive: inclusive, closedThrough: status.closedThrough };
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

  const ready = !!status && status.missing.length === 0;
  return <section className={s.card} dir="rtl" aria-labelledby="aldeem-tax-title">
    <header className={s.head}>
      <span className={s.icon} aria-hidden="true"><ReceiptText size={22} /></span>
      <div><h2 id="aldeem-tax-title">ضريبة القيمة المضافة والفواتير الضريبية</h2>
        <p>كل فاتورة بيع وكل إيصال كاشير يصدر فاتورة ضريبية برمز QR من هذه الإعدادات</p></div>
      {status && <span className={s.state} data-ready={ready}>{ready ? <><BadgeCheck size={15} aria-hidden="true" />جاهز للفواتير الضريبية</> : <><TriangleAlert size={15} aria-hidden="true" />البيع متوقف حتى الإكمال</>}</span>}
    </header>
    {!status ? message ? <p className={s.error} role="alert">{message.text}</p> : <div className={s.skeleton} role="status" aria-label="جار قراءة إعدادات الضريبة" aria-busy="true" /> : <>
      {!ready && <p className={s.warning} role="status">أكمل {status.missing.join(" و")} حتى تعمل نقاط البيع والفواتير</p>}
      <dl className={s.facts}>
        <div><dt>اسم البائع في الفاتورة</dt><dd>{status.legalName || "—"}</dd></div>
        <div><dt>الرقم الضريبي</dt><dd dir="ltr" data-missing={!status.vatNumber}>{status.vatNumber || "غير مسجل"}</dd></div>
        <div><dt>{IDENTIFIERS[status.identifierType] ?? "معرّف المنشأة"}</dt><dd dir="ltr">{status.identifier || "—"}</dd></div>
        <div className={s.wide}><dt>العنوان الوطني</dt><dd>{status.address || "—"}</dd></div>
      </dl>
      <p className={s.hint}>الرقم الضريبي والمعرّف والعنوان تُعدَّل من نموذج الإعدادات العامة أسفل هذه البطاقة</p>
      <div className={s.form}>
        <label className={s.field}>نسبة ضريبة القيمة المضافة
          <span className={s.rate}><input inputMode="decimal" value={rate} disabled={!status.canEdit || busy} onChange={event => setRate(event.target.value)} aria-describedby="aldeem-tax-rate-hint" /><Percent size={16} aria-hidden="true" /></span>
          <small id="aldeem-tax-rate-hint">النسبة النظامية في المملكة 15</small></label>
        <fieldset className={s.mode} disabled={!status.canEdit || busy}>
          <legend>أسعار الأصناف المسجلة</legend>
          <label><input type="radio" name="aldeem-tax-inclusive" checked={inclusive} onChange={() => setInclusive(true)} />شاملة الضريبة</label>
          <label><input type="radio" name="aldeem-tax-inclusive" checked={!inclusive} onChange={() => setInclusive(false)} />غير شاملة وتضاف الضريبة عند البيع</label>
        </fieldset>
        {status.canEdit ? <button type="button" className={s.save} disabled={busy} onClick={() => void save()}>{busy ? "جار الحفظ" : "حفظ الضريبة"}</button>
          : <p className={s.hint}>تعديل الضريبة متاح لمالك الحساب</p>}
      </div>
      {message && <p className={message.error ? s.error : s.notice} role={message.error ? "alert" : "status"}>{message.text}</p>}
    </>}
  </section>;
}
