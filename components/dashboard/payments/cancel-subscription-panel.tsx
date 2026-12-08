"use client";

import { CircleSlash, MessageCircle } from "lucide-react";
import Link from "next/link";
import { useRef, useState } from "react";
import { requestSubscriptionCancellationAction } from "@/app/actions/subscription-cancellation";
import type { CancellationReceipt } from "@/lib/data/subscription-cancellation";
import styles from "./moyasar-card-payment.module.css";

const WHATSAPP = { display: "0508333556", international: "966508333556" };
const day = (value: string) => new Date(value).toLocaleString("ar-SA", { calendar: "gregory", timeZone: "Asia/Riyadh", dateStyle: "medium", timeStyle: "short" });

function whatsappLink(receipt: CancellationReceipt | null) {
  const lines = ["طلب إلغاء اشتراك برندة", receipt ? `البراند: ${receipt.brandName}` : "", receipt ? `وقت الطلب: ${day(receipt.requestedAt)}` : ""].filter(Boolean);
  return `https://wa.me/${WHATSAPP.international}?text=${encodeURIComponent(lines.join("\n"))}`;
}

// The owner's way out (user's word of 2026-12-08): the request is recorded on the platform and renewal stops, the
// refund goes through the team on WhatsApp, and the amount comes back within 7 days of the payment date
export function CancelSubscriptionPanel() {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [receipt, setReceipt] = useState<CancellationReceipt | null>(null);
  const [error, setError] = useState("");
  const lock = useRef(false);

  async function submit() {
    if (lock.current) return;
    lock.current = true; setBusy(true); setError("");
    try {
      const result = await requestSubscriptionCancellationAction();
      if (!result.ok) { setError(result.message); return; }
      setReceipt(result.data);
    } catch { setError("تعذر الاتصال حاول مجددًا"); }
    finally { lock.current = false; setBusy(false); setConfirming(false); }
  }

  return <section className={styles.saved} aria-labelledby="cancel-subscription-title">
    <h2 id="cancel-subscription-title"><CircleSlash size={21} aria-hidden="true" />إلغاء الاشتراك واسترجاع المبلغ</h2>
    <p>يمكنك طلب إلغاء اشتراكك في أي وقت من هنا أو عبر واتساب برندة <span dir="ltr" style={{ display: "inline" }}>{WHATSAPP.display}</span></p>
    <p><strong>يُسترجع المبلغ إذا رُفع طلب الإلغاء خلال 7 أيام من تاريخ الدفع</strong> وبعدها يوقف الإلغاء التجديد ويبقى اشتراكك ساريًا إلى نهاية مدته</p>
    <p>الإلغاء لا يعيد المبلغ تلقائيًا ولاسترجاعه تواصل مع فريق برندة عبر واتساب <Link href="/refund" style={{ textDecoration: "underline" }}>سياسة الاسترجاع والإلغاء</Link></p>
    {receipt ? <div role="status" aria-live="polite" className={styles.cancelReceipt}>
      <p><strong>سُجّل طلب الإلغاء {day(receipt.requestedAt)}</strong></p>
      <p>{receipt.withinRefundWindow ? "طلبك ضمن مدة الاسترجاع أرسله لفريق برندة عبر واتساب لإكمال استرجاع المبلغ" : receipt.lastPaidAt ? "مضى أكثر من 7 أيام على آخر دفعة فلا يُسترجع المبلغ ويبقى اشتراكك ساريًا إلى نهاية مدته" : "لا توجد دفعة مسجلة لهذا الحساب تواصل مع فريق برندة لأي استفسار"}</p>
      {receipt.renewalStopped ? <p>أوقفنا التجديد التلقائي لبطاقتك المحفوظة</p> : null}
    </div> : null}
    {error ? <p role="alert" className={styles.warn}>{error}</p> : null}
    <div className={styles.savedActions}>
      {!receipt && !confirming ? <button type="button" className={styles.danger} disabled={busy} onClick={() => setConfirming(true)}>طلب إلغاء الاشتراك</button> : null}
      {!receipt && confirming ? <>
        <button type="button" className={styles.danger} disabled={busy} onClick={submit}>{busy ? "جارٍ التسجيل" : "تأكيد طلب الإلغاء"}</button>
        <button type="button" disabled={busy} onClick={() => setConfirming(false)}>تراجع</button>
      </> : null}
      <a href={whatsappLink(receipt)} target="_blank" rel="noopener noreferrer" className={styles.savedLink}><MessageCircle size={17} aria-hidden="true" />التواصل مع الفريق عبر واتساب</a>
    </div>
  </section>;
}
