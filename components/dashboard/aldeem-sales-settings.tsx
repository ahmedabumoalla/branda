"use client";

import { useEffect, useRef, useState } from "react";
import { Save, Hash, SlidersHorizontal, Wallet, ReceiptText, Printer, MessageCircle } from "lucide-react";
import styles from "./aldeem-sales-settings.module.css";

import { policySchema, defaults, type Policy } from "@/lib/finance/aldeem-sales-policy";
import { readAldeemSalesDisplay, saveAldeemSalesDisplay, saveAldeemSalesPolicy } from "@/app/actions/aldeem-sales-policy";
import { loadAldeemAccountPolicy, aldeemPolicyChanged } from "@/lib/finance/aldeem-sales-policy-client";
type ToggleKey = { [K in keyof Policy]: Policy[K] extends boolean ? K : never }[keyof Policy];

export function AldeemSalesSettings() {
  const [draft, setDraft] = useState<Policy>(defaults);
  const [saved, setSaved] = useState<Policy>(defaults);
  const [ready, setReady] = useState(false);
  const [hasSaved, setHasSaved] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const [saving, setSaving] = useState(false);
  const [attempt, setAttempt] = useState(1);
  const [reading, setReading] = useState(false);
  const saveLock = useRef(false);
  const [showStock, setShowStock] = useState(false);
  const [savedShowStock, setSavedShowStock] = useState(false);
  useEffect(() => {
    if (!attempt) return;
    let active = true;
    setReading(true);
    setReady(false); setError(""); setMessage("");
    void Promise.all([loadAldeemAccountPolicy(), readAldeemSalesDisplay()]).then(([state, display]) => {
      if (!active) return;
      // The stock switch is part of the saved settings: never show a guessed value that a save would then overwrite
      if (!display.ok) throw new Error(display.message);
      setShowStock(display.data.showStock); setSavedShowStock(display.data.showStock);
      setDraft(state.policy); setSaved(state.policy); setRevision(state.revision);
      setHasSaved(state.revision > 0); setReady(true);
    }).catch(cause => { if (active) setError(cause instanceof Error ? cause.message : "تعذر تحميل إعدادات حساب الديم"); })
      .finally(() => { if (active) setReading(false); });
    return () => { active = false; };
  }, [attempt]);
  const policyDirty = JSON.stringify(draft) !== JSON.stringify(saved);
  const dirty = policyDirty || showStock !== savedShowStock;
  function change<K extends keyof Policy>(key: K, value: Policy[K]) {
    setDraft(current => ({ ...current, [key]: value })); setMessage(""); setError("");
  }
  function toggle(key: ToggleKey, title: string, hint: string) {
    return <label className={styles.toggle} key={key}>
      <span><strong>{title}</strong><small id={`sales-help-${key}`}>{hint}</small></span>
      <input type="checkbox" role="switch" checked={draft[key]} onChange={event => change(key, event.target.checked)} aria-describedby={`sales-help-${key}`} />
    </label>;
  }
  async function save() {
    if (!ready || saveLock.current) return;
    // A field hidden by its switch keeps the last saved value, so clearing it before switching off never blocks the save
    const validNumber = (value: number) => Number.isInteger(value) && value >= 1 && value <= 999999999;
    const candidate: Policy = { ...draft, taxName: draft.taxName.trim(),
      firstNumber: draft.autoNumber || validNumber(draft.firstNumber) ? draft.firstNumber : validNumber(saved.firstNumber) ? saved.firstNumber : 1,
      ...(draft.taxEnabled ? {} : { taxName: draft.taxName.trim() || saved.taxName.trim() || defaults.taxName, taxRate: Number.isFinite(draft.taxRate) && draft.taxRate >= 0 && draft.taxRate <= 100 ? draft.taxRate : saved.taxRate }) };
    if (!candidate.print && !candidate.whatsapp) { setError("اختر طريقة واحدة على الأقل لإصدار الفاتورة"); return; }
    if (![candidate.cash, candidate.network, candidate.visa, candidate.transfer].some(Boolean)) { setError("اختر طريقة دفع واحدة على الأقل"); return; }
    if (candidate.autoNumber && !validNumber(candidate.firstNumber)) { setError("أدخل رقم أول فاتورة رقمًا صحيحًا من 1 فأكثر"); return; }
    if (candidate.taxEnabled && !candidate.taxName) { setError("أدخل اسم الضريبة"); return; }
    if (candidate.taxEnabled && ![0, 15].includes(candidate.taxRate)) { setError("نسبة ضريبة القيمة المضافة في الفواتير 15 أو 0"); return; }
    const parsed = policySchema.safeParse(candidate);
    if (!parsed.success) { setError("راجع رقم أول فاتورة واسم الضريبة ونسبتها"); return; }
    try {
      saveLock.current = true; setSaving(true); setError(""); setMessage("");
      if (showStock !== savedShowStock) {
        const display = await saveAldeemSalesDisplay(showStock);
        if (!display.ok) { setError(display.message); return; }
        setSavedShowStock(display.data.showStock); setShowStock(display.data.showStock);
      }
      if (!policyDirty && hasSaved) { setMessage("تم حفظ إعدادات حساب الديم وتتوفر من جميع الأجهزة"); window.dispatchEvent(new Event(aldeemPolicyChanged)); return; }
      const result = await saveAldeemSalesPolicy(parsed.data, revision);
      if (!result.ok) { setError(result.message); return; }
      setSaved(result.data.policy); setDraft(result.data.policy); setRevision(result.data.revision);
      setHasSaved(true); setMessage("تم حفظ إعدادات حساب الديم وتتوفر من جميع الأجهزة");
      window.dispatchEvent(new Event(aldeemPolicyChanged));
    } catch { setError("لم يتم تأكيد حفظ الإعدادات تحقق من الاتصال ثم أعد المحاولة"); }
    finally { saveLock.current = false; setSaving(false); }
  }
  return <form className={styles.form} onSubmit={event => { event.preventDefault(); save(); }}>
    <div className={styles.notice}>إعدادات الفواتير مرتبطة بحساب الديم وتظهر عند الدخول من أي جهاز</div>
    {!ready && (reading || !error) && <div className={styles.loading} role="status" aria-label="جار تحميل إعدادات الحساب" aria-busy="true">{[0, 1, 2, 3].map(index => <span key={index} />)}</div>}
    {!ready && !reading && error && <div className={styles.loadError} role="alert"><span>{error}</span><button type="button" className={styles.button} onClick={() => setAttempt(value => value + 1)}>إعادة تحميل إعدادات الحساب</button></div>}
    {ready && <><fieldset disabled={saving} className={styles.fields}>
      <section className={styles.section}>
        <h3><Hash size={18} aria-hidden="true" />الترقيم والتاريخ</h3>
        {toggle("autoNumber", "الترقيم التلقائي", "النظام يرقّم الفواتير تلقائيًا بدءًا من الرقم الذي تحدده، مثل الرقم التالي لآخر فاتورة في نظامكم السابق")}
        {draft.autoNumber && <div className={styles.inset}><label>رقم أول فاتورة<input type="number" min={1} max={999999999} step={1} required value={draft.firstNumber || ""} onChange={event => change("firstNumber", Number(event.target.value))} /></label><span>مثال التسلسل <bdi>{draft.firstNumber || "—"} ← {draft.firstNumber ? draft.firstNumber + 1 : "—"} ← {draft.firstNumber ? draft.firstNumber + 2 : "—"}</bdi></span></div>}
        {!draft.autoNumber && <p className={styles.hint}>يُدخل رقم كل فاتورة يدويًا عند إنشائها</p>}
        {toggle("editNumber", "تعديل رقم الفاتورة", "السماح بتغيير رقم الفاتورة المقترح قبل إصدارها")}
        {toggle("editDate", "تعديل تاريخ الفاتورة عند الإنشاء", "السماح باختيار تاريخ سابق للفاتورة بدلًا من تاريخ اليوم، ولا يكون بعد اليوم")}
      </section>
      <section className={styles.section}>
        <h3><SlidersHorizontal size={18} aria-hidden="true" />الأصناف والأسعار</h3>
        {toggle("lastPrice", "إظهار آخر سعر بيع للعميل", "عرض آخر سعر اشترى به العميل المحدد هذا الصنف")}
        {toggle("showCost", "إظهار تكلفة الصنف", "عرض التكلفة للموظف داخل شاشة الإدخال فقط دون طباعتها للعميل")}
        {toggle("minimumPrice", "إظهار أقل سعر بيع للصنف", "عرض الحد الأدنى تحت الصنف أثناء الإدخال، والحد يُطبق دائمًا إذا سُجل في بيانات الصنف وإن تُرك فارغًا فلا حد للصنف")}
        <label className={styles.toggle}><span><strong>إظهار رصيد المستودع تحت الصنف</strong><small id="sales-help-showStock">رصيد الصنف في المستودع المختار قبل البيع وبعد إدخال الكمية بخط صغير تحت اسم الصنف</small></span><input type="checkbox" role="switch" checked={showStock} onChange={event => { setShowStock(event.target.checked); setMessage(""); setError(""); }} aria-describedby="sales-help-showStock" /></label>
        {toggle("discounts", "تفعيل الخصومات", "إتاحة إدخال الخصم على الفاتورة وأصنافها")}
        <div className={styles.inset}><label>الخانات العشرية الظاهرة<select value={draft.decimals} onChange={event => change("decimals", Number(event.target.value))}>{[0, 1, 2, 3, 4, 5, 6].map(value => <option key={value} value={value}>{value}</option>)}</select></label><span>مثال <bdi>{(12.345678).toFixed(draft.decimals)}</bdi><small>تنسيق العرض فقط مع الاحتفاظ بدقة الحسابات</small></span></div>
        {toggle("belowCost", "السماح بالبيع بأقل من التكلفة", "عند الإغلاق يرفض النظام أي فاتورة سعر صنفها بعد الخصم أقل من تكلفته")}
        {toggle("outOfStock", "السماح بالبيع عند نفاد المخزون", "عند التفعيل يُباع الصنف ولو أصبح رصيده سالبًا، وعند الإغلاق يرفض النظام البيع إذا لم يكفِ الرصيد في المستودع")}
      </section>
      <section className={styles.section}>
        <h3><ReceiptText size={18} aria-hidden="true" />إصدار الفاتورة</h3>
        <p className={styles.hint}>حدد الطرق المتاحة بعد إصدار الفاتورة ويمكن تفعيل الطريقتين</p>
        <div className={styles.choices}>{([["print", "طباعة", Printer], ["whatsapp", "إرسال عبر الواتساب", MessageCircle]] as const).map(([key, label, Icon]) => <label key={key}><Icon size={18} aria-hidden="true" /><span>{label}</span><input type="checkbox" checked={draft[key]} onChange={event => change(key, event.target.checked)} /></label>)}</div>
        {toggle("preview", "معاينة الفاتورة قبل الحفظ", "عرض الفاتورة للمراجعة قبل تأكيد الحفظ والإصدار")}
      </section>
      <section className={styles.section}>
        <h3><Wallet size={18} aria-hidden="true" />التحصيل وطرق الدفع</h3>
        {toggle("credit", "البيع الآجل للفواتير", "السماح بتسجيل المبلغ غير المسدد في مديونية العميل")}
        <p className={styles.hint}>طرق الدفع المعتمدة في تحصيل مبالغ الفاتورة</p>
        <div className={styles.choices}>{([["cash", "كاش"], ["network", "شبكة"], ["visa", "فيزا"], ["transfer", "تحويل بنكي"]] as const).map(([key, label]) => <label key={key}><span>{label}</span><input type="checkbox" checked={draft[key]} onChange={event => change(key, event.target.checked)} /></label>)}</div>
      </section>
      <section className={styles.section}>
        <h3><ReceiptText size={18} aria-hidden="true" />الضريبة الافتراضية</h3>
        {toggle("taxEnabled", "تطبيق ضريبة افتراضية", "إضافة الضريبة المحددة تلقائيًا إلى أصناف الفواتير الجديدة")}
        {draft.taxEnabled && <div className={styles.taxFields}><label>اسم الضريبة<input value={draft.taxName} required maxLength={80} onChange={event => change("taxName", event.target.value)} /></label><label>نسبة الضريبة %<select value={draft.taxRate} onChange={event => change("taxRate", Number(event.target.value))}><option value={15}>15</option><option value={0}>0</option>{![0, 15].includes(draft.taxRate) && <option value={draft.taxRate} disabled>{draft.taxRate}</option>}</select></label></div>}
      </section>
    </fieldset>
    <footer className={styles.footer}>
      <div aria-live="polite">{error ? <span role="alert" className={styles.error}>{error}</span> : message || (!ready ? "" : dirty ? "تغييرات غير محفوظة" : hasSaved ? "محفوظة على حساب الديم" : "خيارات افتراضية لم تُحفظ بعد")}</div>
      <div className={styles.actions}>{error && <button type="button" disabled={saving} onClick={() => setAttempt(value => value + 1)}>إعادة تحميل إعدادات الحساب</button>}<button type="button" disabled={!dirty || saving} onClick={() => { setDraft(saved); setShowStock(savedShowStock); setError(""); setMessage(""); }}>تراجع</button><button type="submit" disabled={saving} className={styles.save}><Save size={17} aria-hidden="true" />{saving ? "جار الحفظ" : "حفظ الإعدادات"}</button></div>
    </footer></>}
  </form>;
}
