"use client";

import { CircleSlash, Clock3, MessageCircle } from "lucide-react";
import Link from "next/link";
import { useRef, useState } from "react";
import { requestSubscriptionCancellationAction } from "@/app/actions/subscription-cancellation";
import type { CancellationState } from "@/lib/data/subscription-cancellation";
import styles from "./moyasar-card-payment.module.css";

const WHATSAPP = { display: "0508333556", international: "966508333556" };
const money = new Intl.NumberFormat("ar-SA", { maximumFractionDigits: 2 });
const day = (value: string) => new Date(value).toLocaleString("ar-SA", { calendar: "gregory", timeZone: "Asia/Riyadh", dateStyle: "medium", timeStyle: "short" });

function whatsappLink(brandName: string, requestedAt: string | null) {
  const lines = ["طلب إلغاء اشتراك برندة", `البراند: ${brandName}`, requestedAt ? `وقت الطلب: ${day(requestedAt)}` : ""].filter(Boolean);
  return `https://wa.me/${WHATSAPP.international}?text=${encodeURIComponent(lines.join("\n"))}`;
}

// The owner's way out (user's word of 2026-12-08). Within 7 days of a payment the request is raised here and waits for
// the team's decision in «طلبات الإلغاء والاسترجاع»: approval returns the money to the same card. After 7 days the
// owner contacts the team on WhatsApp, and an administrator in maintenance may raise it on their behalf
export function CancelSubscriptionPanel({ state, brandName, maintenance = false }: { state: CancellationState | null; brandName: string; maintenance?: boolean }) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(state?.open ?? null);
  const [renewalStopped, setRenewalStopped] = useState(false);
  const [error, setError] = useState("");
  const lock = useRef(false);
  const eligible = Boolean(state?.eligible);
  const canRequest = !open && (eligible || maintenance);
  const last = open ? null : state?.last ?? null;

  async function submit() {
    if (lock.current) return;
    lock.current = true; setBusy(true); setError("");
    try {
      const result = await requestSubscriptionCancellationAction();
      if (!result.ok) { setError(result.message); return; }
      setOpen({ id: "", requestedAt: result.data.requestedAt, amount: result.data.amount, withinRefundWindow: result.data.withinRefundWindow });
      setRenewalStopped(result.data.renewalStopped);
    } catch { setError("تعذر الاتصال حاول مجددًا"); }
    finally { lock.current = false; setBusy(false); setConfirming(false); }
  }

  return <section className={styles.saved} aria-labelledby="cancel-subscription-title">
    <h2 id="cancel-subscription-title"><CircleSlash size={21} aria-hidden="true" />إلغاء الاشتراك واسترجاع المبلغ</h2>
    <p><strong>يُسترجع المبلغ إذا رُفع طلب الإلغاء خلال 7 أيام من تاريخ الدفع</strong> ويراجع فريق برندة الطلب وعند الموافقة يعود المبلغ إلى البطاقة نفسها <Link href="/refund" style={{ textDecoration: "underline" }}>سياسة الاسترجاع والإلغاء</Link></p>
    {open ? <div role="status" aria-live="polite" className={styles.cancelReceipt}>
      <p><strong><Clock3 size={16} aria-hidden="true" style={{ display: "inline", verticalAlign: "middle" }} /> طلب الإلغاء لدى فريق برندة منذ {day(open.requestedAt)}</strong></p>
      <p>{open.amount > 0 ? `المبلغ المطلوب استرجاعه ${money.format(open.amount)} ر.س ويصلك إلى البطاقة نفسها بعد الموافقة` : "سيراجع الفريق طلبك ويتواصل معك"}</p>
      {renewalStopped ? <p>أوقفنا التجديد التلقائي لبطاقتك المحفوظة</p> : null}
    </div> : last ? <div role="status" className={styles.cancelReceipt}>
      {last.status === "approved"
        ? <><p><strong>قُبل طلب الإلغاء {day(last.at)}</strong></p><p>{last.refundStatus === "manual" ? `يُعاد ${money.format(last.amount)} ر.س إلى حسابك البنكي بتحويل من فريق برندة` : `استرجعنا ${money.format(last.amount)} ر.س إلى بطاقتك وقد يستغرق ظهوره في حسابك أيامًا حسب البنك`}</p></>
        : <><p><strong>لم يُقبل طلب الإلغاء ويبقى اشتراكك ساريًا</strong></p>{last.note ? <p>{last.note}</p> : null}</>}
    </div> : null}
    {!open && !eligible ? <p>{maintenance ? "مضت 7 أيام على آخر دفعة يمكنك رفع الطلب نيابة عن العميل إذا طلبه عبر واتساب" : "لا توجد دفعة خلال آخر 7 أيام لطلب الإلغاء تواصل مع فريق برندة عبر واتساب"}</p> : null}
    {canRequest && eligible && state?.windowEndsAt ? <p>يمكنك طلب الإلغاء واسترجاع {money.format(state.amount)} ر.س حتى {day(state.windowEndsAt)}</p> : null}
    {error ? <p role="alert" className={styles.warn}>{error}</p> : null}
    <div className={styles.savedActions}>
      {canRequest && !confirming ? <button type="button" className={styles.danger} disabled={busy} onClick={() => setConfirming(true)}>{maintenance && !eligible ? "رفع طلب إلغاء نيابة عن العميل" : "طلب إلغاء الاشتراك واسترجاع المبلغ"}</button> : null}
      {canRequest && confirming ? <>
        <button type="button" className={styles.danger} disabled={busy} onClick={submit}>{busy ? "جارٍ الإرسال" : "تأكيد طلب الإلغاء"}</button>
        <button type="button" disabled={busy} onClick={() => setConfirming(false)}>تراجع</button>
      </> : null}
      <a href={whatsappLink(brandName, open?.requestedAt ?? null)} target="_blank" rel="noopener noreferrer" className={styles.savedLink}><MessageCircle size={17} aria-hidden="true" />التواصل مع الفريق عبر واتساب</a>
    </div>
  </section>;
}
