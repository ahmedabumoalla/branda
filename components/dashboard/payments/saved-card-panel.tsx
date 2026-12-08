"use client";

import { CreditCard } from "lucide-react";
import { useRef, useState } from "react";
import { removeSavedCardAction, setCardAutoRenewAction } from "@/app/actions/subscription";
import { formatSubscriptionDuration } from "@/lib/platform/subscription-durations";
import { cardBrandName, type SubscriptionCardState } from "@/lib/platform/subscription-card";
import styles from "./moyasar-card-payment.module.css";

const money = new Intl.NumberFormat("ar-SA", { maximumFractionDigits: 2 });
const day = (value: string) => new Date(value).toLocaleDateString("ar-SA", { calendar: "gregory", timeZone: "Asia/Riyadh" });

// The owner's saved card: what it renews, when, for how much, and the two ways out (stop renewing, remove the card).
export function SavedCardPanel({ state, onChange }: { state: SubscriptionCardState; onChange: (next: SubscriptionCardState | null) => void }) {
  const [busy, setBusy] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [note, setNote] = useState<{ text: string; error: boolean } | null>(null);
  const lock = useRef(false);
  const card = state.card;
  if (!card) return null;

  async function run(action: () => ReturnType<typeof setCardAutoRenewAction>, done: string) {
    if (lock.current) return;
    lock.current = true; setBusy(true); setNote(null);
    try {
      const result = await action();
      if (!result.ok) { setNote({ text: result.message, error: true }); return; }
      onChange(result.data);
      setNote({ text: done, error: false });
    } catch { setNote({ text: "تعذر الاتصال حاول مجددًا", error: true }); }
    finally { lock.current = false; setBusy(false); setConfirmRemove(false); }
  }

  return <section className={styles.saved} aria-labelledby="saved-card-title">
    <h2 id="saved-card-title"><CreditCard size={21} aria-hidden="true" />البطاقة المحفوظة والتجديد التلقائي</h2>
    <div className={styles.savedRow}>
      <div><strong>{cardBrandName(card.brand)} <span dir="ltr" style={{ display: "inline" }}>•••• {card.lastFour}</span></strong>
        {card.expMonth && card.expYear ? <span>تنتهي البطاقة <span dir="ltr" style={{ display: "inline" }}>{String(card.expMonth).padStart(2, "0")}/{card.expYear}</span></span> : null}</div>
      <span className={styles.savedState} data-off={!card.autoRenew}>{card.autoRenew ? "التجديد التلقائي يعمل" : "التجديد التلقائي متوقف"}</span>
    </div>
    {card.autoRenew && state.renewals.length ? <ul className={styles.savedList}>{state.renewals.map(item => <li key={item.subscriptionId}>
      <span>{item.planName} يتجدد {day(item.expiresAt)}</span><strong>{money.format(item.amount)} ر.س كل {formatSubscriptionDuration(item.durationMonths)}</strong>
    </li>)}</ul> : null}
    {card.autoRenew && state.renewals.length > 1 ? <p>تتجدد باقاتك معًا بخصم واحد من البطاقة بقيمة {money.format(state.renewals.reduce((sum, item) => sum + Math.round(item.amount * 100), 0) / 100)} ر.س</p> : null}
    {card.autoRenew && !state.renewals.length ? <p>لا توجد باقة مدفوعة بهذه البطاقة حاليًا ولن يُخصم منها شيء</p> : null}
    {!card.autoRenew ? <p>لن يُخصم من البطاقة أي مبلغ ويبقى اشتراكك ساريًا إلى نهاية مدته</p> : null}
    {card.autoRenew && card.failureCount > 0 ? <p className={styles.warn} role="alert">تعذر خصم آخر تجديد من البطاقة تأكد من رصيدها أو ادفع من هذه الصفحة ببطاقة أخرى</p> : null}
    {note ? <p className={note.error ? styles.warn : undefined} role={note.error ? "alert" : "status"}>{note.text}</p> : null}
    <div className={styles.savedActions}>
      {card.autoRenew
        ? <button type="button" disabled={busy} onClick={() => run(() => setCardAutoRenewAction(false), "تم إيقاف التجديد التلقائي ولن يُخصم منك أي مبلغ")}>إيقاف التجديد التلقائي</button>
        : <button type="button" disabled={busy} onClick={() => run(() => setCardAutoRenewAction(true), "تم تشغيل التجديد التلقائي")}>تشغيل التجديد التلقائي</button>}
      {confirmRemove
        ? <button type="button" className={styles.danger} disabled={busy} onClick={() => run(() => removeSavedCardAction(), "تم حذف البطاقة")}>تأكيد حذف البطاقة</button>
        : <button type="button" className={styles.danger} disabled={busy} onClick={() => setConfirmRemove(true)}>حذف البطاقة</button>}
    </div>
  </section>;
}
