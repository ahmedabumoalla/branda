"use client";

import { useEffect, useState } from "react";
import { ArrowLeft } from "lucide-react";
import { readAldeemPointsTrailAction } from "@/app/actions/aldeem-customer-portal";
import type { AldeemPointsTrail } from "@/lib/aldeem/customer-portal";
import { AldeemReportExport } from "@/components/aldeem/report-export";
import { periodLabel } from "@/lib/export/aldeem-report";
import s from "@/components/aldeem/customer/customer-portal.module.css";

const num = (value: number | null | undefined) => (value ?? 0).toLocaleString("ar-SA", { maximumFractionDigits: 2 });
const day = (date: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Riyadh" }).format(date);

/** Points across branches for a period: earned and redeemed per branch, and where earned points were spent (first in first out) */
export function AldeemFranchisePointsTrail() {
  const [from, setFrom] = useState(() => day(new Date(Date.now() - 29 * 86_400_000)));
  const [to, setTo] = useState(() => day(new Date()));
  const [range, setRange] = useState(() => ({ from: day(new Date(Date.now() - 29 * 86_400_000)), to: day(new Date()) }));
  const [data, setData] = useState<AldeemPointsTrail | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let live = true;
    readAldeemPointsTrailAction(range.from, range.to).then(result => { if (live) { if (result.ok) { setData(result.data); setError(""); } else setError(result.message); } }, () => { if (live) setError("تعذر الاتصال"); });
    return () => { live = false; };
  }, [range]);

  return <section className={s.trail} dir="rtl" aria-labelledby="points-trail-title">
    <header className={s.trailHead}><h2 id="points-trail-title">مسار النقاط بين الفروع</h2><p>النقاط المكتسبة والمستبدلة في كل فرع خلال الفترة وأين استُبدلت</p></header>
    <form className={s.trailBar} onSubmit={event => { event.preventDefault(); if (!from || !to || from > to) { setError("اختر فترة صحيحة يبدأ تاريخها قبل نهايتها"); return; } setError(""); setData(null); setRange({ from, to }); }}>
      <label>من تاريخ<input type="date" value={from} max={to} onChange={event => setFrom(event.target.value)} /></label>
      <label>إلى تاريخ<input type="date" value={to} min={from} onChange={event => setTo(event.target.value)} /></label>
      <button type="submit">عرض</button>
      <AldeemReportExport disabled={!data?.branches.length && !data?.flows.length} build={() => data && { title: "مسار النقاط بين الفروع", fileName: `مسار-النقاط-${range.from}-${range.to}`, period: periodLabel(range.from, range.to),
        columns: ["الجدول", "الفرع أو فرع الاكتساب", "فرع الاستبدال", { label: "نقاط مكتسبة", kind: "quantity", total: true }, { label: "نقاط مستبدلة", kind: "quantity", total: true }, { label: "قيمة الاستبدال", kind: "money", total: true }, { label: "تعديلات ومرتجعات", kind: "quantity" }, { label: "عملاء", kind: "number" }, { label: "نقاط المسار", kind: "quantity" }],
        rows: [...data.branches.map(row => ["حركة الفروع", row.name, null, row.earned ?? 0, row.redeemed ?? 0, row.redeemedValue ?? 0, row.adjusted ?? 0, row.customers, null]),
          ...data.flows.map(row => ["مسار الاستبدال", row.fromName, row.toName, null, null, null, null, null, row.points])],
        notes: [`النقاط القائمة غير المستبدلة لدى كل العملاء ${num(data.outstanding)} نقطة`] }} />
    </form>
    {error && <p className={s.error} role="alert">{error}</p>}
    {!data ? !error && <div className={s.skeleton} role="status" aria-label="جار تحميل مسار النقاط" /> : <>
      <p className={s.trailNote}>النقاط القائمة غير المستبدلة لدى كل العملاء {num(data.outstanding)} نقطة</p>
      <div className={s.linesWrap}><table className={s.trailTable}>
        <thead><tr><th>الفرع</th><th>نقاط مكتسبة</th><th>نقاط مستبدلة</th><th>قيمة الاستبدال</th><th>تعديلات ومرتجعات</th><th>عملاء</th></tr></thead>
        <tbody>{data.branches.length ? data.branches.map(row => <tr key={row.branch ?? "none"}><td>{row.name}</td><td>{num(row.earned)}</td><td>{num(row.redeemed)}</td><td>{num(row.redeemedValue)} ر.س</td><td>{num(row.adjusted)}</td><td>{num(row.customers)}</td></tr>)
          : <tr><td colSpan={6}>لا توجد حركة نقاط في هذه الفترة</td></tr>}</tbody>
      </table></div>
      <div className={s.linesWrap}><table className={s.trailTable}>
        <thead><tr><th>اكتُسبت في</th><th>واستُبدلت في</th><th>النقاط</th></tr></thead>
        <tbody>{data.flows.length ? data.flows.map((row, index) => <tr key={index}><td colSpan={2}><span className={s.trailFlow}>{row.fromName}<ArrowLeft size={14} aria-label="إلى" />{row.toName}</span></td><td>{num(row.points)}</td></tr>)
          : <tr><td colSpan={3}>لا يوجد استبدال في هذه الفترة</td></tr>}</tbody>
      </table></div>
      <p className={s.trailNote}>كل استبدال يُطابق مع أقدم نقاط مكتسبة للعميل نفسه بنفس طريقة حساب الرصيد</p>
    </>}
  </section>;
}
