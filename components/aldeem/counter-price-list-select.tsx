"use client";

import { useEffect, useState } from "react";
import { getAldeemCounterPriceLists } from "@/app/actions/aldeem-pos";
import { CounterHelp } from "./counter-help";
import s from "./counter-definitions.module.css";

type List = { id: string; name: string };
type Catalog = { enabled: boolean; lists: List[] };
const demoCatalog: Catalog = {
  enabled: true,
  lists: [{ id: "demo-retail", name: "التجزئة" }, { id: "demo-wholesale", name: "الجملة" }],
};

export function CounterPriceListSelect({ demo, id, savedName, onSelect }: {
  demo: boolean; id: string; savedName: string; onSelect: (id: string, name: string) => void;
}) {
  const [accountCatalog, setAccountCatalog] = useState<Catalog | null>(null);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (demo || !attempt) return;
    let active = true;
    async function load() {
      const result = await getAldeemCounterPriceLists();
      if (!active) return;
      if (result.ok) setAccountCatalog(result.data);
      else setError(result.message);
    }
    void load().catch(() => { if (active) setError("تعذر تحميل قوائم الأسعار"); });
    return () => { active = false; };
  }, [demo, attempt]);

  const catalog = demo ? demoCatalog : accountCatalog;
  const options = catalog?.enabled ? catalog.lists : [];
  const previous = Boolean(id || savedName) && !options.some(list => list.id === id);
  const hint = !catalog ? error || "" : !catalog.enabled ? "قوائم الأسعار غير مفعّلة في إعدادات الفواتير" : options.length === 0 ? "لا توجد قوائم أسعار نشطة" : "";

  return <div className={s.field}>
    <CounterHelp setting="priceListId" label="قائمة الأسعار الافتراضية"><label htmlFor="counter-default-price-list">قائمة الأسعار الافتراضية</label></CounterHelp>
    <select id="counter-default-price-list" value={previous ? "previous" : id}
      onFocus={() => setAttempt(n => n || 1)} disabled={!!catalog && !options.length && !previous} aria-describedby={hint ? "counter-price-list-status" : undefined}
      onChange={event => {
        if (!catalog) return;
        const list = options.find(item => item.id === event.target.value);
        onSelect(list?.id ?? "", list?.name ?? "");
      }}>
      <option value="">بدون قائمة افتراضية</option>
      {previous && <option value="previous" disabled>{savedName || id} (اختيار سابق)</option>}
      {options.map(list => <option key={list.id} value={list.id}>{list.name}</option>)}
    </select>
    {hint && <small id="counter-price-list-status" role="status">{hint}</small>}
    {error && <button type="button" onClick={() => { setError(""); setAttempt(value => value + 1); }}>إعادة تحميل القوائم</button>}
  </div>;
}
