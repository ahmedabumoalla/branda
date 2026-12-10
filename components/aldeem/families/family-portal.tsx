"use client";

import Image from "next/image";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { HandCoins, LogOut, Package, PackageMinus, ReceiptText, ScrollText, ShoppingBag, Truck } from "lucide-react";
import { readAldeemFamilyPortalAction, signOutAldeemFamilyAction } from "@/app/actions/aldeem-families";
import { FAMILY_MODES, SETTLEMENT_STATUS, familyDate, familyMoney, familyQty, type FamilyPortal } from "@/lib/aldeem/families";
import { AldeemReportExport } from "@/components/aldeem/report-export";
import { periodLabel, type AldeemReport } from "@/lib/export/aldeem-report";
import c from "@/components/aldeem/customer/customer-portal.module.css";
import s from "./families.module.css";

type Tab = "supplies" | "sales" | "products" | "returns" | "settlements" | "statement";

/** The family's own page: what Aldeem owes, supplies to each branch, sales per branch and period, returns, settlements, statement */
export function AldeemFamilyPortal({ portal: initial }: { portal: FamilyPortal }) {
  const router = useRouter();
  const [portal, setPortal] = useState(initial);
  const [tab, setTab] = useState<Tab>("supplies");
  const [period, setPeriod] = useState({ from: initial.from, to: initial.to });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const sold = portal.sales.reduce((sum, row) => sum + row.value, 0);
  const paid = portal.settlements.filter(row => row.status === "paid").reduce((sum, row) => sum + row.amount, 0);

  async function applyPeriod() {
    if (!period.from || !period.to) { setError("اختاري تاريخ البداية والنهاية"); return; }
    if (period.from > period.to) { setError("تاريخ البداية بعد تاريخ النهاية"); return; }
    setBusy(true); setError("");
    try {
      const result = await readAldeemFamilyPortalAction(period.from, period.to);
      if (result.ok) setPortal(result.data); else setError(result.message);
    } catch { setError("تعذر الاتصال حاولي مجددًا"); }
    finally { setBusy(false); }
  }
  const [leaving, setLeaving] = useState(false);
  async function signOut() {
    setLeaving(true);
    await signOutAldeemFamilyAction().catch(() => undefined);
    router.replace("/aldeem/family/login"); router.refresh();
  }
  // The tab on screen as the family's own report, from the page already read for her
  function report(): AldeemReport | null {
    const who = portal.name;
    if (tab === "supplies") return { title: `توريدات ${who} للديم`, columns: ["التوريد", { label: "التاريخ", kind: "datetime" }, "الفرع", "المستودع", "المنتج", { label: "الكمية", kind: "quantity" }, "الوحدة", { label: "سعر الوحدة", kind: "money" }, { label: "القيمة", kind: "money", total: true }],
      rows: portal.receipts.flatMap(receipt => (receipt.lines ?? []).map(line => [`#${receipt.number}`, receipt.at, receipt.branch || null, receipt.warehouse, line.name, Number(line.quantity), line.unit, Number(line.cost), Number(line.value)])) };
    if (tab === "sales") return { title: `مبيعات منتجات ${who}`, period: periodLabel(portal.from, portal.to), columns: ["الفرع", "المنتج", { label: "الكمية المباعة", kind: "quantity", total: true }, { label: "قيمة البيع قبل الضريبة", kind: "money", total: true }],
      rows: portal.sales.map(row => [row.branch, row.item, Number(row.quantity), Number(row.value)]) };
    if (tab === "products") return { title: `منتجات ${who}`, columns: ["المنتج", "الوحدة", { label: "المورد للفروع", kind: "quantity", total: true }, { label: "المرتجع", kind: "quantity", total: true }, { label: "المباع", kind: "quantity", total: true }, "المتبقي في الفروع"],
      rows: portal.items.map(item => [item.name, item.unit, Number(item.received), Number(item.returned), Number(item.sold), item.stock.map(row => `${row.warehouse} ${familyQty(row.quantity)}`).join(" · ") || null]) };
    if (tab === "returns") return { title: `مرتجعات ${who}`, columns: ["المرتجع", { label: "التاريخ", kind: "datetime" }, "المستودع", "السبب", "المنتج", { label: "الكمية", kind: "quantity" }, { label: "القيمة", kind: "money", total: true }],
      rows: portal.returns.flatMap(row => (row.lines ?? []).map(line => [`#${row.number}`, row.at, row.warehouse, row.reason, line.name, Number(line.quantity), Number(line.value)])) };
    if (tab === "settlements") return { title: `تسويات ${who}`, columns: ["الرقم", { label: "المبلغ", kind: "money", total: true }, "الحالة", { label: "تاريخ الاعتماد", kind: "datetime" }, { label: "تاريخ السداد", kind: "datetime" }],
      rows: portal.settlements.map(row => [`#${row.number}`, Number(row.amount), SETTLEMENT_STATUS[row.status].label, row.approvedAt, row.paidAt ?? null]) };
    return { title: `كشف حساب ${who} لدى الديم`, columns: [{ label: "التاريخ", kind: "datetime" }, "البيان", { label: "لك", kind: "money", total: true }, { label: "عليك أو مسدد", kind: "money", total: true }, { label: "الرصيد لك", kind: "money" }],
      rows: portal.statement.map(row => [row.at, row.note || `مستند ${row.number}`, Number(row.credit) || 0, Number(row.debit) || 0, Number(row.balance)]), notes: [`المستحق لك ${familyMoney(portal.owed)} ر.س`] };
  }
  const reportRows = tab === "supplies" ? portal.receipts.length : tab === "sales" ? portal.sales.length : tab === "products" ? portal.items.length : tab === "returns" ? portal.returns.length : tab === "settlements" ? portal.settlements.length : portal.statement.length;
  const tabs: [Tab, string, typeof Truck][] = [["supplies", "توريدي للفروع", Truck], ["sales", "مبيعاتي", ShoppingBag], ["products", "منتجاتي", Package],
    ["returns", "المرتجعات", PackageMinus], ["settlements", "التسويات", HandCoins], ["statement", "كشف الحساب", ScrollText]];

  return <main className={c.page} dir="rtl">
    <header className={c.top}>
      <div className={c.bar}>
        <div className={c.logo}><Image src="/aldeem/logo.webp" alt={portal.brand.name} width={389} height={73} priority /></div>
        <button type="button" className={c.signOut} disabled={leaving} onClick={() => void signOut()}><LogOut size={16} aria-hidden="true" />{leaving ? "جار الخروج" : "تسجيل الخروج"}</button>
      </div>
      <div className={c.greeting}>
        <small>صفحة الأسر المنتجة</small>
        <h1>أهلًا {portal.profile.ownerName || portal.name}</h1>
        <p>{portal.name} · {FAMILY_MODES[portal.profile.defaultMode ?? "after_sale"]}</p>
      </div>
    </header>

    <div className={c.body}>
      <section className={c.wallet} aria-label="حسابك لدى الديم">
        <div className={c.balance}>
          <small>المستحق لك لدى الديم</small>
          <strong>{familyMoney(portal.owed ?? 0)}</strong>
          <span>{(portal.approvedUnpaid ?? 0) > 0 ? `منها ${familyMoney(portal.approvedUnpaid ?? 0)} ر.س معتمدة بانتظار السداد` : "ريال سعودي"}</span>
        </div>
        <div className={c.figures}>
          <div className={c.figure}><small>توريدات</small><strong>{portal.receipts.length.toLocaleString("ar-SA")}</strong></div>
          <div className={c.figure}><small>مبيعات الفترة</small><strong>{familyMoney(sold)}</strong></div>
          <div className={c.figure}><small>المسدد لك</small><strong>{familyMoney(paid)}</strong></div>
          <div className={c.figure}><small>منتجاتي</small><strong>{portal.items.length.toLocaleString("ar-SA")}</strong></div>
        </div>
      </section>

      <nav className={c.tabs} role="tablist" aria-label="أقسام صفحتك">{tabs.map(([value, label, Icon]) =>
        <button key={value} type="button" role="tab" aria-selected={tab === value} onClick={() => setTab(value)}><Icon size={16} aria-hidden="true" />{label}</button>)}</nav>
      {error && <p className={c.error} role="alert">{error}</p>}
      {reportRows > 0 && <AldeemReportExport end build={report} />}

      {tab === "supplies" && (portal.receipts.length ? <section className={c.panel} aria-label="توريدي للفروع">{portal.receipts.map(receipt => <div key={receipt.id} className={s.doc}>
        <div className={s.docHead}><strong>توريد رقم {receipt.number} · {familyDate(receipt.at)}</strong><span className={s.money}>{familyMoney(receipt.total)} ر.س</span></div>
        <span className={s.muted}>{receipt.branch ? `${receipt.branch} · ` : ""}{receipt.warehouse} · استلمه {receipt.by} · {FAMILY_MODES[receipt.mode]}</span>
        <div className={s.linesWrap}><table className={s.lines}><thead><tr><th>المنتج</th><th>الكمية</th><th>سعر الوحدة</th><th>القيمة</th></tr></thead>
          <tbody>{(receipt.lines ?? []).map(line => <tr key={line.item}><td>{line.name}</td><td>{familyQty(line.quantity)} {line.unit}</td><td className={s.money}>{familyMoney(line.cost)}</td><td className={s.money}>{familyMoney(line.value)}</td></tr>)}</tbody></table></div>
      </div>)}</section> : <div className={`${c.panel} ${c.empty}`}><Truck size={30} aria-hidden="true" /><strong>لا توجد توريدات بعد</strong><span>يظهر هنا كل ما تستلمه فروع الديم منك</span></div>)}

      {tab === "sales" && <section className={c.panel} aria-label="مبيعاتي">
        <div className={s.toolbar}>
          <label className={s.field}>من<input type="date" value={period.from} max={period.to} onChange={event => setPeriod({ ...period, from: event.target.value })} /></label>
          <label className={s.field}>إلى<input type="date" value={period.to} min={period.from} onChange={event => setPeriod({ ...period, to: event.target.value })} /></label>
          <button type="button" className={s.ghost} disabled={busy} onClick={() => void applyPeriod()}>{busy ? "جار التحميل" : "عرض"}</button>
        </div>
        {portal.sales.length ? <div className={s.linesWrap}><table className={s.lines}><thead><tr><th>الفرع</th><th>المنتج</th><th>الكمية المباعة</th><th>قيمة البيع قبل الضريبة</th></tr></thead>
          <tbody>{portal.sales.map((row, index) => <tr key={index}><td>{row.branch}</td><td>{row.item}</td><td>{familyQty(row.quantity)}</td><td className={s.money}>{familyMoney(row.value)}</td></tr>)}</tbody></table></div>
          : <p className={s.muted}>لا توجد مبيعات لمنتجاتك في هذه الفترة</p>}
      </section>}

      {tab === "products" && (portal.items.length ? <section className={c.panel} aria-label="منتجاتي"><div className={s.linesWrap}><table className={s.lines}>
        <thead><tr><th>المنتج</th><th>المورد للفروع</th><th>المرتجع</th><th>المباع</th><th>المتبقي في الفروع</th></tr></thead>
        <tbody>{portal.items.map(item => <tr key={item.id}><td><strong>{item.name}</strong><div className={s.muted}>{[item.flavor, item.unit].filter(Boolean).join(" · ")}</div></td>
          <td>{familyQty(item.received)}</td><td>{familyQty(item.returned)}</td><td>{familyQty(item.sold)}</td>
          <td className={s.muted}>{item.stock.length ? item.stock.map(row => `${row.warehouse} ${familyQty(row.quantity)}`).join(" · ") : "—"}</td></tr>)}</tbody></table></div></section>
        : <div className={`${c.panel} ${c.empty}`}><Package size={30} aria-hidden="true" /><strong>لا توجد منتجات مسجلة لك بعد</strong><span>يسجل فريق الديم منتجاتك قبل أول توريد</span></div>)}

      {tab === "returns" && (portal.returns.length ? <section className={c.panel} aria-label="المرتجعات">{portal.returns.map(row => <div key={row.id} className={s.doc}>
        <div className={s.docHead}><strong>مرتجع رقم {row.number} · {familyDate(row.at)}</strong><span className={s.money}>{familyMoney(row.total)} ر.س</span></div>
        <span className={s.muted}>{row.warehouse} · السبب {row.reason}</span>
        <div className={s.linesWrap}><table className={s.lines}><thead><tr><th>المنتج</th><th>الكمية</th><th>القيمة</th></tr></thead>
          <tbody>{(row.lines ?? []).map(line => <tr key={line.item}><td>{line.name}</td><td>{familyQty(line.quantity)} {line.unit}</td><td className={s.money}>{familyMoney(line.value)}</td></tr>)}</tbody></table></div>
      </div>)}</section> : <div className={`${c.panel} ${c.empty}`}><PackageMinus size={30} aria-hidden="true" /><strong>لا توجد مرتجعات</strong><span>يظهر هنا ما يُعاد إليك من منتجات بسببه</span></div>)}

      {tab === "settlements" && (portal.settlements.length ? <section className={c.panel} aria-label="التسويات"><div className={s.linesWrap}><table className={s.lines}>
        <thead><tr><th>الرقم</th><th>المبلغ</th><th>الحالة</th><th>تاريخ الاعتماد</th><th>تاريخ السداد</th></tr></thead>
        <tbody>{portal.settlements.map(row => <tr key={row.id}><td>#{row.number}</td><td className={s.money}>{familyMoney(row.amount)}</td>
          <td><span className={s.state} data-tone={SETTLEMENT_STATUS[row.status].tone}>{SETTLEMENT_STATUS[row.status].label}</span></td>
          <td className={s.muted}>{familyDate(row.approvedAt)}</td><td className={s.muted}>{familyDate(row.paidAt)}</td></tr>)}</tbody></table></div></section>
        : <div className={`${c.panel} ${c.empty}`}><HandCoins size={30} aria-hidden="true" /><strong>لا توجد تسويات بعد</strong><span>تظهر هنا المبالغ المعتمدة لك والمسددة</span></div>)}

      {tab === "statement" && (portal.statement.length ? <section className={c.panel} aria-label="كشف الحساب"><div className={s.linesWrap}><table className={s.lines}>
        <thead><tr><th>التاريخ</th><th>البيان</th><th>لك</th><th>عليك أو مسدد</th><th>الرصيد لك</th></tr></thead>
        <tbody>{portal.statement.map((row, index) => <tr key={index}><td className={s.muted}>{familyDate(row.at)}</td><td>{row.note || `مستند ${row.number}`}</td>
          <td className={s.money}>{row.credit ? familyMoney(row.credit) : "—"}</td><td className={s.money}>{row.debit ? familyMoney(row.debit) : "—"}</td>
          <td className={`${s.money} ${s.owed}`}>{familyMoney(row.balance)}</td></tr>)}</tbody></table></div></section>
        : <div className={`${c.panel} ${c.empty}`}><ReceiptText size={30} aria-hidden="true" /><strong>لا توجد حركات بعد</strong><span>يظهر هنا كل توريد ومرتجع وسداد بالترتيب</span></div>)}
    </div>
  </main>;
}
