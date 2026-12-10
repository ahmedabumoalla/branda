"use client";

import { useRef, useState, type FormEvent } from "react";
import { ArrowDownLeft, ArrowUpRight, CalendarDays, Check, FileText, Plus, RefreshCw, Wallet, X } from "lucide-react";
import { fetchFinanceAction, financeOptionsAction, financeReceiptAction, postFinanceAction } from "@/app/actions/platform-finance";
import { financeCategories, financePaymentMethods, saudiDate, type FinanceDraft, type FinanceFilter, type FinanceOptions, type FinancePage } from "@/lib/finance/platform-finance";
import styles from "./admin-finance-page.module.css";

const money = (value: number) => new Intl.NumberFormat("ar-SA", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value);
function DateField({ label, value, onChange, max }: { label: string; value: string; onChange: (value: string) => void; max?: string }) {
  return <label>{label}<span className={styles.dateField}>
    <input type="text" dir="ltr" required value={value} placeholder="YYYY-MM-DD" pattern="[0-9]{4}-[0-9]{2}-[0-9]{2}" maxLength={10} title="السنة ثم الشهر ثم اليوم" onChange={event => onChange(event.target.value)} />
    <CalendarDays size={18} aria-hidden="true" />
    <input type="date" className={styles.calendar} aria-label={`اختيار ${label} من التقويم`} value={/^\d{4}-\d{2}-\d{2}$/.test(value) ? value : ""} max={max}
      onChange={event => onChange(event.target.value)} onClick={event => { try { event.currentTarget.showPicker?.(); } catch { /* Native calendar remains available */ } }} />
  </span></label>;
}

export function AdminFinancePage({ initialData, configError }: { initialData: FinancePage; configError?: string }) {
  const [data, setData] = useState(initialData);
  const [hasData, setHasData] = useState(!configError);
  const [filter, setFilter] = useState(initialData.filter);
  const [error, setError] = useState(configError ?? "");
  const [notice, setNotice] = useState("");
  const [loading, setLoading] = useState(false);
  const [options, setOptions] = useState<FinanceOptions | null>(null);
  const [draft, setDraft] = useState<FinanceDraft | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [receipt, setReceipt] = useState<{ id: string; url: string } | null>(null);
  const [receiptBusy, setReceiptBusy] = useState("");
  const saveLock = useRef(false);
  const loadLock = useRef(false);
  const formRef = useRef<HTMLElement>(null);

  async function refresh(next: FinanceFilter = filter) {
    if (loadLock.current) return;
    loadLock.current = true; setLoading(true); setError(""); setReceipt(null);
    try {
      const result = await fetchFinanceAction(next);
      if (!result.ok) setError(result.message);
      else { setData(result.data); setFilter(result.data.filter); setHasData(true); }
    } catch { setError("تعذر تحديث السجل حاول مجددًا"); }
    finally { loadLock.current = false; setLoading(false); }
  }
  async function openForm(kind: FinanceDraft["kind"]) {
    if (saving || loading) return;
    setNotice(""); setFormError(""); setConfirmed(false); setFile(null);
    setDraft({ id: crypto.randomUUID(), kind, category: kind === "collection" ? "subscription" : "hosting", party: "", description: "", date: saudiDate(),
      currency: "SAR", amount: 0, exchangeRate: 1, reference: "", notes: "", cafeId: "", paymentMethod: "bank_transfer" });
    if (kind === "collection") {
      setOptions(null); setLoading(true);
      try { const result = await financeOptionsAction(); if (result.ok) setOptions(result.data); else setFormError(result.message); }
      catch { setFormError("تعذر تحميل العلامات والباقات أعد فتح سند التحصيل للمحاولة"); }
      finally { setLoading(false); }
    }
    requestAnimationFrame(() => formRef.current?.focus());
  }
  function edit(patch: Partial<FinanceDraft>) {
    if (saveLock.current) return;
    setDraft(current => current ? { ...current, ...patch } : null); setConfirmed(false); setFormError("");
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft || saveLock.current) return;
    if (!confirmed) { setFormError("راجع تفاصيل السند وأكدها قبل الحفظ"); return; }
    if (file && file.size > 4 * 1024 * 1024) { setFormError("حجم الإيصال يجب ألا يتجاوز 4 ميجابايت"); return; }
    saveLock.current = true; setSaving(true); setFormError(""); setNotice("");
    const form = new FormData(); if (file) form.set("receipt", file);
    try {
      const result = await postFinanceAction(draft, form);
      if (!result.ok) { setFormError(result.message); return; }
      setNotice(result.data.kind === "collection" ? "تم تسجيل التحصيل في السجل المالي" : "تم تسجيل المدفوعات في السجل المالي");
      setDraft(null); setFile(null); setOptions(null);
      await refresh({ ...filter, page: 0 });
    } catch { setFormError("تعذر تأكيد الحفظ أعد المحاولة بنفس البيانات للتحقق دون تكرار السند"); }
    finally { saveLock.current = false; setSaving(false); }
  }
  async function showReceipt(id: string) {
    if (receiptBusy) return;
    setReceiptBusy(id); setError(""); setReceipt(null);
    try { const result = await financeReceiptAction(id); if (result.ok) setReceipt({ id, url: result.data }); else setError(result.message); }
    catch { setError("تعذر تجهيز الإيصال حاول مجددًا"); }
    finally { setReceiptBusy(""); }
  }

  const net = Number(data.totals.collections) - Number(data.totals.payments);
  return <main className={styles.page} dir="rtl">
    <header className={styles.header}><div><span className={styles.eyebrow}>إدارة أموال المنصة</span><h1>المالية</h1><p>كل تحصيل وكل دفعة في سجل واحد واضح</p></div>
      <div className={styles.actions}><button className={styles.primary} disabled={saving || loading} onClick={() => void openForm("collection")}><Plus size={18} />سند تحصيل</button>
        <button disabled={saving || loading} onClick={() => void openForm("payment")}><ArrowUpRight size={18} />تسجيل مدفوعات</button></div></header>
    <section className={styles.summary} aria-label="ملخص الفترة المحددة">
      <article className={styles.balance}><Wallet size={24} /><span>صافي حركة النقد</span><strong>{hasData ? money(net) : "—"} <small>ر س</small></strong><p>التحصيلات ناقص المدفوعات خلال الفترة المحددة</p></article>
      <article><span className={styles.incomeIcon}><ArrowDownLeft size={22} /></span><span>إجمالي التحصيل</span><strong>{hasData ? money(Number(data.totals.collections)) : "—"} <small>ر س</small></strong><p>اشتراكات محصلة ومعتمدة</p></article>
      <article><span className={styles.paymentIcon}><ArrowUpRight size={22} /></span><span>إجمالي المدفوعات</span><strong>{hasData ? money(Number(data.totals.payments)) : "—"} <small>ر س</small></strong><p>تكاليف تشغيل المنصة وخدماتها</p></article>
    </section>
    {notice && <div className={styles.success} role="status"><Check size={18} />{notice}</div>}
    {draft && <section ref={formRef} tabIndex={-1} className={styles.formPanel} aria-labelledby="finance-form-title">
      <div className={styles.sectionHead}><div><span className={styles.eyebrow}>{draft.kind === "collection" ? "تسجيل مبلغ محصل من علامة" : "سجل تكاليف التشغيل"}</span>
        <h2 id="finance-form-title">{draft.kind === "collection" ? "سند تحصيل" : "تسجيل مدفوعات"}</h2></div>
        <button type="button" aria-label="إغلاق إضافة السند" disabled={saving} onClick={() => setDraft(null)}><X size={20} /></button></div>
      <form onSubmit={submit}><fieldset disabled={saving || loading} className={styles.fields}>
        {draft.kind === "collection" ? <>
          {/* A collection records the money only and never activates or changes the brand's subscription (user's word of 2026-12-10) */}
          <label>العلامة التجارية<select required value={draft.cafeId} onChange={event => { const cafeId = event.target.value; edit({ cafeId, party: options?.cafes.find(row => row.id === cafeId)?.name ?? "" }); }}>
            <option value="">اختر العلامة</option>{options?.cafes.map(row => <option value={row.id} key={row.id}>{row.name}</option>)}</select>
            <small>يُسجل المبلغ فقط ولا يفعّل اشتراك العلامة ولا يغيره</small></label>
        </> : <>
          <label>تصنيف المدفوعات<select value={draft.category} onChange={event => edit({ category: event.target.value as FinanceDraft["category"] })}>
            {Object.entries(financeCategories).filter(([key]) => key !== "subscription").map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
          <label>الجهة المستفيدة<input list="finance-providers" required maxLength={200} value={draft.party} onChange={event => edit({ party: event.target.value })} placeholder="اسم الشركة أو مقدم الخدمة" />
            <datalist id="finance-providers"><option value="Supabase" /><option value="Vercel" /><option value="GREEN-API" /></datalist></label>
        </>}
        <label className={styles.full}>وصف السند<input required maxLength={500} value={draft.description} onChange={event => edit({ description: event.target.value })} placeholder="مثال اشتراك الاستضافة لشهر أكتوبر" /></label>
        <DateField label="تاريخ التحصيل أو الدفع" value={draft.date} max={saudiDate()} onChange={date => edit({ date })} />
        <label>المبلغ<input type="number" dir="ltr" min="0.01" step="0.01" required value={draft.amount || ""} onChange={event => edit({ amount: Number(event.target.value) })} /></label>
        <label>طريقة السداد<select required value={draft.paymentMethod} onChange={event => edit({ paymentMethod: event.target.value as FinanceDraft["paymentMethod"] })}>
          {Object.entries(financePaymentMethods).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
        <label>العملة<select disabled={draft.kind === "collection"} value={draft.currency} onChange={event => edit({ currency: event.target.value as "SAR" | "USD", exchangeRate: event.target.value === "SAR" ? 1 : 0 })}><option value="SAR">ريال سعودي</option><option value="USD">دولار أمريكي</option></select></label>
        {draft.currency === "USD" ? <label>سعر الصرف الفعلي للريال<input type="number" dir="ltr" required min="0.000001" step="0.000001" max="10000" value={draft.exchangeRate} onChange={event => edit({ exchangeRate: Number(event.target.value) })} /><small>استخدم سعر الصرف المسجل في عملية الدفع</small></label> : <label>مرجع التحويل <span className={styles.muted}>اختياري</span><input maxLength={200} value={draft.reference} onChange={event => edit({ reference: event.target.value })} /></label>}
        {draft.currency === "USD" && <label>مرجع التحويل <span className={styles.muted}>اختياري</span><input maxLength={200} value={draft.reference} onChange={event => edit({ reference: event.target.value })} /></label>}
        <label className={styles.upload}><FileText size={24} /><span>إيصال التحويل أو فاتورة الدفع <span className={styles.muted}>اختياري</span></span><small>ملف PDF أو صورة JPG أو PNG حتى 4 ميجابايت</small>
          <input type="file" accept="application/pdf,image/jpeg,image/png" onChange={event => { setFile(event.target.files?.[0] ?? null); setConfirmed(false); }} /></label>
        <label className={styles.full}>ملاحظات <span className={styles.muted}>اختياري</span><textarea maxLength={2000} rows={2} value={draft.notes} onChange={event => edit({ notes: event.target.value })} /></label>
        <div className={styles.postPreview}><div><span>{draft.kind === "collection" ? "قيمة التحصيل" : "المبلغ المسجل بالريال"}</span><strong>{money(Math.round(draft.amount * draft.exchangeRate * 100) / 100)} <small>ر س</small></strong></div>
          <p>{draft.kind === "collection" ? "يُحفظ التحصيل في السجل المالي باسم العلامة وطريقة السداد ويبقى اشتراكها كما هو" : "تُحفظ الدفعة ضمن مصروفات المنصة مع الجهة وطريقة السداد"}</p></div>
        <label className={styles.confirm}><input type="checkbox" required checked={confirmed} onChange={event => setConfirmed(event.target.checked)} />راجعت المبلغ وطريقة السداد وأؤكد تسجيل السند</label>
      </fieldset>
        {formError && <p className={styles.error} role="alert">{formError}</p>}
        <footer className={styles.formFooter}><span>السند المعتمد محفوظ للحفاظ على السجل المالي</span><button className={styles.primary} disabled={saving || loading || (draft.kind === "collection" && !options)} type="submit">{saving ? "جار الحفظ والتحقق" : draft.kind === "collection" ? "تسجيل التحصيل" : "حفظ المدفوعات"}</button></footer>
      </form>
    </section>}
    <section className={styles.ledger} aria-labelledby="finance-ledger-title" aria-busy={loading}>
      <div className={styles.sectionHead}><div><h2 id="finance-ledger-title">السجل المالي</h2><p>{data.total} سند خلال الفترة المحددة</p></div><button disabled={loading || saving} onClick={() => void refresh()}><RefreshCw size={16} />{loading ? "جار التحديث" : "تحديث السجل"}</button></div>
      <form className={styles.filters} onSubmit={event => { event.preventDefault(); void refresh({ ...filter, page: 0 }); }}>
        <fieldset disabled={loading || saving}><DateField label="من تاريخ" value={filter.from} onChange={from => setFilter({ ...filter, from })} /><DateField label="إلى تاريخ" value={filter.to} onChange={to => setFilter({ ...filter, to })} />
          <label>نوع الحركة<select value={filter.kind} onChange={event => setFilter({ ...filter, kind: event.target.value as FinanceFilter["kind"] })}><option value="all">جميع الحركات</option><option value="collection">التحصيلات</option><option value="payment">المدفوعات</option></select></label><button type="submit">عرض النتائج</button></fieldset>
      </form>
      {error && <p className={styles.error} role="alert">{error}</p>}
      {receipt && <p className={styles.success} role="status"><FileText size={18} /><a href={receipt.url} target="_blank" rel="noopener noreferrer">فتح الإيصال المجهز</a><small>الرابط متاح لمدة خمس دقائق</small></p>}
      {data.entries.length ? <div className={styles.tableWrap}><table><thead><tr><th>السند والجهة</th><th>التصنيف</th><th>التاريخ</th><th>المبلغ</th><th>التفاصيل والإيصال</th></tr></thead>
        <tbody>{data.entries.map(row => <tr key={row.id}><td><span className={row.kind === "collection" ? styles.incomeTag : styles.paymentTag}>{row.kind === "collection" ? "تحصيل" : "مدفوعات"} #{row.voucher_number}</span><b>{row.party}</b><small>{row.description}</small></td>
          <td>{financeCategories[row.category]}{row.subscription_id && <small className={styles.activated}><Check size={13} />تم تفعيل الباقة</small>}</td><td><time dateTime={row.occurred_on} dir="ltr">{row.occurred_on}</time></td>
          <td><strong className={styles.amount}>{money(Number(row.amount_sar))}</strong><small>ر س</small>{row.currency !== "SAR" && <small>{money(Number(row.amount))} دولار بسعر صرف {row.exchange_rate}</small>}</td>
          <td><details><summary>تفاصيل السند</summary><p>{row.notes || "لا توجد ملاحظات"}</p>{row.payment_method && <p>طريقة السداد {financePaymentMethods[row.payment_method]}</p>}<p>مرجع التحويل {row.reference || "غير مسجل"}</p></details>
            {row.hasReceipt ? <button disabled={!!receiptBusy} onClick={() => void showReceipt(row.id)}><FileText size={16} />{receiptBusy === row.id ? "جار التجهيز" : "عرض الإيصال"}</button> : <small>{row.source === "subscription_approval" ? "الإيصال عبر واتساب" : "بدون إيصال مرفق"}</small>}</td></tr>)}</tbody></table></div>
        : !error && <div className={styles.empty}><Wallet size={36} /><h3>سجلك المالي يبدأ من هنا</h3><p>لا توجد حركات خلال الفترة المحددة</p></div>}
      <footer className={styles.pagination}><span>صفحة {data.filter.page + 1} من {Math.max(1, Math.ceil(data.total / 20))}</span><div><button disabled={loading || saving || data.filter.page === 0} onClick={() => void refresh({ ...data.filter, page: data.filter.page - 1 })}>السابق</button><button disabled={loading || saving || (data.filter.page + 1) * 20 >= data.total} onClick={() => void refresh({ ...data.filter, page: data.filter.page + 1 })}>التالي</button></div></footer>
    </section>
  </main>;
}
