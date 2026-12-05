"use client";

import { useEffect, useState } from "react";
import { Boxes, Monitor, PackageSearch, TriangleAlert, Warehouse } from "lucide-react";
import { AldeemDialog } from "./dialog";
import { readAldeemBranchAssetsAction, readAldeemBranchStockAction } from "@/app/actions/aldeem-people";
import type { BranchAssets, BranchStockRow } from "@/lib/data/aldeem-people";
import { WAREHOUSE_KIND } from "@/lib/aldeem/transfers";
import { downloadAldeemSheet } from "@/lib/export/aldeem-sheet";
import { cachedAldeem, invalidateAldeem, peekAldeem } from "@/lib/aldeem/client-cache";
import s from "./people.module.css";
import t from "@/components/erp/hr/employee-register.module.css";
import a from "./branch-assets.module.css";

const count = (value: number) => value.toLocaleString("ar-SA");
const money = (value: number) => value.toLocaleString("ar-SA", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const qty = (value: number) => value.toLocaleString("ar-SA", { maximumFractionDigits: 3 });

/** The branch\'s warehouses with stock value and low items, and its points of sale with live shift and today\'s sales.
 *  A warehouse\'s items load only when it is opened */
export function BranchAssetsPanel({ branchId, branchName }: { branchId: string; branchName: string }) {
  const [data, setData] = useState<BranchAssets | null>(() => peekAldeem<BranchAssets>(`people:branch-assets:${branchId}`));
  const [error, setError] = useState("");
  const [open, setOpen] = useState<{ id: string; name: string } | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    cachedAldeem(`people:branch-assets:${branchId}`, () => readAldeemBranchAssetsAction(branchId)).then(result => { if (live) { if (result.ok) setData(result.data); else setError(result.message); } }, () => { if (live) setError("تعذر الاتصال"); });
    return () => { live = false; };
  }, [branchId, attempt]);
  if (error) return <p className={s.error} role="alert">{error}<button type="button" className={s.retry} onClick={() => { setError(""); invalidateAldeem(`people:branch-assets:${branchId}`); setAttempt(value => value + 1); }}>إعادة المحاولة</button></p>;
  if (!data) return <div className={s.skeleton} style={{ height: 150 }} role="status" aria-label="جار تحميل مستودعات الفرع" aria-busy="true" />;
  const value = data.warehouses.reduce((sum, row) => sum + row.value, 0);
  const sales = data.points.reduce((sum, row) => sum + row.todaySales, 0);
  return <div className={a.grid}>
    <section className={t.records} aria-labelledby="branch-warehouses">
      <header className={t.caption}><h2 id="branch-warehouses">مستودعات الفرع ومخزونه</h2><span>{count(data.warehouses.length)}</span></header>
      {data.warehouses.length ? <div className={a.cards}>{data.warehouses.map(row => <button key={row.id} type="button" className={a.card} onClick={() => setOpen({ id: row.id, name: row.name })}>
        <span className={a.icon} aria-hidden="true"><Warehouse size={20} /></span>
        <span className={a.body}><strong>{row.name}</strong><small>{WAREHOUSE_KIND[row.kind] ?? "مستودع"}{row.center ? ` · ${row.center}` : ""}{!row.linked ? " · مستخدم في نقطة بيع" : ""}</small>
          <span className={a.meta}><span>{count(row.items)} صنف</span><span>{money(row.value)} ر.س</span>{row.low > 0 && <span className={a.low}><TriangleAlert size={13} aria-hidden="true" />{count(row.low)} عند حد الطلب</span>}</span></span>
      </button>)}</div>
        : <p className={a.empty}>لا يوجد مستودع مرتبط بهذا الفرع، اربطه من إعدادات المستودع بحقل الفرع الذي يخدمه</p>}
      {data.warehouses.length > 0 && <footer className={a.foot}>إجمالي قيمة مخزون الفرع {money(value)} ر.س</footer>}
    </section>

    <section className={t.records} aria-labelledby="branch-points">
      <header className={t.caption}><h2 id="branch-points">نقاط البيع</h2><span>{count(data.points.length)}</span></header>
      {data.points.length ? <div className={t.tableWrap}><table className={t.registerTable} style={{ minWidth: 640 }}>
        <thead><tr><th>النقطة</th><th>الموظف المسؤول</th><th>المستودع</th><th>الوردية</th><th>مبيعات اليوم</th></tr></thead>
        <tbody>{data.points.map(row => <tr key={row.id}>
          <td><span className={a.point}><Monitor size={16} aria-hidden="true" /><strong>{row.name}</strong>{!row.enabled && <em>معطلة</em>}</span></td>
          <td>{row.employee}</td><td>{row.warehouse ?? "—"}</td>
          <td><span className={t.status} data-active={row.shiftOpen}>{row.shiftOpen ? "مفتوحة" : "مغلقة"}</span></td>
          <td className={a.num}>{money(row.todaySales)} ر.س · {count(row.todayInvoices)} فاتورة</td>
        </tr>)}</tbody>
      </table></div> : <p className={a.empty}>لا توجد نقاط بيع لهذا الفرع، أضفها من إدارة نقاط بيع الفروع</p>}
      {data.points.length > 0 && <footer className={a.foot}>مبيعات الفرع اليوم {money(sales)} ر.س</footer>}
    </section>

    {open && <StockWindow branchId={branchId} warehouse={open} branchName={branchName} onClose={() => setOpen(null)} />}
  </div>;
}

function StockWindow({ branchId, warehouse, branchName, onClose }: { branchId: string; warehouse: { id: string; name: string }; branchName: string; onClose: () => void }) {
  const [rows, setRows] = useState<BranchStockRow[] | null>(null);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  useEffect(() => {
    let live = true;
    readAldeemBranchStockAction(branchId, warehouse.id).then(result => { if (live) { if (result.ok) setRows(result.data); else setError(result.message); } }, () => { if (live) setError("تعذر الاتصال"); });
    return () => { live = false; };
  }, [branchId, warehouse.id]);
  const visible = (rows ?? []).filter(row => !query.trim() || row.name.includes(query.trim()) || row.sku?.includes(query.trim()));
  return <AldeemDialog open title={warehouse.name} subtitle={`مخزون ${branchName}`} icon={<Boxes size={20} />} size="lg" onClose={onClose}
    footer={rows && rows.length > 0 ? <div className={a.dialogFoot}><button type="button" className={s.secondary} onClick={() => void downloadAldeemSheet(`مخزون-${warehouse.name}`, "المخزون", ["الصنف", "الكود", "الوحدة", "الكمية", "القيمة", "الحد الأدنى"],
      rows.map(row => [row.name, row.sku, row.unit, row.quantity, row.value, row.minimum]))}>تصدير Excel</button></div> : undefined}>
    {error ? <p className={s.error} role="alert">{error}</p> : !rows ? <div className={s.skeleton} style={{ height: 200 }} role="status" aria-busy="true" />
      : rows.length ? <>
        <label className={a.search}><PackageSearch size={17} aria-hidden="true" /><input type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder="ابحث باسم الصنف أو الكود" aria-label="بحث في المخزون" /></label>
        <div className={a.tableWrap}><table className={a.table}><thead><tr><th>الصنف</th><th>الكمية</th><th>القيمة</th><th>الحد الأدنى</th></tr></thead>
          <tbody>{visible.map(row => <tr key={row.id} data-low={row.minimum !== null && row.minimum > 0 && row.quantity <= row.minimum}>
            <td><strong>{row.name}</strong>{row.sku && <small dir="ltr">{row.sku}</small>}</td><td>{qty(row.quantity)} {row.unit}</td><td>{money(row.value)}</td><td>{row.minimum ? qty(row.minimum) : "—"}</td></tr>)}</tbody></table></div>
      </> : <p className={a.empty}>لا يوجد رصيد في هذا المستودع</p>}
  </AldeemDialog>;
}
