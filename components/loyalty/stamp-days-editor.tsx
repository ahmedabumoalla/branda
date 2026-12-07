"use client";

import { useState } from "react";
import { getStampDaysSettings } from "@/app/actions/stamp-days";
import s from "@/components/rast-loyalty/rast-loyalty.module.css";

const DAYS = ["الأحد", "الاثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"];
const all = [0, 1, 2, 3, 4, 5, 6];

export function StampDaysEditor({ initial }: { initial: Awaited<ReturnType<typeof getStampDaysSettings>> }) {
  const [saved, setSaved] = useState(initial);
  const [chosen, setChosen] = useState<number[]>(initial.ok && initial.days ? initial.days : all);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  if (!saved.ok) return <p role="alert">{saved.message}</p>;
  return <form className={s.settingsForm} onSubmit={async event => {
    event.preventDefault();
    if (busy) return;
    if (!chosen.length) { setError("اختر يومًا واحدًا على الأقل"); return; }
    setBusy(true); setError(""); setNotice("");
    try {
      const next = await getStampDaysSettings(chosen, saved.revision);
      if (!next.ok) { setError(next.message); return; }
      setSaved(next); setChosen(next.days ?? all);
      setNotice(next.days === null ? "الختم متاح كل أيام الأسبوع" : "تم حفظ أيام الختم");
    } catch { setError("تعذر حفظ أيام الختم حاول مجددًا"); }
    finally { setBusy(false); }
  }}>
    <fieldset className={s.settingsFieldset} disabled={busy}>
      <legend>أيام الختم</legend>
      <h2 className="text-lg font-bold">أيام الختم</h2>
      <p id="stamp-days-help" className={s.sectionDescription}>اختر الأيام التي يُضاف فيها الختم وفي باقي الأيام يرفض الكاشير الختم ويظهر له السبب</p>
      <div className="my-3 flex flex-wrap gap-2" role="group" aria-describedby="stamp-days-help">
        {DAYS.map((label, day) => <label key={day} className="flex min-h-11 items-center gap-2 rounded-lg border px-3 py-2">
          <input type="checkbox" checked={chosen.includes(day)} onChange={event => { setNotice(""); setError(""); setChosen(current => event.target.checked ? [...current, day].sort() : current.filter(item => item !== day)); }} />{label}
        </label>)}
      </div>
      <p className={s.hint}>اختيار كل الأيام يعني أن الختم متاح دائمًا بحسب توقيت دولة الحساب</p>
      <button className={s.secondary} type="submit">{busy ? "جار الحفظ" : "حفظ أيام الختم"}</button>
      {notice && <p role="status">{notice}</p>}{error && <p role="alert">{error}</p>}
    </fieldset>
  </form>;
}
