"use client";

import { useEffect, useMemo, useState } from "react";
import { readPeriodSalesAction } from "@/app/actions/finance-period-sales";
import type { PeriodSales, PeriodSalesMethod } from "@/lib/finance/period-sales";
import css from "./finance-period-sales.module.css";

type Preset = "day" | "week" | "month" | "year" | "custom";
const PRESETS: [Preset, string][] = [["day", "اليوم"], ["week", "هذا الأسبوع"], ["month", "هذا الشهر"], ["year", "هذه السنة"], ["custom", "فترة محددة"]];
const METHODS: [PeriodSalesMethod, string][] = [["cash", "كاش"], ["card", "شبكة"], ["bank", "تحويل بنكي"], ["credit", "آجل"], ["other", "أخرى"]];
const SOURCES: Record<string, string> = { pos: "نقطة البيع", hospital_menu: "طلب مستشفى من المنيو", hospital_counter: "طلب مستشفى من الكاشير" };
const sourceName = (source: string) => SOURCES[source] ?? (source.startsWith("order:") ? source.slice(6) : source || "نقطة البيع");
// Western digits everywhere in the report (user's word of 2026-12-08)
const qty = new Intl.NumberFormat("en-US", { maximumFractionDigits: 3 });
const money = new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const when = (value: string) => new Intl.DateTimeFormat("ar-SA-u-nu-latn", { calendar: "gregory", timeZone: "Asia/Riyadh", dateStyle: "medium", timeStyle: "short" }).format(new Date(value));
const dateLabel = (value: string) => new Intl.DateTimeFormat("ar-SA-u-nu-latn", { calendar: "gregory", timeZone: "UTC", dateStyle: "medium" }).format(new Date(`${value}T00:00:00Z`));

/** Today in Riyadh as YYYY-MM-DD, and the start of each preset period (the Saudi week starts on Sunday) */
function riyadhToday() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Riyadh", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}
function presetRange(preset: Exclude<Preset, "custom">) {
  const today = riyadhToday();
  const date = new Date(`${today}T00:00:00Z`);
  if (preset === "week") date.setUTCDate(date.getUTCDate() - date.getUTCDay());
  if (preset === "month") date.setUTCDate(1);
  if (preset === "year") { date.setUTCMonth(0); date.setUTCDate(1); }
  return { from: preset === "day" ? today : date.toISOString().slice(0, 10), to: today };
}

export function FinancePeriodSales() {
  const [preset, setPreset] = useState<Preset>("day");
  const [range, setRange] = useState(() => presetRange("day"));
  const [custom, setCustom] = useState(() => presetRange("day"));
  const [offset, setOffset] = useState(0);
  const [attempt, setAttempt] = useState(0);
  const [search, setSearch] = useState("");
  const [state, setState] = useState<{ key: string; data?: PeriodSales; error?: string } | null>(null);
  const key = `${range.from}:${range.to}:${offset}:${attempt}`;
  useEffect(() => {
    let active = true;
    readPeriodSalesAction({ from: range.from, to: range.to, offset })
      .then(result => { if (active) setState({ key, ...(result.ok ? { data: result.data } : { error: result.message }) }); })
      .catch(() => { if (active) setState({ key, error: "تعذر تحميل التقرير أعد المحاولة" }); });
    return () => { active = false; };
  }, [range, offset, key]);
  const current = state?.key === key ? state : null;
  const data = current?.data ?? state?.data;
  const methods = METHODS.filter(([id]) => Math.abs(data?.methods[id] ?? 0) > 0.004);
  const sources = (data?.sources ?? []).map(row => row.source);
  const products = useMemo(() => {
    const term = search.trim().toLowerCase();
    return (data?.products ?? []).map((row, index) => ({ ...row, rank: index + 1 })).filter(row => !term || row.name.toLowerCase().includes(term));
  }, [data, search]);

  function choose(next: Preset) {
    setPreset(next); setOffset(0); setSearch("");
    if (next !== "custom") setRange(presetRange(next));
  }

  return <section className={css.page} dir="rtl" aria-labelledby="period-sales-title" aria-busy={!current}>
    <div className={css.head}>
      <div><h1 id="period-sales-title">تقارير الورديات</h1><p>{data ? (data.from === data.to ? dateLabel(data.from) : `من ${dateLabel(data.from)} حتى ${dateLabel(data.to)}`) : "مبيعات كل الورديات في الفترة التي تختارها"}</p></div>
      <div className={css.controls}>
        <div className={css.periods} role="group" aria-label="فترة التقرير">{PRESETS.map(([id, label]) => <button key={id} type="button" aria-pressed={preset === id} onClick={() => choose(id)}>{label}</button>)}</div>
        {preset === "custom" ? <form className={css.range} onSubmit={event => { event.preventDefault(); if (custom.from && custom.to && custom.to >= custom.from) { setOffset(0); setRange({ ...custom }); } }}>
          <label>من <input type="date" value={custom.from} max={custom.to || undefined} onChange={event => setCustom(value => ({ ...value, from: event.target.value }))} /></label>
          <label>إلى <input type="date" value={custom.to} min={custom.from || undefined} onChange={event => setCustom(value => ({ ...value, to: event.target.value }))} /></label>
          <div className={css.pager} style={{ padding: 0, border: 0 }}><button type="submit">عرض</button></div>
        </form> : null}
      </div>
    </div>

    {current?.error ? <div className={css.error} role="alert">{current.error}<button type="button" onClick={() => setAttempt(value => value + 1)}>إعادة المحاولة</button></div> : null}
    {!data ? <p className={css.empty} role="status">جار تحميل التقرير</p> : <>
      <div className={css.cards}>
        <div className={css.lead}>صافي المبيعات<strong>{money.format(data.totals.net)}<small>ر س</small></strong></div>
        <div>إجمالي المبيعات<strong>{money.format(data.totals.sales)}<small>ر س</small></strong></div>
        <div>المرتجعات<strong>{money.format(data.totals.returns)}<small>ر س</small></strong></div>
        {METHODS.filter(([id]) => id === "cash" || id === "card" || Math.abs(data.methods[id] ?? 0) > 0.004).map(([id, label]) => <div key={id}>{label}<strong>{money.format(data.methods[id] ?? 0)}<small>ر س</small></strong></div>)}
        <div>عدد الطلبات<strong>{qty.format(data.totals.orders)}</strong></div>
      </div>

      <div className={css.chips} aria-label="الطلبات حسب المصدر">{data.sources.length ? data.sources.map(row => <div key={row.source}><span>{sourceName(row.source)}</span><strong>{qty.format(row.orders)} طلب</strong><small>{money.format(row.amount)} ر س{row.refunds ? ` بعد ${qty.format(row.refunds)} مرتجع` : ""}</small></div>) : <div><span>لا توجد طلبات في هذه الفترة</span></div>}</div>

      <section className={css.panel} aria-labelledby="period-products-title">
        <div className={css.panelHead}><h2 id="period-products-title">المبيعات حسب الصنف</h2>{data.products.length ? <input type="search" value={search} maxLength={80} placeholder="ابحث عن صنف" aria-label="ابحث عن صنف" onChange={event => setSearch(event.target.value)} /> : null}</div>
        {!data.products.length ? <p className={css.empty}>لا توجد مبيعات في هذه الفترة</p> : <div className={css.wrap}><table className={css.table}>
          <thead>
            <tr><th rowSpan={2}>الصنف</th><th rowSpan={2}>المباع</th><th rowSpan={2}>المرتجع</th><th rowSpan={2}>الصافي</th><th rowSpan={2}>المبلغ</th>{methods.length ? <th className={css.group} colSpan={methods.length}>حسب وسيلة الدفع</th> : null}{sources.length ? <th className={css.group} colSpan={sources.length}>الكمية حسب المصدر</th> : null}</tr>
            <tr>{methods.map(([id, label]) => <th key={id}>{label}</th>)}{sources.map(source => <th key={source}>{sourceName(source)}</th>)}</tr>
          </thead>
          <tbody>
            {products.map(row => <tr key={row.key}>
              <td><span className={css.rank}>{row.rank}</span>{row.name}</td>
              <td className={css.num}>{qty.format(row.sold)}</td>
              <td className={`${css.num} ${row.returned > 0 ? css.returned : ""}`}>{row.returned > 0 ? qty.format(row.returned) : "—"}</td>
              <td className={css.num}>{qty.format(row.quantity)}</td>
              <td className={css.num}>{money.format(row.amount)}</td>
              {methods.map(([id]) => <td key={id} className={css.num}>{row.methods[id] ? money.format(row.methods[id]!) : "—"}</td>)}
              {sources.map(source => <td key={source} className={css.num}>{row.sources[source] ? qty.format(row.sources[source].quantity) : "—"}</td>)}
            </tr>)}
            {!products.length ? <tr><td colSpan={5 + methods.length + sources.length} className={css.empty}>لا يوجد صنف بهذا الاسم</td></tr> : null}
          </tbody>
        </table></div>}
        <p className={css.hint}>مبلغ الصنف شامل الضريبة بعد خصم المرتجعات والفاتورة المدفوعة بأكثر من وسيلة يوزع مبلغ أصنافها على وسائلها بنسبة مبالغها والجزء غير المدفوع يظهر في آجل{data.productCount > data.products.length ? ` يعرض أعلى ${qty.format(data.products.length)} صنف من ${qty.format(data.productCount)}` : ""}</p>
      </section>

      <section className={css.panel} aria-labelledby="period-orders-title">
        <div className={css.panelHead}><h2 id="period-orders-title">الطلبات في الفترة</h2><span className={css.badge}>{qty.format(data.orderCount)} مستند</span></div>
        {!data.orders.length ? <p className={css.empty}>لا توجد طلبات في هذه الفترة</p> : <div className={css.wrap}><table className={css.table}>
          <thead><tr><th>الرقم</th><th>الوقت</th><th>النوع</th><th>المصدر</th><th>وسيلة الدفع</th><th>المبلغ</th><th>الموظف</th><th>الوردية</th></tr></thead>
          <tbody>{data.orders.map(order => <tr key={order.id}>
            <td className={css.num}>#{order.number ?? "—"}</td>
            <td>{when(order.at)}</td>
            <td><span className={`${css.badge} ${order.kind === "refund" ? css.refund : ""}`}>{order.kind === "refund" ? "مرتجع" : "فاتورة"}</span></td>
            <td>{sourceName(order.source)}</td>
            <td>{METHODS.filter(([id]) => order.methods[id]).map(([id, label]) => Object.keys(order.methods).length > 1 ? `${label} ${money.format(order.methods[id]!)}` : label).join("، ") || "—"}</td>
            <td className={`${css.num} ${order.kind === "refund" ? css.returned : ""}`}>{order.kind === "refund" ? "-" : ""}{money.format(order.total)}</td>
            <td>{order.employee || "—"}</td>
            <td className={css.num}>{order.shift ? `#${order.shift}` : "—"}</td>
          </tr>)}</tbody>
        </table></div>}
        {data.orderCount > data.limit ? <div className={css.pager}><span>{qty.format(data.offset + 1)} – {qty.format(Math.min(data.offset + data.limit, data.orderCount))} من {qty.format(data.orderCount)}</span><div><button type="button" disabled={!current || data.offset === 0} onClick={() => setOffset(Math.max(0, data.offset - data.limit))}>السابق</button><button type="button" disabled={!current || data.offset + data.limit >= data.orderCount} onClick={() => setOffset(data.offset + data.limit)}>التالي</button></div></div> : null}
      </section>
    </>}
  </section>;
}
