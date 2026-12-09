"use client";

import { CreditCard, Lock, RefreshCw } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import styles from "./moyasar-card-payment.module.css";

// Moyasar's own payment form, loaded only when the owner chooses to pay by card. The card is typed into Moyasar's
// form and goes from the browser straight to Moyasar: this page and Branda's servers never see it. The file is
// pinned to one version and to its fingerprint, so a changed file is refused by the browser.
const FORM_SCRIPT = "https://cdn.jsdelivr.net/npm/moyasar-payment-form@2.3.1/dist/moyasar.umd.js";
const FORM_SCRIPT_INTEGRITY = "sha384-Yw0SJJLPRrlQhtpLguEnZJDCfn0+hFBJ1cj1ZYGC8iUx4bZUd+qCJazzvE6lI2kw";
const FORM_STYLE = "https://cdn.jsdelivr.net/npm/moyasar-payment-form@2.3.1/dist/moyasar.css";
const FORM_STYLE_INTEGRITY = "sha384-8xmocx41kQKlYH5d4hks2PDITkdEzjB9/md8m+PMgZITQzMzwS6IUo9xlf+RGQW7";

/** Hosts registered under «نطاقات Apple Pay» in the Moyasar dashboard (www redirects to the apex) */
const APPLE_PAY_HOSTS = ["barndaksa.com"];

type MoyasarRuntime = { init: (options: Record<string, unknown>) => void };
declare global {
  interface Window { Moyasar?: MoyasarRuntime; __brandaMoyasarForm?: Promise<void> }
}

function loadForm() {
  if (window.Moyasar) return Promise.resolve();
  if (window.__brandaMoyasarForm) return window.__brandaMoyasarForm;
  const loading = new Promise<void>((resolve, reject) => {
    const style = document.createElement("link");
    style.rel = "stylesheet"; style.href = FORM_STYLE; style.integrity = FORM_STYLE_INTEGRITY; style.crossOrigin = "anonymous";
    document.head.appendChild(style);
    const script = document.createElement("script");
    script.src = FORM_SCRIPT; script.integrity = FORM_SCRIPT_INTEGRITY; script.crossOrigin = "anonymous"; script.async = true;
    script.onload = () => (window.Moyasar ? resolve() : reject(new Error("form unavailable")));
    script.onerror = () => { script.remove(); reject(new Error("form unavailable")); };
    document.head.appendChild(script);
  });
  // A failed load is not remembered: the next press tries again
  window.__brandaMoyasarForm = loading.catch(error => { window.__brandaMoyasarForm = undefined; throw error; });
  return window.__brandaMoyasarForm;
}

type Props = {
  /** The request paid for, or the first request of a checkout of several plans */
  requestId: string;
  /** Several plans paid together in one payment: the payment is for the whole group */
  checkoutGroup?: string;
  cafeId: string;
  /** The request's total in riyals, as the server stored it */
  amount: number;
  publishableKey: string;
  testMode: boolean;
  /** What each later period costs: the plan's price for the period, without a one-time coupon or credit */
  renewalAmount: number;
  durationLabel: string;
  /** Several plans: what each one renews for */
  renewals?: { planName: string; amount: number; durationLabel: string }[];
  disabled?: boolean;
  /** A card is already saved with automatic renewal on: it renews every plan of the brand bought by card */
  savedAutoRenew?: boolean;
};

const money = new Intl.NumberFormat("ar-SA", { maximumFractionDigits: 2 });

export function MoyasarCardPayment({ requestId, checkoutGroup, cafeId, amount, publishableKey, testMode, renewalAmount, durationLabel, renewals, disabled, savedAutoRenew }: Props) {
  const holder = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [autoRenew, setAutoRenew] = useState(true);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const target = holder.current;
    if (!open || !target) return;
    let cancelled = false;
    // A fresh form whenever the renewal choice changes: whether the card is kept is fixed when the form starts
    const mount = document.createElement("div");
    target.replaceChildren(mount);
    loadForm().then(() => {
      if (cancelled || !window.Moyasar) return;
      window.Moyasar.init({
        element: mount,
        amount: Math.round(amount * 100),
        currency: "SAR",
        description: checkoutGroup ? `Branda subscription checkout ${checkoutGroup}` : `Branda subscription request ${requestId}`,
        publishable_api_key: publishableKey,
        callback_url: checkoutGroup ? `${window.location.origin}/api/payments/moyasar/return?checkout=${checkoutGroup}` : `${window.location.origin}/api/payments/moyasar/return?request=${requestId}`,
        // Apple Pay sits beside the card form on Apple devices. Moyasar validates the merchant session for the
        // domains registered in its dashboard (the association file lives in public/.well-known). An Apple Pay
        // payment settles through the same return and webhook and the same amount check as a card payment. Moyasar
        // does not keep it for automatic renewal here: renewal keeps only a saved card
        // Apple Pay only on the host registered in Moyasar: anywhere else Apple refuses the merchant session
        methods: APPLE_PAY_HOSTS.includes(window.location.hostname) ? ["creditcard", "applepay"] : ["creditcard"],
        supported_networks: ["mada", "visa", "mastercard"],
        apple_pay: {
          country: "SA",
          label: "Branda",
          validate_merchant_url: "https://api.moyasar.com/v1/applepay/initiate",
          supported_countries: ["SA", "AE", "KW", "QA", "BH", "OM", "JO", "PS", "EG", "TR", "NO", "NL"],
        },
        // Full width of the card panel (user's word of 2026-12-08); the library defaults to a narrow fixed width
        fixed_width: false,
        language: document.documentElement.lang === "en" ? "en" : "ar",
        metadata: checkoutGroup ? { request_id: requestId, checkout_group: checkoutGroup, cafe_id: cafeId } : { request_id: requestId, cafe_id: cafeId },
        credit_card: { save_card: autoRenew },
        // The amount shown above is only what the form displays. What is charged is what the server fixes here,
        // at the moment of paying, for this request alone
        use_payment_intent: true,
        on_initiating: async () => {
          setError("");
          try {
            const response = await fetch("/api/payments/moyasar/intent", {
              method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(checkoutGroup ? { checkoutGroup } : { requestId }),
            });
            const payload = (await response.json().catch(() => ({}))) as { ok?: boolean; message?: string; intentId?: string; clientSecret?: string };
            if (!response.ok || !payload.ok || !payload.intentId || !payload.clientSecret) {
              setError(payload.message || "تعذر تجهيز الدفع بالبطاقة حاول مجددًا");
              return false;
            }
            return { payment_intent: { id: payload.intentId, client_secret: payload.clientSecret } };
          } catch {
            setError("تعذر الاتصال لتجهيز الدفع تحقق من الإنترنت وحاول مجددًا");
            return false;
          }
        },
        // The form refuses any callback that is not async ("Form configuration issue")
        on_failure: async () => { setError("لم يكتمل الدفع تحقق من بيانات البطاقة أو جرّب بطاقة أخرى"); },
      });
      setReady(true);
    }).catch(() => {
      if (!cancelled) setError("تعذر تحميل نموذج الدفع حدّث الصفحة وحاول مجددًا");
    });
    return () => { cancelled = true; target.replaceChildren(); };
  }, [open, autoRenew, amount, cafeId, publishableKey, requestId, checkoutGroup]);

  return <div className={styles.card}>
    <h3><CreditCard size={18} aria-hidden="true" />ادفع بالبطاقة وفعّل فورًا</h3>
    <p>مدى أو فيزا أو ماستركارد أو Apple Pay ويتفعّل اشتراكك مباشرة بعد نجاح الدفع دون انتظار مراجعة</p>
    {testMode ? <p className={styles.test} role="note">وضع تجريبي لا يُخصم فيه أي مبلغ حقيقي</p> : null}
    <label className={styles.renew}>
      <input type="checkbox" checked={autoRenew} disabled={disabled} onChange={event => { setReady(false); setAutoRenew(event.target.checked); }} />
      <span>جدّد اشتراكي تلقائيًا من هذه البطاقة<small>{autoRenew
        ? renewals && renewals.length > 1
          ? `نحفظ البطاقة لدى ميسر وتتجدد باقاتك معًا بخصم واحد ${money.format(renewals.reduce((sum, item) => sum + Math.round(item.amount * 100), 0) / 100)} ر.س كل ${renewals[0].durationLabel} (${renewals.map(item => `${item.planName} ${money.format(item.amount)} ر.س`).join(" و")}) وتقدر توقف التجديد أي وقت من هذه الصفحة`
          : `نحفظ البطاقة لدى ميسر ويُخصم ${money.format(renewalAmount)} ر.س كل ${durationLabel} وتقدر توقف التجديد أي وقت من هذه الصفحة`
        : savedAutoRenew ? "لن نحفظ هذه البطاقة لكن بطاقتك المحفوظة تجدد باقاتك تلقائيًا ويمكنك إيقاف التجديد من لوحة البطاقة أعلى الصفحة" : "لن نحفظ البطاقة وينتهي الاشتراك بنهاية مدته"}</small></span>
    </label>
    {!open ? <button type="button" className={styles.pay} disabled={disabled} onClick={() => { setError(""); setOpen(true); }}>
      <Lock size={16} aria-hidden="true" />ادفع {money.format(amount)} ر.س بالبطاقة
    </button> : null}
    {open && !ready && !error ? <p className={styles.wait} role="status"><RefreshCw size={15} aria-hidden="true" />جارٍ تجهيز نموذج الدفع الآمن</p> : null}
    <div ref={holder} className={styles.form} dir="ltr" hidden={!open} />
    {open && autoRenew ? <p className={styles.safe}>التجديد التلقائي يحفظ البطاقة فقط أما الدفع عبر Apple Pay فيفعّل الاشتراك لمدته ونذكّرك قبل انتهائه</p> : null}
    {error ? <p className={styles.error} role="alert">{error}</p> : null}
    <p className={styles.safe}><Lock size={13} aria-hidden="true" />بيانات بطاقتك تُدخل في نموذج ميسر مباشرة ولا تمر بخوادم برندة ولا تُحفظ عندنا</p>
  </div>;
}
