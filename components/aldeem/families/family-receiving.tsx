"use client";

import { useEffect, useState } from "react";
import { PackagePlus, Search, Truck } from "lucide-react";
import { usePageCan } from "@/components/aldeem/people/page-capability";
import { readAldeemFamilyOptionsAction, readAldeemFamilyReceiptsAction } from "@/app/actions/aldeem-families";
import { FAMILY_MODES, familyDate, familyMoney, type FamilyOptions, type FamilyReceiptRow } from "@/lib/aldeem/families";
import { AldeemReportExport } from "@/components/aldeem/report-export";
import { FamilyWindow, ReceiveDialog } from "./family-dialogs";
import { CounterReceiptsPanel } from "./counter-receipt";
import p from "@/components/aldeem/people/people.module.css";
import t from "@/components/erp/hr/employee-register.module.css";
import s from "./families.module.css";

/** «استلام من أسرة منتجة» wherever the employee works, the cashier first: only with the receiving tick and «وارد» on a warehouse */
export function FamilyReceivingButton({ className }: { className?: string }) {
  const receiving = usePageCan("producer-receiving");
  const [options, setOptions] = useState<FamilyOptions | null>(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  if (!receiving.can("create")) return null;
  async function start() {
    setBusy(true); setMessage("");
    try {
      const result = await readAldeemFamilyOptionsAction();
      if (!result.ok) { setMessage(result.message); return; }
      if (!result.data.can.receive || !result.data.warehouses.some(w => w.receipt)) { setMessage("لا يوجد مستودع لك فيه حق الوارد"); return; }
      if (!result.data.families.length) { setMessage("لا توجد أسرة منتجة فعالة"); return; }
      setOptions(result.data);
    } catch { setMessage("تعذر الاتصال"); }
    finally { setBusy(false); }
  }
  return <>
    <button type="button" className={className ?? s.ghost} disabled={busy} onClick={() => void start()}><PackagePlus size={16} aria-hidden="true" />{busy ? "جار الفتح" : "استلام من أسرة منتجة"}</button>
    {message && <span role="status" className={s.muted}>{message}</span>}
    {options && <ReceiveDialog options={options} onClose={() => setOptions(null)} onDone={() => { setOptions(null); setMessage("تم الاستلام ودخلت الكميات المستودع"); }} />}
  </>;
}

/** «استلام منتجات الأسر»: the latest receipts across families and the receiving form */
export function AldeemFamilyReceiving() {
  const receiving = usePageCan("producer-receiving");
  const [options, setOptions] = useState<FamilyOptions | null>(null);
  const [rows, setRows] = useState<FamilyReceiptRow[] | null>(null);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [creating, setCreating] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  useEffect(() => {
    let live = true;
    Promise.all([readAldeemFamilyReceiptsAction(), readAldeemFamilyOptionsAction()]).then(([list, opts]) => {
      if (!live) return;
      if (list.ok) { setRows(list.data); setError(""); } else setError(list.message);
      if (opts.ok) setOptions(opts.data);
    }, () => { if (live) setError("تعذر الاتصال"); });
    return () => { live = false; };
  }, [version]);
  const canReceive = receiving.can("create") && !!options?.can.receive && !!options.warehouses.some(w => w.receipt);
  const term = query.trim();
  const visible = (rows ?? []).filter(row => !term || row.family.includes(term) || row.warehouse.includes(term) || String(row.number).includes(term));
  const total = visible.reduce((sum, row) => sum + row.total, 0);

  return <div className={p.page} dir="rtl">
    <header className={p.hero}>
      <div className={p.heroText}>
        <span className={p.eyebrow}><Truck size={16} aria-hidden="true" />الأسر المنتجة</span>
        <h1>استلام منتجات الأسر</h1>
        <p>استلام منتجات الأسر المنتجة إلى مستودعات الفروع بتكلفتها ويُقيد المبلغ في حساب الأسرة حتى تسويته</p>
      </div>
      {canReceive && <div className={p.heroActions}><button type="button" className={p.heroButton} onClick={() => setCreating(true)}><PackagePlus size={18} aria-hidden="true" />استلام جديد</button></div>}
    </header>
    <div className={`${s.toolbar} ${s.spread}`}>
      <label className={p.search}><Search size={18} aria-hidden="true" /><input type="search" value={query} placeholder="الأسرة أو المستودع أو رقم الاستلام" aria-label="بحث في الاستلامات" onChange={event => setQuery(event.target.value)} /></label>
      <AldeemReportExport end disabled={!visible.length} build={() => ({ title: "استلامات الأسر", filters: [term ? `البحث: ${term}` : null],
        columns: ["الرقم", { label: "التاريخ", kind: "datetime" }, "الأسرة", "المستودع", "الفرع", "طريقة التسوية", { label: "الأصناف", kind: "number" }, { label: "الإجمالي", kind: "money", total: true }, "بواسطة"],
        rows: visible.map(row => [row.number, row.at, row.family, row.warehouse, row.branch, FAMILY_MODES[row.mode], row.lines, Number(row.total), row.by]) })} />
    </div>
    {error && <div className={s.errorRow} role="alert"><span>{error}</span><button type="button" className={s.ghost} onClick={() => setVersion(value => value + 1)}>إعادة المحاولة</button></div>}
    <CounterReceiptsPanel options={options} onApproved={() => setVersion(value => value + 1)} />
    {!rows && !error ? <div className={p.skeleton} style={{ height: 220 }} role="status" aria-label="جار تحميل الاستلامات" aria-busy="true" />
      : visible.length ? <section className={t.records}>
        <header className={t.caption}><h2>آخر الاستلامات</h2><span>{visible.length.toLocaleString("ar-SA")}</span></header>
        <div className={t.tableWrap}><table className={t.registerTable}>
          <thead><tr><th>الرقم</th><th>التاريخ</th><th>الأسرة</th><th>المستودع</th><th>التسوية</th><th>الأصناف</th><th>الإجمالي</th><th>بواسطة</th></tr></thead>
          <tbody>{visible.map(row => <tr key={row.id} className={t.row} onClick={() => setOpenId(row.familyId)}>
            <td>#{row.number}</td><td className={s.muted}>{familyDate(row.at)}</td><td><strong>{row.family}</strong></td>
            <td>{row.warehouse}{row.branch ? <div className={s.muted}>{row.branch}</div> : null}</td><td>{FAMILY_MODES[row.mode]}</td>
            <td>{row.lines.toLocaleString("ar-SA")}</td><td className={s.money}>{familyMoney(row.total)}</td><td className={s.muted}>{row.by}</td>
          </tr>)}</tbody>
        </table></div>
        <footer className={t.pager}>إجمالي المعروض {familyMoney(total)} ر.س</footer>
      </section>
      : rows && <div className={p.empty}><span><Truck size={28} aria-hidden="true" /></span><h2>{rows.length ? "لا توجد نتائج مطابقة" : "لا توجد استلامات بعد"}</h2><p>{canReceive ? "سجل أول استلام من أسرة منتجة" : "تظهر هنا استلامات منتجات الأسر"}</p></div>}
    {creating && options && <ReceiveDialog options={options} onClose={() => setCreating(false)} onDone={() => { setCreating(false); setVersion(value => value + 1); }} />}
    {openId && <FamilyWindow id={openId} options={options} initialTab="receipts" onClose={() => setOpenId(null)} onChanged={() => setVersion(value => value + 1)} />}
  </div>;
}
