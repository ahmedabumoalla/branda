"use client";

import { useState, type FormEvent } from "react";
import { BadgePercent, Save } from "lucide-react";
import { saveStampMilestone } from "@/app/actions/stamp-milestone";
import type { LoyaltyCardProgram } from "@/lib/data/loyalty-cards";
import s from "@/components/rast-loyalty/rast-loyalty.module.css";

type Discount = NonNullable<LoyaltyCardProgram["stampMilestone"]>;

export function StampMilestoneEditor({ saved, cycleLength, onSaved }: {
  saved?: Discount | null;
  cycleLength: number;
  onSaved: (discount: Discount | null) => void;
}) {
  const [discount, setDiscount] = useState<Discount | null>(saved ?? null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const changed = discount?.stamp !== saved?.stamp || discount?.percent !== saved?.percent;

  function edit(value: Discount | null) {
    setDiscount(value);
    setError("");
    setNotice("");
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!changed || busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const result = await saveStampMilestone(discount);
      if (!result.ok) {
        setError(result.message);
        return;
      }
      onSaved(discount);
      setNotice(discount ? "تم حفظ خصم دورة الأختام" : "تم إيقاف إصدار خصم دورة الأختام");
    } catch {
      setError("تعذر تأكيد الحفظ حدّث الصفحة للتحقق من إعدادات الخصم");
    } finally {
      setBusy(false);
    }
  }

  return <form className={s.settingsForm} onSubmit={save} aria-busy={busy}>
    <fieldset className={s.settingsFieldset} disabled={busy}>
      <legend>خصم أثناء جمع الأختام</legend>
      <div className={s.settingsHeading}>
        <div><BadgePercent aria-hidden="true" /><h2>خصم أثناء جمع الأختام</h2></div>
        <label className={s.toggle}>
          <input type="checkbox" checked={discount !== null} disabled={cycleLength < 2}
            aria-describedby="stamp-milestone-hint"
            onChange={event => edit(event.target.checked ? saved ?? { stamp: Math.min(5, cycleLength - 1), percent: 20 } : null)} />
          <span>تفعيل الخصم</span>
        </label>
      </div>
      <p id="stamp-milestone-hint" className={s.sectionDescription}>{cycleLength < 2
        ? "احفظ دورة من ختمين أو أكثر لإضافة خصم قبل المكافأة النهائية"
        : "يستحق العميل الخصم مرة واحدة في كل دورة ويواصل جمع الأختام للمكافأة النهائية"}</p>
      {discount && <div className={s.settingsGrid}>
        <label className={s.field}><span>رقم الختم الذي يمنح الخصم</span>
          <input type="number" inputMode="numeric" min={1} max={cycleLength - 1} step={1} required
            value={discount.stamp || ""} dir="ltr" aria-describedby="stamp-milestone-range"
            onChange={event => edit({ ...discount, stamp: Number(event.target.value) })} />
          <small id="stamp-milestone-range">اختر ختمًا من ١ إلى {(cycleLength - 1).toLocaleString("ar-SA")}</small>
        </label>
        <label className={s.field}><span>نسبة الخصم ٪</span>
          <input type="number" inputMode="numeric" min={1} max={100} step={1} required
            value={discount.percent || ""} dir="ltr" onChange={event => edit({ ...discount, percent: Number(event.target.value) })} />
        </label>
      </div>}
      {discount && changed && <p className={s.hint}>عند الحفظ يستحق الخصم أيضًا العملاء الذين بلغوا هذا الختم في دورتهم الحالية ولم يحصلوا على خصمها</p>}
      {error && <p role="alert" className={s.error}>{error}</p>}
      {notice && <p role="status" className={s.success}>{notice}</p>}
      <div className={s.saveBar}><button type="submit" className={s.primary} disabled={!changed || busy}>
        <Save aria-hidden="true" />{busy ? "جاري الحفظ" : "حفظ إعدادات الخصم"}
      </button></div>
    </fieldset>
  </form>;
}
