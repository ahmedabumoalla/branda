"use client";

import { useEffect, useRef, useState } from "react";
import { readPosPromotions, savePosPromotion } from "@/app/actions/aldeem-pos";
import type { PromotionSettings } from "@/lib/aldeem/pos-operations";
import { emptyPromoBook } from "@/lib/aldeem/promotions";
import { PromotionEditor } from "./promotion-editor";
import counterStyles from "./counter-definitions.module.css";

const emptySettings: PromotionSettings = { book: emptyPromoBook(), branches: [], counters: [], employees: [], products: [] };

export function AccountPromotionSettings({ section }: { section: string }) {
  const [settings, setSettings] = useState<PromotionSettings | null>(null);
  const [error, setError] = useState("");
  // The definitions open with the page
  const [retry, setRetry] = useState(1);
  const sequence = useRef(0);
  useEffect(() => {
    if (!retry) return;
    const token = ++sequence.current;
    setError("");
    readPosPromotions().then(result => {
      if (token !== sequence.current) return;
      if (result.ok) setSettings(result.data);
      else setError(result.message);
    }).catch(() => { if (token === sequence.current) setError("تعذر تحميل تعريفات الحساب"); });
    return () => { sequence.current++; };
  }, [retry]);
  return <>{error && <p role="alert" className={counterStyles.alert}>{error} <button type="button" onClick={() => setRetry(value => value + 1)}>إعادة المحاولة</button></p>}
    <PromotionEditor section={section} {...(settings ?? emptySettings)}
      loadChoices={settings ? undefined : () => setRetry(n => error ? n + 1 : n || 1)} loadingChoices={retry > 0 && !settings && !error} save={async change => {
    const result = await savePosPromotion(change);
    if (!result.ok) throw new Error(result.message);
    sequence.current++;
    setError("");
    setSettings(result.data);
  }} /></>;
}
