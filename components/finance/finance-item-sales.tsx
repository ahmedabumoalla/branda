"use client";

import { useEffect, useMemo, useState } from "react";
import { readItemSalesAction } from "@/app/actions/finance-shift-sessions";
import type { ItemSales, ItemSalesPeriod } from "@/lib/finance/item-sales";
import css from "./finance-item-sales.module.css";

const PERIODS: [ItemSalesPeriod, string][] = [["shift", "هذه الوردية"], ["day", "اليوم"], ["week", "هذا الأسبوع"], ["month", "هذا الشهر"], ["year", "هذه السنة"]];
// Western digits, as in the POS (user's word of 2026-12-08)
const quantity = new Intl.NumberFormat("en-US", { maximumFractionDigits: 3 });
const money = new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const day = (value: string) => new Intl.DateTimeFormat("ar-SA-u-nu-latn", { calendar: "gregory", timeZone: "Asia/Riyadh", dateStyle: "medium" }).format(new Date(value));

/** «مبيعات الأصناف»: how much of each item was sold in the shift or in a calendar period, from the sales and return documents */
export function FinanceItemSales({ shiftId, slug, refreshKey }: { shiftId: string; slug?: string; refreshKey: number }) {
  const [period, setPeriod] = useState<ItemSalesPeriod>("shift");
  const [attempt, setAttempt] = useState(0);
  const [search, setSearch] = useState("");
  const [state, setState] = useState<{ key: string; data?: ItemSales; error?: string } | null>(null);
  const key = `${shiftId}:${slug}:${period}:${refreshKey}:${attempt}`;
  useEffect(() => {
    let active = true;
    readItemSalesAction(shiftId, period, slug)
      .then(result => { if (active) setState({ key, ...(result.ok ? { data: result.data } : { error: result.message }) }); })
      .catch(() => { if (active) setState({ key, error: "تعذر تحميل مبيعات الأصناف أعد المحاولة" }); });
    return () => { active = false; };
  }, [shiftId, slug, period, key]);
  const current = state?.key === key ? state : null;
  const data = current?.data ?? (state?.data?.period === period ? state.data : undefined);
  const rows = useMemo(() => {
    const term = search.trim().toLowerCase();
    return (data?.items ?? []).map((row, index) => ({ ...row, rank: index + 1 })).filter(row => !term || row.name.toLowerCase().includes(term));
  }, [data, search]);
  const range = data ? (data.period === "shift" ? `من ${day(data.from)} حتى ${day(data.to)}` : day(data.from) === day(data.to) ? day(data.from) : `من ${day(data.from)} حتى ${day(data.to)}`) : "";

  return <section className={css.box} aria-labelledby="item-sales-title" aria-busy={!current}>
    <div className={css.head}>
      <div><h3 id="item-sales-title">مبيعات الأصناف</h3><p>{range || "الكمية والمبلغ لكل صنف بعد خصم المرتجعات"}</p></div>
      <div className={css.periods} role="group" aria-label="فترة مبيعات الأصناف">{PERIODS.map(([id, label]) => <button key={id} type="button" aria-pressed={period === id} disabled={!current && period === id} onClick={() => { setPeriod(id); setSearch(""); }}>{label}</button>)}</div>
    </div>
    {current?.error ? <div className={css.error} role="alert">{current.error}<button type="button" onClick={() => setAttempt(value => value + 1)}>إعادة المحاولة</button></div> : !data ? <p className={css.empty} role="status">جار تحميل مبيعات الأصناف</p> : <>
      <div className={css.cards}>
        <div>الأصناف المباعة<strong>{quantity.format(data.totals.items)}</strong></div>
        <div>إجمالي الكمية<strong>{quantity.format(data.totals.quantity)}</strong></div>
        <div>المبلغ<strong>{money.format(data.totals.total)}<small>ر س</small></strong></div>
        <div>فواتير البيع<strong>{quantity.format(data.totals.invoices)}</strong></div>
      </div>
      {!data.items.length ? <p className={css.empty}>لا توجد مبيعات في هذه الفترة</p> : <>
        <div className={css.tools}><input type="search" value={search} maxLength={80} placeholder="ابحث عن صنف" aria-label="ابحث عن صنف" onChange={event => setSearch(event.target.value)} /><span>مرتبة من الأكثر مبيعًا</span></div>
        <div className={css.wrap}><table className={css.table}><thead><tr><th>الصنف</th><th>الكمية المباعة</th><th>المرتجع</th><th>صافي الكمية</th><th>المبلغ</th><th>فواتير</th></tr></thead><tbody>
          {rows.map(row => <tr key={row.key}><td><span className={css.rank}>{row.rank}</span>{row.name}</td><td className={css.num}>{quantity.format(row.sold)}</td><td className={`${css.num} ${row.returned > 0 ? css.returned : ""}`}>{row.returned > 0 ? quantity.format(row.returned) : "—"}</td><td className={css.num}>{quantity.format(row.quantity)}</td><td className={css.num}>{money.format(row.total)} <small>ر س</small></td><td className={css.num}>{quantity.format(row.invoices)}</td></tr>)}
          {!rows.length ? <tr><td colSpan={6} className={css.empty}>لا يوجد صنف بهذا الاسم</td></tr> : null}
        </tbody></table></div>
      </>}
    </>}
  </section>;
}
