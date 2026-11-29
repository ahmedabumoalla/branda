"use client";

import { useState } from "react";
import { Tag } from "lucide-react";
import { saveWalletFrontOffer } from "@/app/actions/wallet-front-offer";
import s from "@/components/rast-loyalty/rast-loyalty.module.css";

export function WalletFrontOfferEditor({ initial }: { initial: string }) {
  const [saved, setSaved] = useState(initial);
  const [draft, setDraft] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  async function persist(value: string) {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const result = await saveWalletFrontOffer(value);
      if (!result.ok) { setError(result.message); return; }
      setSaved(result.offer);
      setDraft(result.offer);
      setMessage(result.offer ? "تم حفظ العرض وجدولة تحديث البطاقات المحفوظة" : "تمت إزالة العرض وجدولة تحديث البطاقات المحفوظة");
    } catch {
      setError("تعذر الاتصال حاول مرة أخرى");
    } finally {
      setBusy(false);
    }
  }
  return <form className={s.settingsForm} aria-busy={busy} onSubmit={event => { event.preventDefault(); void persist(draft); }}>
    <fieldset className={s.settingsFieldset} disabled={busy}>
      <div className={s.settingsHeading}><div><Tag aria-hidden="true" /><h2>عرض على وجه البطاقة</h2></div></div>
      <label className={s.field}><span>نص العرض</span>
        <input value={draft} dir="auto" aria-describedby="wallet-front-offer-help" placeholder="خصم ٢٠٪ على القهوة اليوم"
          onChange={event => { setDraft([...event.target.value].slice(0, 48).join("")); setMessage(""); setError(""); }} />
      </label>
      <p id="wallet-front-offer-help" className={s.hint}>يظهر العرض على بطاقات أبل وقوقل الجديدة والمحفوظة بحد أقصى ٤٨ حرفًا</p>
      <div className="flex flex-wrap gap-2">
        <button type="submit" className={s.primary} disabled={draft.trim() === saved || !draft.trim()}>حفظ العرض</button>
        {saved && <button type="button" className={s.secondary} onClick={() => void persist("")}>إزالة العرض</button>}
      </div>
      {message && <p role="status" className={s.success}>{message}</p>}
      {error && <p role="alert" className={s.error}>{error}</p>}
    </fieldset>
  </form>;
}
