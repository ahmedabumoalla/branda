"use client";

import { Coins, FileText, Sparkles, Wallet } from "lucide-react";
import type { AldeemCustomerAccount } from "@/lib/aldeem/pos";
import s from "./aldeem-customer-account.module.css";
import { AldeemReportExport } from "@/components/aldeem/report-export";

// Latin digits like the sales and balances registers
const locale = "ar-SA-u-nu-latn";
const money = new Intl.NumberFormat(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format;
const count = new Intl.NumberFormat(locale, { maximumFractionDigits: 3 }).format;
const stamp = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short", calendar: "gregory", timeZone: "Asia/Riyadh" }).format;
const kindLabel = (kind: string) => kind === "sale" ? "فاتورة بيع" : kind === "refund" ? "مرتجع" : kind === "settlement" ? "سداد" : "مستند حساب";

/** A customer's statement: what they owe, their points and their latest documents and points movements */
export function AldeemCustomerAccountView({ account, exportable = false }: { account: AldeemCustomerAccount; exportable?: boolean }) {
  const { customer, points, documents, entries } = account;
  const balance = Number(customer.balance || 0);
  return <section className={s.account} dir="rtl" aria-label={`حساب العميل ${customer.name}`}>
    <header className={s.head}>
      <span className={s.initial} aria-hidden="true">{customer.name.slice(0, 1)}</span>
      <div><h3>{customer.name}</h3>{customer.phone && <p dir="ltr">{customer.phone}</p>}</div>
    </header>

    <div className={s.metrics}>
      <article data-tone={balance > 0 ? "gold" : "green"}><span aria-hidden="true"><Wallet size={18} /></span><div><small>{balance < 0 ? "رصيد مقدم للعميل" : "المبلغ المستحق"}</small><strong>{money(Math.abs(balance))}</strong><em>ريال</em></div></article>
      <article><span aria-hidden="true"><Sparkles size={18} /></span><div><small>رصيد النقاط</small><strong>{count(points.balance)}</strong><em>نقطة</em></div></article>
      <article><span aria-hidden="true"><Coins size={18} /></span><div><small>قيمة النقاط</small><strong>{money(points.balance * (points.pointValue ?? 0))}</strong><em>ريال</em></div></article>
    </div>

    <section className={s.block} aria-label="مستندات العميل">
      <h4><FileText size={17} aria-hidden="true" />آخر 50 مستندًا في حساب العميل{exportable && documents.length > 0 && <AldeemReportExport end build={() => ({ title: `كشف حساب العميل ${customer.name}`, fileName: `كشف-حساب-${customer.name}`,
        filters: [customer.phone ? `الجوال: ${customer.phone}` : null, "آخر 50 مستندًا في حساب العميل"],
        columns: ["المستند", "الرقم", { label: "التاريخ", kind: "datetime" }, { label: "الإجمالي", kind: "money", total: true }, { label: "المدفوع", kind: "money", total: true }, "الأصناف"],
        rows: documents.map(document => [kindLabel(document.kind), `#${document.display_number ?? document.number}`, document.created_at, Number(document.total), Number(document.paid), document.lines.map(line => `${line.name} × ${count(line.quantity)}`).join("، ") || null]),
        notes: [`${balance < 0 ? "رصيد مقدم للعميل" : "المبلغ المستحق"} ${money(Math.abs(balance))} ريال`, `رصيد النقاط ${count(points.balance)} نقطة`] })} />}</h4>
      {documents.length ? <div className={s.tableScroll} role="region" tabIndex={0} aria-label="جدول مستندات العميل"><table>
        <thead><tr><th scope="col">المستند</th><th scope="col">التاريخ</th><th scope="col" className={s.end}>الإجمالي</th><th scope="col" className={s.end}>المدفوع</th><th scope="col">الأصناف</th></tr></thead>
        <tbody>{documents.map(document => <tr key={document.id}>
          <td><strong>{kindLabel(document.kind)}</strong><small dir="ltr">#{document.display_number ?? document.number}</small></td>
          <td>{stamp(new Date(document.created_at))}</td>
          <td className={s.end}><strong>{money(document.total)}</strong></td>
          <td className={s.end}>{money(document.paid)}</td>
          <td className={s.lines}>{document.lines.length ? document.lines.map(line => `${line.name} × ${count(line.quantity)}`).join("، ") : "—"}</td>
        </tr>)}</tbody>
      </table></div> : <p className={s.empty}>لا توجد مستندات مسجلة لهذا العميل</p>}
    </section>

    <section className={s.block} aria-label="حركات النقاط">
      <h4><Sparkles size={17} aria-hidden="true" />حركات النقاط{exportable && entries.length > 0 && <AldeemReportExport end build={() => ({ title: `حركات نقاط العميل ${customer.name}`, fileName: `نقاط-${customer.name}`,
        columns: ["الحركة", { label: "التاريخ", kind: "datetime" }, { label: "النقاط", kind: "quantity", total: true }],
        rows: entries.map(entry => [entry.note || (entry.points > 0 ? "اكتساب نقاط" : "خصم نقاط"), entry.createdAt, Number(entry.points)]),
        notes: [`رصيد النقاط ${count(points.balance)} نقطة`] })} />}</h4>
      {entries.length ? <ul className={s.entries}>{entries.map(entry => <li key={entry.id}>
        <div><strong>{entry.note || (entry.points > 0 ? "اكتساب نقاط" : "خصم نقاط")}</strong><small>{stamp(new Date(entry.createdAt))}</small></div>
        <b dir="ltr" data-tone={entry.points > 0 ? "plus" : "minus"}>{entry.points > 0 ? "+" : ""}{count(entry.points)}</b>
      </li>)}</ul> : <p className={s.empty}>لا توجد حركات نقاط مسجلة</p>}
    </section>
  </section>;
}
