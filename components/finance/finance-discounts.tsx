"use client";

import { useEffect, useState } from "react";
import { BadgePercent, Save } from "lucide-react";
import { readDiscountSettingsAction, saveDiscountSettingsAction, type DiscountSettings } from "@/app/actions/brand-discounts";
import styles from "./finance-pos-settings.module.css";

// «الخصومات» (user's word of 2026-12-08): one percentage on every menu product, or only on hospital orders placed
// through the menu. The database applies it to the order and the invoice; this page only sets it
export function FinanceDiscounts({ slug }: { slug: string }) {
  const [attempt, setAttempt] = useState(0);
  const [saved, setSaved] = useState<DiscountSettings | null>(null);
  const [enabled, setEnabled] = useState(false), [scope, setScope] = useState<"all" | "hospital">("all"), [percent, setPercent] = useState("10");
  const [busy, setBusy] = useState(false), [error, setError] = useState(""), [notice, setNotice] = useState("");
  useEffect(() => {
    let active = true;
    readDiscountSettingsAction(slug).then(result => {
      if (!active) return;
      if (!result.ok) { setError(result.message); return; }
      setError(""); setSaved(result.data); setEnabled(result.data.enabled); setScope(result.data.scope); setPercent(String(result.data.percent));
    }).catch(() => { if (active) setError("تعذر تحميل الخصومات أعد المحاولة"); });
    return () => { active = false; };
  }, [slug, attempt]);
  async function save() {
    if (busy || !saved) return;
    const value = Number(percent);
    if (!Number.isFinite(value) || value <= 0 || value > 100) { setError("نسبة الخصم من 1 إلى 100"); return; }
    setBusy(true); setError(""); setNotice("");
    try {
      const result = await saveDiscountSettingsAction(slug, { enabled, scope, percent: value });
      if (!result.ok) { setError(result.message); return; }
      setSaved(result.data); setEnabled(result.data.enabled); setScope(result.data.scope); setPercent(String(result.data.percent));
      setNotice(result.data.enabled ? `الخصم ${result.data.percent}% مفعّل الآن` : "الخصم متوقف");
    } catch { setError("تعذر تأكيد الحفظ أعد المحاولة"); }
    finally { setBusy(false); }
  }
  const value = Number(percent);
  const example = Number.isFinite(value) && value > 0 && value <= 100 ? Math.round((100 - value) * 100) / 100 : null;
  return <section className={styles.page} aria-labelledby="discounts-title" dir="rtl">
    <header className={styles.header}><BadgePercent size={28} aria-hidden="true" /><div><h2 id="discounts-title">الخصومات</h2><p>خصم بنسبة يظهر للعميل في المنيو وقبل تأكيد الطلب وعند الكاشير ويُسجل في الفاتورة</p></div></header>
    {error && <p className={styles.error} role="alert">{error}{!saved && <button type="button" onClick={() => setAttempt(n => n + 1)}>إعادة المحاولة</button>}</p>}
    {notice && <p className={styles.success} role="status">{notice}</p>}
    {saved && <div className={styles.card}><div>
      <label className={styles.toggle}><span>تفعيل الخصم</span><input type="checkbox" checked={enabled} disabled={busy} onChange={event => setEnabled(event.target.checked)} /></label>
      <fieldset style={{ border: 0, padding: 0, margin: "18px 0 0", display: "grid", gap: 10 }} disabled={busy}>
        <legend style={{ fontWeight: 700, marginBottom: 8 }}>يطبق على</legend>
        <label className={styles.toggle}><span>كل منتجات المنيو<small style={{ display: "block", fontWeight: 400, fontSize: 13, color: "#716052" }}>في المنيو والكاشير وطلبات المستشفى ونقطة البيع</small></span><input type="radio" name="discount-scope" checked={scope === "all"} onChange={() => setScope("all")} /></label>
        <label className={styles.toggle}><span>طلبات المستشفى من المنيو فقط<small style={{ display: "block", fontWeight: 400, fontSize: 13, color: "#716052" }}>يظهر للعميل في سلة الطلب قبل التأكيد</small></span><input type="radio" name="discount-scope" checked={scope === "hospital"} onChange={() => setScope("hospital")} /></label>
      </fieldset>
      <label style={{ display: "grid", gap: 8, marginTop: 18, fontWeight: 700 }}>نسبة الخصم %<input type="number" inputMode="decimal" min="1" max="100" step="0.01" dir="ltr" value={percent} disabled={busy} onChange={event => setPercent(event.target.value)} style={{ minHeight: 44, borderRadius: 12, border: "1px solid #e6d9ca", padding: "0 14px", font: "inherit", maxWidth: 200 }} /></label>
      {example !== null && <p>منتج بسعر 100 ر س يصبح <bdi dir="ltr">{example}</bdi> ر س</p>}
      <p>الطلبات والفواتير السابقة لا تتغير والخصم يُحسب على كل طلب جديد بنسبته وقت الطلب</p>
      <button type="button" className={styles.save} disabled={busy} onClick={save}><Save size={17} aria-hidden="true" />{busy ? "جارٍ الحفظ" : "حفظ الخصم"}</button>
    </div></div>}
    {!saved && !error && <p role="status">جارٍ التحميل</p>}
  </section>;
}
