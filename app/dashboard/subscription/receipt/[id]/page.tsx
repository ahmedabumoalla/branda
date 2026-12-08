export const dynamic = "force-dynamic";
export const revalidate = 0;

import Link from "next/link";
import Image from "next/image";
import { getOwnerSubscriptionReceipt } from "@/lib/data/subscription-receipt";
import { formatSubscriptionDuration } from "@/lib/platform/subscription-durations";
import { providerLine } from "@/lib/marketing/legal-content";
import { PrintReceiptButton } from "./print-button";
import styles from "./receipt.module.css";

const money = new Intl.NumberFormat("ar-SA", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const day = (value: string | null) => value ? new Intl.DateTimeFormat("ar-SA-u-ca-gregory-nu-latn", { day: "numeric", month: "long", year: "numeric", timeZone: "Asia/Riyadh" }).format(new Date(value)) : "—";
const NETWORKS: Record<string, string> = { mada: "مدى", visa: "فيزا", master: "ماستركارد", mastercard: "ماستركارد", amex: "أمريكان إكسبريس" };

// The payment receipt, or the invoice (?doc=invoice), of a paid Branda subscription. Seller: Branda under the freelance
// certificate, by its number and issuer only. The page prints on its own (receipt.module.css)
export default async function SubscriptionReceiptPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ doc?: string | string[] }> }) {
  const [{ id }, query] = await Promise.all([params, searchParams]);
  const invoice = query.doc === "invoice";
  const receipt = await getOwnerSubscriptionReceipt(id).catch(() => null);
  if (!receipt) return <div dir="rtl" className={styles.missing}><p role="alert">{invoice ? "الفاتورة غير متاحة لهذا الطلب" : "الإيصال غير متاح لهذا الطلب"}</p><Link href="/dashboard/subscription">العودة إلى اشتراكك</Link></div>;
  const network = NETWORKS[receipt.cardNetwork.toLowerCase()] ?? receipt.cardNetwork;
  return <div dir="rtl" className={styles.page}>
    <div className={styles.actions}><Link href="/dashboard/subscription?records=documents">العودة إلى اشتراكك</Link><Link href={`/dashboard/subscription/receipt/${receipt.requestId}${invoice ? "" : "?doc=invoice"}`}>{invoice ? "عرض الإيصال" : "عرض الفاتورة"}</Link><PrintReceiptButton /></div>
    <article className={styles.receipt} aria-labelledby="receipt-title">
      <header className={styles.head}>
        <div><Image src="/brand/branda-logo-brown.png" alt="برندة" width={132} height={72} priority /></div>
        <div className={styles.title}><h1 id="receipt-title">{invoice ? "فاتورة" : "إيصال دفع"}</h1><p lang="en">{invoice ? "Invoice" : "Payment Receipt"}</p></div>
      </header>
      <dl className={styles.meta}>
        <div><dt>{invoice ? "رقم الفاتورة" : "رقم الإيصال"}</dt><dd dir="ltr">{invoice ? "INV-" : ""}{receipt.requestId.slice(0, 8).toUpperCase()}</dd></div>
        <div><dt>{invoice ? "تاريخ الإصدار" : "تاريخ الدفع"}</dt><dd>{day(receipt.paidAt)}</dd></div>
        <div><dt>الحالة</dt><dd className={styles.paid}>{invoice ? "مدفوعة" : "مدفوع"}</dd></div>
      </dl>
      <section className={styles.parties}>
        <div><h2>من</h2><strong>برندة</strong><p>{providerLine[0]}</p><p dir="ltr">support@barndaksa.com</p></div>
        <div><h2>إلى</h2><strong>{receipt.brandName}</strong></div>
      </section>
      <table className={styles.items}>
        <thead><tr><th scope="col">الوصف</th><th scope="col">المدة</th><th scope="col">المبلغ</th></tr></thead>
        <tbody>{receipt.items.map(item => <tr key={item.requestId}>
          <td>اشتراك {item.planName} في برندة{receipt.renewal ? " تجديد تلقائي" : ""}<small>{item.startsAt ? `من ${day(item.startsAt)} إلى ${day(item.endsAt)}` : ""}</small></td>
          <td>{formatSubscriptionDuration(item.durationMonths)}</td>
          <td>{money.format(item.amount)} ر.س</td>
        </tr>)}</tbody>
      </table>
      <div className={styles.total}><span>{invoice ? "الإجمالي" : "المبلغ المدفوع"}</span><strong>{money.format(receipt.amount)} ر.س</strong></div>
      <dl className={styles.payment}>
        <div><dt>طريقة الدفع</dt><dd>{receipt.bankTransfer ? "تحويل بنكي" : <>{network ? `بطاقة ${network}` : "بطاقة"}{receipt.lastFour ? <> تنتهي بـ <bdi dir="ltr">{receipt.lastFour}</bdi></> : null}</>}</dd></div>
        {receipt.paymentId ? <div><dt>رقم العملية لدى ميسر</dt><dd dir="ltr">{receipt.paymentId}</dd></div> : null}
        <div><dt>رقم الطلب</dt><dd dir="ltr">{receipt.requestId}</dd></div>
      </dl>
      <footer className={styles.foot}><p>شكرًا لاشتراكك في برندة</p><p>{invoice ? "فاتورة إلكترونية لا تحتاج إلى توقيع" : "إيصال إلكتروني لا يحتاج إلى توقيع"}</p></footer>
    </article>
  </div>;
}
