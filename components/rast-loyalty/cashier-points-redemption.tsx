"use client";

import { useId, useRef, useState } from "react";
import { inspectPointsCardAction, redeemCashierInvoiceCreditAction, redeemCashierPointsAction } from "@/app/actions/cashier-invoice-points";
import { useCashierLanguage } from "@/components/cashier/cashier-language";
import { invoiceHalalas as parseInvoiceHalalas } from "@/lib/loyalty/invoice-amount";
import { normalizeLoyaltyDigits } from "@/lib/loyalty/read-identifier";
import { pointsAttemptKey } from "@/lib/loyalty/points-attempt-key";
import type { PointsMilestone } from "@/lib/loyalty/points-program";
import { RastCameraScanner } from "./rast-camera-scanner";
import s from "./rast-cashier.module.css";

type Scope = { cafeId: string; cashierId: string };
type Card = Awaited<ReturnType<typeof inspectPointsCardAction>> & { storageKey: string };
type Selection = PointsMilestone & { expectedBalance: number; requestId: string; invoiceHalalas?: number; valueSar?: number };

export function CashierPointsRedemption({ scope, displayName }: { scope: Scope; displayName: (name: string) => string }) {
  const { t, locale } = useCashierLanguage();
  const inputId = useId();
  const lock = useRef(false);
  const [busy, setBusy] = useState(false);
  const [value, setValue] = useState("");
  const [card, setCard] = useState<Card | null>(null);
  const [invoice, setInvoice] = useState("");
  const [spend, setSpend] = useState("");
  const [choice, setChoice] = useState<Selection | null>(null);
  const [unconfirmed, setUnconfirmed] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const number = (n: number) => new Intl.NumberFormat(locale).format(n);

  async function showCard(identifier: string) {
    const found = await inspectPointsCardAction(scope, identifier);
    const storageKey = await pointsAttemptKey(scope, found.code);
    const pending = sessionStorage.getItem(storageKey);
    setInvoice(""); setSpend("");
    setCard({ ...found, storageKey }); setUnconfirmed(!!pending);
    setChoice(pending ? JSON.parse(pending) as Selection : null);
  }

  async function lookup(identifier: string) {
    if (lock.current || !identifier.trim()) return;
    lock.current = true; setBusy(true); setError(""); setNotice("");
    try { await showCard(identifier); }
    catch { setError(t("تعذر عرض رصيد العميل تحقق من البطاقة أو رقم الجوال")); }
    finally { lock.current = false; setBusy(false); }
  }

  const credit = card?.credit;
  const invoiceHalalas = parseInvoiceHalalas(invoice);
  const digits = normalizeLoyaltyDigits(spend);
  const points = /^\d{1,10}$/.test(digits) ? Number(digits) : 0;
  const unitHalalas = credit ? Math.round(credit.valueSar * 100) : 0;
  const maxSpend = card && credit ? Math.min(credit.maxPoints, card.pointsBalance, Math.floor(invoiceHalalas / unitHalalas)) : 0;
  const validSpend = credit && invoiceHalalas > 0 && invoiceHalalas <= 100_000_000 && points >= credit.minPoints && points <= maxSpend;
  const creditChoice = validSpend && card ? { invoiceHalalas, valueSar: credit.valueSar,
    points, expectedBalance: card.pointsBalance, reward: "خصم من الفاتورة" } : null;

  async function confirm() {
    const selected: Selection | null = choice ?? (creditChoice && { ...creditChoice, requestId: crypto.randomUUID() });
    if (!card || !selected || lock.current) return;
    lock.current = true; setBusy(true); setError(""); setNotice("");
    try {
      setChoice(selected);
      sessionStorage.setItem(card.storageKey, JSON.stringify(selected));
      setUnconfirmed(true);
      const args = { scope, cardCode: card.code, requestId: selected.requestId,
        expectedBalance: selected.expectedBalance, cost: selected.points };
      const result = selected.invoiceHalalas !== undefined && selected.valueSar !== undefined
        ? await redeemCashierInvoiceCreditAction({ ...args, invoiceHalalas: selected.invoiceHalalas, valueSar: selected.valueSar })
        : await redeemCashierPointsAction({ ...args, reward: selected.reward });
      if (!result.ok && result.reason === "approval_pending") {
        setNotice(t("العملية بانتظار موافقة المسؤول أعد التأكيد بعد الموافقة")); return;
      }
      sessionStorage.removeItem(card.storageKey); setChoice(null); setUnconfirmed(false); setCard(null);
      if (!result.ok) {
        const reasons: Record<string, string> = {
          points_terms_changed: "تغيرت قيمة النقطة أو طريقة الصرف راجع الإعدادات الجديدة",
          points_credit_limit: "عدد النقاط خارج حدود الصرف",
          discount_exceeds_invoice: "قيمة الخصم أكبر من الفاتورة",
          request_conflict: "بيانات العملية لا تطابق الطلب السابق أعد قراءة البطاقة",
          points_balance_changed: "تغير رصيد العميل راجع الرصيد قبل التأكيد مجددًا",
          insufficient_points: "الرصيد غير كافٍ لاستبدال هذه المكافأة",
          points_reward_changed: "تغيرت المكافأة أو تكلفتها راجع الخيارات المتاحة",
          points_mode_changed: "تغير نوع برنامج الولاء حدّث الصفحة",
          approval_rejected: "رفض المسؤول عملية استبدال النقاط",
        };
        setError(t(reasons[result.reason] ?? "تعذر استبدال النقاط تحقق من حالة البطاقة"));
        if (["points_balance_changed", "insufficient_points", "points_reward_changed", "points_terms_changed", "points_credit_limit"].includes(result.reason)) {
          try { await showCard(card.code); } catch { /* The cashier can search again. */ }
        }
        return;
      }
      setValue("");
      if ("discountSar" in result) {
        setNotice(t({ text: "خصم الفاتورة {discount} ريال والمتبقي للدفع {due} ريال وصُرف {cost} نقطة والرصيد بعد العملية {balance}",
          values: { discount: number(result.discountSar), due: number(result.remainingSar), cost: number(result.pointsSpent), balance: number(result.pointsBalance) } }));
        return;
      }
      setNotice(t({
        text: result.replayed ? "الاستبدال مسجل مسبقًا تم صرف {reward} مقابل {cost} نقطة والرصيد بعد العملية {balance}"
          : "تم صرف {reward} مقابل {cost} نقطة والرصيد بعد العملية {balance}",
        values: { reward: result.reward, cost: number(result.pointsSpent), balance: number(result.pointsBalance) },
      }));
    } catch {
      setError(t("تعذر تأكيد الصرف أعد التأكيد للتحقق من نفس العملية"));
    } finally { lock.current = false; setBusy(false); }
  }

  return <>
    <h2 id="scan-heading" className={s.scanTitle}>{t("استبدال النقاط")}</h2>
    {!card ? <>
      <form className={s.scanForm} onSubmit={e => { e.preventDefault(); return lookup(value); }} aria-busy={busy}>
        <label htmlFor={inputId}>{t("رقم البطاقة أو رقم الجوال")}</label>
        <input id={inputId} className={s.pointsCardInput} dir="ltr" autoComplete="off" spellCheck={false}
          maxLength={500} value={value} onChange={e => { setValue(e.target.value); setNotice(""); setError(""); }} required disabled={busy} />
        <button type="submit" className={s.confirmButton} disabled={busy || !value.trim()}>{t("عرض الرصيد والمكافآت")}</button>
      </form>
      <RastCameraScanner disabled={busy} onDetected={code => { setValue(code); void lookup(code); }} />
    </> : <>
      <div className={s.previewTop}><h3>{displayName(card.customerName)}</h3><button type="button" disabled={busy} onClick={() => {
        setValue(""); setCard(null); setChoice(null); setUnconfirmed(false); setNotice(""); setError("");
      }}>{t("بحث جديد")}</button></div>
      <dl className={s.previewStats}><div><dt>{t("رصيد النقاط المتاح")}</dt><dd>{number(card.pointsBalance)}</dd></div></dl>
      {unconfirmed && choice ? <p role="status">{choice.invoiceHalalas !== undefined && choice.valueSar !== undefined
        ? t({ text: "تحقق من خصم {discount} ريال مقابل {cost} نقطة قبل تحصيل المتبقي {due} ريال", values: {
          cost: number(choice.points), discount: number(choice.points * Math.round(choice.valueSar * 100) / 100),
          due: number((choice.invoiceHalalas - choice.points * Math.round(choice.valueSar * 100)) / 100),
        } }) : t({ text: "تحقق من نتيجة صرف {reward} مقابل {cost} نقطة قبل تسليم المكافأة", values: { reward: choice.reward, cost: number(choice.points) } })}</p>
        : credit ? <fieldset className={s.scanForm} disabled={busy}>
          <legend>{t("خصم من الفاتورة")}</legend>
          <p>{t({ text: "قيمة النقطة {rate} ريال وحدود الصرف من {min} إلى {max} نقطة", values: {
            rate: number(credit.valueSar), min: number(credit.minPoints), max: number(credit.maxPoints),
          } })}</p>
          <label htmlFor={inputId + "-invoice"}>{t("قيمة الفاتورة قبل الاستبدال بالريال")}</label>
          <input id={inputId + "-invoice"} type="text" dir="ltr" inputMode="decimal" maxLength={16} value={invoice} onChange={e => setInvoice(e.target.value)} />
          <label htmlFor={inputId + "-points"}>{t("عدد النقاط المراد صرفها")}</label>
          <input id={inputId + "-points"} type="text" dir="ltr" inputMode="numeric" maxLength={12} value={spend} onChange={e => setSpend(e.target.value)} />
          {invoiceHalalas > 0 && <p aria-live="polite">{t({ text: "الحد المتاح لهذه الفاتورة {max} نقطة", values: { max: number(maxSpend) } })}</p>}
          {creditChoice && <p aria-live="polite">{t({ text: "الخصم {discount} ريال والمتبقي للدفع {due} ريال والرصيد بعد الصرف {balance} نقطة", values: {
            discount: number(points * unitHalalas / 100), due: number((invoiceHalalas - points * unitHalalas) / 100), balance: number(card.pointsBalance - points),
          } })}</p>}
        </fieldset> : card.affordableRewards.length ? <fieldset className={s.pointsChoices} disabled={busy}>
          <legend>{t("اختر المكافأة")}</legend>
          {card.affordableRewards.map(option => <label key={option.points}>
            <input type="radio" name={inputId + "-reward"} checked={choice?.points === option.points}
              onChange={() => { setChoice({ ...option, expectedBalance: card.pointsBalance, requestId: crypto.randomUUID() }); setError(""); }} />
            <span>{option.reward}</span><strong>{t({ text: "{cost} نقطة", values: { cost: number(option.points) } })}</strong>
          </label>)}
        </fieldset> : <p role="status">{t("الرصيد الحالي لا يكفي لأي مكافأة")}</p>}
      {(choice || credit) && <>
        {!unconfirmed && choice && <p className={s.scanHelp} aria-live="polite">{t({ text: "سيُخصم {cost} نقطة ويتبقى {balance} نقطة", values: {
          cost: number(choice.points), balance: number(choice.expectedBalance - choice.points),
        } })}</p>}
        <button type="button" className={s.confirmButton} disabled={busy || (!choice && !creditChoice)} onClick={confirm}>{t(unconfirmed ? "إعادة تأكيد العملية" : credit ? "تأكيد خصم الفاتورة والنقاط" : "تأكيد خصم النقاط وصرف المكافأة")}</button>
      </>}
    </>}
    {notice && <p className={s.readFeedback} role="status">{notice}</p>}
    {error && <p className={s.readAlert} role="alert">{error}</p>}
  </>;
}
