"use client";

import { CheckCircle2, Clock3, FileText, XCircle } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef } from "react";
import { CARD_FAILURE_REASONS } from "@/lib/platform/subscription-card";
import styles from "./card-result-dialog.module.css";

export type CardResult = { state: string; reason?: string; requestId?: string };

const CONTENT: Record<string, { title: string; text: string; tone: "ok" | "wait" | "error" }> = {
  paid: { title: "تم الدفع بنجاح", text: "تفعّل اشتراكك الآن وتجد الإيصال والفاتورة في قسم الفواتير والإيصالات", tone: "ok" },
  failed: { title: "لم ينجح الدفع", text: "لم يُخصم منك أي مبلغ وطلبك ما زال مفتوحًا لتعيد المحاولة", tone: "error" },
  pending: { title: "الدفع قيد التأكيد", text: "استلمنا عودتك من صفحة البنك ولم يكتمل التأكيد بعد اضغط «تحديث حالة الدفع» بعد دقيقة", tone: "wait" },
  refunded: { title: "أعدنا المبلغ إلى بطاقتك", text: "تم الدفع لكن تعذر تفعيل الطلب فأعدنا المبلغ كاملًا أنشئ طلبًا جديدًا", tone: "error" },
  refund: { title: "سنعيد المبلغ إلى بطاقتك", text: "تم الدفع لكن تعذر تفعيل الطلب وسنعيد المبلغ تواصل معنا إن لم يصلك خلال أيام العمل", tone: "error" },
  unknown: { title: "لم نتعرف على عملية الدفع", text: "حدّث الصفحة وتحقق من حالة طلبك في سجل العمليات", tone: "error" },
  off: { title: "الدفع بالبطاقة غير متاح حاليًا", text: "تواصل معنا عبر واتساب لإكمال اشتراكك", tone: "error" },
};

/** The window that tells the owner, on coming back from the bank or after «تحديث حالة الدفع», what happened */
export function CardResultDialog({ result, onClose, onRetry }: { result: CardResult; onClose: () => void; onRetry?: () => void }) {
  const button = useRef<HTMLButtonElement>(null);
  const content = CONTENT[result.state] ?? CONTENT.unknown;
  useEffect(() => {
    button.current?.focus();
    const close = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [onClose]);
  const Icon = content.tone === "ok" ? CheckCircle2 : content.tone === "wait" ? Clock3 : XCircle;
  const reason = result.state === "failed" ? CARD_FAILURE_REASONS[result.reason ?? ""] ?? CARD_FAILURE_REASONS.other : null;
  return <div className={styles.backdrop} onClick={onClose}>
    <div className={styles.dialog} role="dialog" aria-modal="true" aria-labelledby="card-result-title" dir="rtl" onClick={event => event.stopPropagation()} data-tone={content.tone}>
      <Icon size={46} aria-hidden="true" className={styles.icon} />
      <h2 id="card-result-title">{content.title}</h2>
      <p>{content.text}</p>
      {reason ? <p className={styles.reason}><strong>السبب</strong>{reason}</p> : null}
      <div className={styles.actions}>
        {result.state === "paid" && result.requestId ? <Link className={styles.primary} href={`/dashboard/subscription/receipt/${result.requestId}`}><FileText size={17} aria-hidden="true" />عرض الإيصال</Link> : null}
        {result.state === "failed" && onRetry ? <button type="button" className={styles.primary} onClick={onRetry}>إعادة المحاولة</button> : null}
        <button ref={button} type="button" className={styles.secondary} onClick={onClose}>حسنًا</button>
      </div>
    </div>
  </div>;
}
