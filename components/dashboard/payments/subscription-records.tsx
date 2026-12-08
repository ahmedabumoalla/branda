"use client";

import { FileText, ReceiptText } from "lucide-react";
import Link from "next/link";
import { useState, type ReactNode } from "react";
import type { BankSubscriptionRequest } from "@/lib/platform/subscription-bank";
import type { SubscriptionPaymentLogEntry } from "@/lib/data/subscription-receipt";
import { CARD_FAILURE_REASONS, cardBrandName, cardFailureCode } from "@/lib/platform/subscription-card";
import styles from "./subscription-records.module.css";

const money = new Intl.NumberFormat("ar-SA", { maximumFractionDigits: 2 });
const when = (value: string) => new Intl.DateTimeFormat("ar-SA-u-ca-gregory", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", timeZone: "Asia/Riyadh" }).format(new Date(value));
const day = (value: string) => new Intl.DateTimeFormat("ar-SA-u-ca-gregory", { day: "numeric", month: "long", year: "numeric", timeZone: "Asia/Riyadh" }).format(new Date(value));
const STATUS: Record<SubscriptionPaymentLogEntry["status"], string> = { paid: "ناجحة", failed: "فاشلة", refunded: "مستردة", refund_needed: "قيد الاسترداد" };
export type RecordsTab = "operations" | "documents" | "requests";

/** One paid subscription, or several plans paid together in one payment, with its receipt and invoice */
function paidDocuments(requests: BankSubscriptionRequest[]) {
  const paid = requests.filter(request => request.status === "approved" && request.amount > 0 && (request.paymentMethod === "card_moyasar" || request.paymentMethod === "bank_transfer"));
  const groups = new Map<string, BankSubscriptionRequest[]>();
  for (const request of [...paid].sort((a, b) => a.createdAt.localeCompare(b.createdAt) || (a.id < b.id ? -1 : 1))) {
    const key = request.checkoutGroup ?? request.id;
    groups.set(key, [...(groups.get(key) ?? []), request]);
  }
  return [...groups.values()].map(rows => ({
    id: rows[0].id, at: rows[0].createdAt, plans: rows.map(row => row.planName), card: rows[0].paymentMethod === "card_moyasar",
    amount: rows.reduce((sum, row) => sum + Math.round(row.amount * 100), 0) / 100,
  })).sort((a, b) => b.at.localeCompare(a.at));
}

/** «سجل العمليات» «الفواتير والإيصالات» «سجل الطلبات» in the owner's subscription page (owner's word of 2026-12-08) */
export function SubscriptionRecords({ log, requests, requestsTable, initialTab }: { log: SubscriptionPaymentLogEntry[]; requests: BankSubscriptionRequest[]; requestsTable: ReactNode; initialTab?: RecordsTab }) {
  const [tab, setTab] = useState<RecordsTab>(initialTab ?? "operations");
  const documents = paidDocuments(requests);
  // A paid subscription whose payment went back (an approved cancellation) keeps its documents, marked as refunded
  const refunded = new Set(log.filter(entry => entry.status === "refunded" && entry.requestId).map(entry => entry.requestId as string));
  const tabs: [RecordsTab, string][] = [["operations", "سجل العمليات"], ["documents", "الفواتير والإيصالات"], ["requests", "سجل الطلبات"]];
  return <section id="subscription-records" className={styles.records} aria-labelledby="records-title">
    <h2 id="records-title"><ReceiptText size={20} aria-hidden="true" />سجل اشتراكك</h2>
    <div className={styles.tabs} role="tablist" aria-label="سجل اشتراكك">{tabs.map(([id, label]) => <button key={id} type="button" role="tab" id={`records-tab-${id}`} aria-selected={tab === id} aria-controls={`records-panel-${id}`} onClick={() => setTab(id)}>{label}</button>)}</div>

    <div role="tabpanel" id="records-panel-operations" aria-labelledby="records-tab-operations" hidden={tab !== "operations"}>
      {log.length ? <ul className={styles.list}>{log.map(entry => <li key={entry.id}>
        <div className={styles.main}>
          <strong>{entry.plans.join(" و") || "اشتراك برندة"}{entry.kind === "renewal" ? <span className={styles.tag}>تجديد تلقائي</span> : null}</strong>
          <span>{when(entry.at)}{entry.lastFour ? <>، {cardBrandName(entry.brand)} <bdi dir="ltr">•••• {entry.lastFour}</bdi></> : null}</span>
          {entry.status === "failed" ? <small className={styles.reason}>{CARD_FAILURE_REASONS[cardFailureCode(entry.note)]}</small> : null}
          {entry.status === "refunded" ? <small>أعيد المبلغ إلى البطاقة</small> : null}
          {entry.status === "refund_needed" ? <small>جارٍ إعادة المبلغ إلى البطاقة</small> : null}
        </div>
        <div className={styles.side}>
          <strong>{money.format(entry.amount)} <small>ر.س</small></strong>
          <span className={styles.status} data-status={entry.status}>{STATUS[entry.status] ?? entry.status}</span>
          {entry.status === "paid" && entry.requestId ? <Link href={`/dashboard/subscription/receipt/${entry.requestId}`}>الإيصال</Link> : null}
        </div>
      </li>)}</ul> : <p className={styles.empty}>ستظهر هنا كل عملية دفع بالبطاقة الناجحة والفاشلة والمستردة</p>}
    </div>

    <div role="tabpanel" id="records-panel-documents" aria-labelledby="records-tab-documents" hidden={tab !== "documents"}>
      {documents.length ? <ul className={styles.list}>{documents.map(doc => <li key={doc.id}>
        <div className={styles.main}>
          <strong>{doc.plans.join(" و")}{refunded.has(doc.id) ? <span className={styles.tag}>مستردة</span> : null}</strong>
          <span>{day(doc.at)}، {doc.card ? "دفع بالبطاقة" : "تحويل بنكي"}، رقم <bdi dir="ltr">{doc.id.slice(0, 8).toUpperCase()}</bdi></span>
        </div>
        <div className={styles.side}>
          <strong>{money.format(doc.amount)} <small>ر.س</small></strong>
          <div className={styles.docLinks}>
            <Link href={`/dashboard/subscription/receipt/${doc.id}`}><ReceiptText size={15} aria-hidden="true" />إيصال الدفع</Link>
            <Link href={`/dashboard/subscription/receipt/${doc.id}?doc=invoice`}><FileText size={15} aria-hidden="true" />الفاتورة</Link>
          </div>
        </div>
      </li>)}</ul> : <p className={styles.empty}>تظهر هنا فاتورة وإيصال كل اشتراك مدفوع</p>}
    </div>

    <div role="tabpanel" id="records-panel-requests" aria-labelledby="records-tab-requests" hidden={tab !== "requests"}>{requestsTable}</div>
  </section>;
}
