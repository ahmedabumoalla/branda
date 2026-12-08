"use client";

import { ArrowUpLeft, Check, Clock3, ExternalLink, Layers3, MessageCircle, RotateCcw, Minus, Plus, ShieldCheck, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { clearDashboardShellSnapshot } from "@/lib/performance/dashboard-shell-client";
import { DashboardPageShell } from "@/components/ui/design-system";
import type { PlatformPlan } from "@/lib/platform/admin-data";
import { getBrandNavigationFeatures, type EffectiveBrandFeatureAccess } from "@/lib/platform/feature-access";
import { calculateSubscriptionPricing, formatSubscriptionDuration, getPlanDurationOptions, getPlanMonthlyAmount, isPurchasablePlan } from "@/lib/platform/subscription-durations";
import { subscriptionWhatsappUrl, type BankSubscriptionRequest, type BankTransferDetails, type CurrentSubscription } from "@/lib/platform/subscription-bank";
import type { PendingSubscription, SubscriptionRecord } from "@/lib/platform/subscription";
import { cancelSubscriptionRequestAction, createBankSubscriptionRequestAction, createSubscriptionCheckoutAction, previewBankSubscriptionAction, refreshCardPaymentAction, refreshSubscriptionRequestsAction } from "@/app/actions/subscription";
import { MoyasarCardPayment } from "@/components/dashboard/payments/moyasar-card-payment";
import { SavedCardPanel } from "@/components/dashboard/payments/saved-card-panel";
import { CancelSubscriptionPanel } from "@/components/dashboard/payments/cancel-subscription-panel";
import type { CancellationState } from "@/lib/data/subscription-cancellation";
import { CardResultDialog, type CardResult } from "@/components/dashboard/payments/card-result-dialog";
import { SubscriptionRecords, type RecordsTab } from "@/components/dashboard/payments/subscription-records";
import type { SubscriptionPaymentLogEntry } from "@/lib/data/subscription-receipt";
import { planHighlights } from "@/lib/platform/brand-plans";
import { cardFailureCode, type SubscriptionCardState } from "@/lib/platform/subscription-card";
import type { BankSubscriptionQuote } from "@/lib/data/subscription";
import type { ActionResult } from "@/lib/platform/action-result";
import styles from "./subscription-page.module.css";

type Props = {
  initialPlans: PlatformPlan[]; initialActivePlanId: string; initialHistory: SubscriptionRecord[];
  initialPending: PendingSubscription | null; initialFeatureAccess: EffectiveBrandFeatureAccess[];
  currentSubscription: CurrentSubscription | null; bankDetails: BankTransferDetails | null;
  currentSubscriptions?: CurrentSubscription[];
  initialRequests: BankSubscriptionRequest[]; customerName: string; referenceTime: number; configError?: string;
  /** Present only when card payment is switched on for this account */
  cardPayment?: SubscriptionCardState | null;
  /** What the bank's return page reported in the address */
  cardReturn?: string;
  /** A platform administrator inside the brand's maintenance workspace: he can drop an unpaid request, paying is the owner's */
  maintenance?: boolean;
  /** Card operations of the brand, the refused ones too */
  paymentLog?: SubscriptionPaymentLogEntry[];
  cancellation?: CancellationState | null;
  /** The bank's reason for a refused payment, and the request a paid one is filed under, from the return address */
  cardReason?: string;
  cardRequest?: string;
  recordsTab?: RecordsTab;
};
const money = new Intl.NumberFormat("ar-SA", { maximumFractionDigits: 2 });
const date = (value?: string | null) => value ? new Date(value).toLocaleDateString("ar-SA", { calendar: "gregory", timeZone: "Asia/Riyadh" }) : "غير محدد";
const statuses: Record<string, string> = { awaiting_receipt: "بانتظار الدفع", pending_review: "قيد المراجعة", approved: "تم الاعتماد", rejected: "ملغي بعد الرفض", cancelled: "ملغي" };

function UpgradeSummary({ quote }: { quote: { upgradeCreditAmount?: number; upgradeCredits?: BankSubscriptionQuote["upgradeCredits"]; extendedDays?: number; totalAmount: number } }) {
  return <section className={styles.upgradeSummary} aria-label="تفاصيل رصيد الترقية">
    <div className={styles.upgradeHeading}><span className={styles.eyebrow}>قيمة باقاتك مستمرة معك</span><h3>ترقية أذكى إلى برندة بلس</h3><p>نحتسب الأيام التي لم تستخدمها ونحوّل قيمتها إلى اشتراكك الجديد</p></div>
    <div className={styles.creditRows}>{quote.upgradeCredits?.map(item => <div className={styles.creditRow} key={item.subscriptionId}>
      <div><strong>{item.planName}</strong><span>{money.format(item.remainingDays)} يوم متبقٍ من {money.format(item.totalDays)} يوم</span><small>{money.format(item.paidAmount)} ر.س ÷ {money.format(item.totalDays)} يوم × {money.format(item.remainingDays)} يوم</small></div><strong>{money.format(item.creditAmount)} <small>ر.س</small></strong>
    </div>)}</div>
    {(quote.extendedDays ?? 0) > 0 ? <p className={styles.creditExtra}>رصيدك يغطي السعر ويضيف {money.format(quote.extendedDays ?? 0)} يوم إلى مدة بلس</p> : null}
    <p className={styles.creditFootnote}>الحساب من المبلغ المدفوع فعليًا على أساس ٣٠ يومًا للشهر وتبقى باقاتك متاحة حتى اعتماد الترقية</p>
  </section>;
}

type OrderItem = { planId: string; months: number };
type QuoteEntry = { data: BankSubscriptionQuote | null; error?: string };
const MAX_PLANS = 6;
const openStatuses = ["awaiting_receipt", "pending_review"];
/** The same rule as create_subscription_checkout: an upgrade bundle already includes the plans it covers */
function bundleCovers(bundle: PlatformPlan, plan: PlatformPlan) {
  if (!bundle.isUpgradeBundle || bundle.id === plan.id) return false;
  return (bundle.features.includes("all") && !plan.features.includes("finance")) || plan.features.every(feature => bundle.features.includes(feature));
}
const cents = (value: number) => Math.round(value * 100);

/** One to twelve months, one month at a time (Branda Finance: one or three) */
function MonthsStepper({ plan, months, disabled, onChange }: { plan: PlatformPlan; months: number; disabled: boolean; onChange: (months: number) => void }) {
  const options = getPlanDurationOptions(plan).map(option => option.months);
  const index = options.indexOf(months);
  const pricing = calculateSubscriptionPricing(plan, months);
  return <div className={styles.stepper} role="group" aria-label={`مدة اشتراك ${plan.name}`}>
    <span className={styles.stepperLabel}>مدة الاشتراك</span>
    <div>
      <button type="button" disabled={disabled || index <= 0} onClick={() => onChange(options[index - 1])} aria-label={`شهر أقل لباقة ${plan.name}`}><Minus size={16} aria-hidden="true" /></button>
      <output aria-live="polite">{formatSubscriptionDuration(months)}</output>
      <button type="button" disabled={disabled || index < 0 || index >= options.length - 1} onClick={() => onChange(options[index + 1])} aria-label={`شهر أكثر لباقة ${plan.name}`}><Plus size={16} aria-hidden="true" /></button>
    </div>
    {pricing.discountAmount > 0 ? <small>خصم {money.format(pricing.discountPercent)}٪ من ٣ أشهر</small> : null}
  </div>;
}

export function SubscriptionPageClient({ initialPlans: plans, initialActivePlanId, initialHistory, initialFeatureAccess, currentSubscription, currentSubscriptions, initialRequests, customerName, referenceTime, configError, cardPayment, cardReturn, maintenance, paymentLog, cardReason, cardRequest, recordsTab, cancellation }: Props) {
  const router = useRouter();
  const purchasablePlans = plans.filter(isPurchasablePlan);
  const firstMonths = (plan?: PlatformPlan) => getPlanDurationOptions(plan)[0]?.months ?? 1;
  const [items, setItems] = useState<OrderItem[]>(() => {
    const plan = purchasablePlans.find(item => item.id === initialActivePlanId) ?? purchasablePlans[0];
    return plan ? [{ planId: plan.id, months: firstMonths(plan) }] : [];
  });
  const [requests, setRequests] = useState(initialRequests);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);
  const [result, setResult] = useState<CardResult | null>(cardReturn ? { state: cardReturn, reason: cardReason, requestId: cardRequest } : null);
  const [log, setLog] = useState(paymentLog ?? []);
  const [card, setCard] = useState<SubscriptionCardState | null>(cardPayment ?? null);
  const [couponCode, setCouponCode] = useState("");
  const [couponQuote, setCouponQuote] = useState<{ key: string; data: BankSubscriptionQuote } | null>(null);
  const [quotes, setQuotes] = useState<Record<string, QuoteEntry>>({});
  const [quoteRefresh, setQuoteRefresh] = useState(0);
  const [checkingCoupon, setCheckingCoupon] = useState(false);
  const quoteVersion = useRef(0);
  const couponLock = useRef(false);
  const pendingLock = useRef(false);
  const asked = useRef(new Set<string>());
  const alive = useRef(true);
  const checkoutRef = useRef<HTMLElement>(null);
  const activePlan = plans.find(plan => plan.id === initialActivePlanId);
  const subscriptions = (currentSubscriptions ?? (currentSubscription ? [currentSubscription] : [])).filter(item => (!item.startedAt || Date.parse(item.startedAt) <= referenceTime) && (!item.expiresAt || Date.parse(item.expiresAt) > referenceTime));
  const activePlanIds = new Set(subscriptions.map(item => item.planId));
  // The open checkout: one request, or every request of one group of plans paid together
  const openRequests = requests.filter(request => openStatuses.includes(request.status));
  const openGroup = openRequests.find(request => request.checkoutGroup)?.checkoutGroup;
  const openOrder = openGroup ? openRequests.filter(request => request.checkoutGroup === openGroup) : openRequests.slice(0, 1);
  const openRequest = [...openOrder].sort((a, b) => a.createdAt.localeCompare(b.createdAt) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))[0];
  const openTotal = openOrder.reduce((sum, request) => sum + cents(request.amount), 0) / 100;
  const openPlans = openOrder.map(request => plans.find(plan => plan.id === request.planId));
  const catalog = getBrandNavigationFeatures();
  const activeFeatures = initialFeatureAccess.filter(row => row.effectiveEnabled && catalog.some(feature => feature.id === row.feature.id));
  const expires = currentSubscription?.expiresAt ? new Date(currentSubscription.expiresAt).getTime() : null;
  const daysRemaining = expires === null ? null : Math.max(0, Math.ceil((expires - referenceTime) / 86400000));
  const active = subscriptions.length > 0;
  const includesLoyalty = (plan?: PlatformPlan) => Boolean(plan?.features.includes("all") || plan?.features.includes("loyalty"));
  const quoteKey = (item: OrderItem) => `${item.planId}:${item.months}:${quoteRefresh}`;
  const single = items.length === 1;
  const lines = items.flatMap(item => {
    const plan = plans.find(entry => entry.id === item.planId);
    if (!plan) return [];
    const entry = quotes[quoteKey(item)];
    return [{ ...item, plan, pricing: calculateSubscriptionPricing(plan, item.months), quote: entry?.data ?? null, error: entry?.error }];
  });
  const couponKey = single ? `${items[0].planId}:${items[0].months}:${couponCode.trim().toUpperCase()}` : "";
  const appliedCoupon = single && couponQuote?.key === couponKey ? couponQuote.data : null;
  const lineQuote = (index: number) => index === 0 && appliedCoupon ? appliedCoupon : lines[index]?.quote ?? null;
  const verified = lines.length > 0 && lines.every((_, index) => lineQuote(index));
  const quoteError = lines.find(line => line.error)?.error;
  const sum = (pick: (quote: BankSubscriptionQuote | null, index: number) => number) => lines.reduce((total, _, index) => total + cents(pick(lineQuote(index), index)), 0) / 100;
  const baseTotal = sum((quote, index) => quote?.baseAmount ?? lines[index].pricing.baseAmount);
  const periodDiscount = sum((quote, index) => quote?.annualDiscountAmount ?? lines[index].pricing.discountAmount);
  const couponDiscount = appliedCoupon?.couponDiscountAmount ?? 0;
  const creditTotal = sum(quote => quote?.upgradeCreditAmount ?? 0);
  const amount = sum((quote, index) => quote?.totalAmount ?? lines[index].pricing.totalAmount);
  // A plan its upgrade credit pays in full goes to review without a payment, so it is requested on its own
  const coveredLine = lines.length > 1 ? lines.find((_, index) => (lineQuote(index)?.totalAmount ?? 1) < 1) : undefined;
  const upgradeQuote = lines.map((_, index) => lineQuote(index)).find(quote => quote?.upgradeCredits?.length);
  const itemsKey = JSON.stringify(items);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  useEffect(() => {
    if (openRequest || configError) return;
    // A short wait lets the owner step through the months before the server prices the one he stops at
    const timer = setTimeout(() => { for (const { planId, months } of JSON.parse(itemsKey) as OrderItem[]) {
      const key = `${planId}:${months}:${quoteRefresh}`;
      if (asked.current.has(key)) continue;
      asked.current.add(key);
      previewBankSubscriptionAction(planId, months).then(result => {
        if (alive.current) setQuotes(current => ({ ...current, [key]: { data: result.ok ? result.data : null, error: result.ok ? undefined : result.message } }));
      }).catch(() => {
        if (alive.current) setQuotes(current => ({ ...current, [key]: { data: null, error: "تعذر احتساب السعر حاول مجددًا" } }));
      });
    } }, 250);
    return () => clearTimeout(timer);
  }, [itemsKey, quoteRefresh, openRequest, configError]);
  useEffect(() => {
    // The result window shows once: a reload of the page does not open it again
    if (cardReturn) window.history.replaceState(null, "", "/dashboard/subscription");
  }, [cardReturn]);
  useEffect(() => {
    // Back from the bank with a paid subscription: the dashboard's side menu was drawn before the payment
    if (cardReturn !== "paid") return;
    clearDashboardShellSnapshot();
    window.dispatchEvent(new Event("barndaksa:subscription-updated"));
  }, [cardReturn]);
  async function refreshCardPayment() {
    if (!openRequest || pendingLock.current) return;
    pendingLock.current = true; setBusy(true); setMessage(null);
    try {
      const result = await refreshCardPaymentAction(openRequest.id);
      if (!result.ok) { setMessage({ text: result.message, error: true }); return; }
      setRequests(result.data.requests); setCard(result.data.card); setLog(result.data.log);
      const state = result.data.state;
      if (state) setResult({ state: state === "refund_needed" ? "refund" : state, requestId: openRequest.id,
        reason: state === "failed" ? cardFailureCode(result.data.log.find(entry => entry.status === "failed")?.note) : undefined });
      else setMessage({ text: "لا توجد عملية دفع بالبطاقة لهذا الطلب حتى الآن", error: false });
      if (result.data.state === "paid") { clearDashboardShellSnapshot(); window.dispatchEvent(new Event("barndaksa:subscription-updated")); router.refresh(); }
    } catch { setMessage({ text: "تعذر الاتصال لتحديث حالة الدفع حاول مجددًا", error: true }); }
    finally { pendingLock.current = false; setBusy(false); }
  }
  function invalidateCoupon() { quoteVersion.current++; setCouponQuote(null); setMessage(null); }
  async function applyCoupon() {
    if (!single || couponLock.current || !couponCode.trim()) return;
    const item = items[0];
    couponLock.current = true; setCheckingCoupon(true); setMessage(null);
    const version = quoteVersion.current;
    try {
      const result = await previewBankSubscriptionAction(item.planId, item.months, couponCode);
      if (quoteVersion.current !== version) return;
      if (!result.ok) { setCouponQuote(null); setMessage({ text: result.message, error: true }); return; }
      setCouponQuote({ key: `${item.planId}:${item.months}:${couponCode.trim().toUpperCase()}`, data: result.data });
      setMessage({ text: "تم تطبيق الكوبون على المبلغ بعد خصم مدة الاشتراك إن وجد", error: false });
    } catch { if (quoteVersion.current === version) setMessage({ text: "تعذر التحقق من الكوبون حاول مجددًا", error: true }); }
    finally { couponLock.current = false; setCheckingCoupon(false); }
  }
  function openRequestNotice() {
    setMessage(openRequest?.status === "awaiting_receipt"
      ? { text: "عندك طلب دفع مفتوح اضغط «تغيير الباقة أو المدة» ثم اختر الباقات من جديد", error: true }
      : { text: "طلبك لدى فريق المراجعة انتظر اعتماده أو تواصل معنا لتغييره", error: true });
    checkoutRef.current?.focus({ preventScroll: true });
    checkoutRef.current?.scrollIntoView({ block: "start" });
  }
  /** Adds the plan to the order, or changes the order's duration. Plans paid together share one duration: a brand's
   * plans share one end date (create_subscription_checkout refuses mixed months) */
  function addPlan(plan: PlatformPlan, chosen?: number) {
    if (openRequest) { openRequestNotice(); return; }
    const months = chosen ?? items[0]?.months ?? firstMonths(plan);
    const ids = items.some(item => item.planId === plan.id) ? items.map(item => item.planId) : [...items.map(item => item.planId), plan.id];
    const unfit = ids.map(id => plans.find(entry => entry.id === id)).find(entry => entry && !getPlanDurationOptions(entry).some(option => option.months === months));
    if (unfit) { setMessage({ text: `${unfit.name} متاحة لمدة ${getPlanDurationOptions(unfit).map(option => formatSubscriptionDuration(option.months)).join(" أو ")} فقط اختر مدة تناسب كل الباقات`, error: true }); return; }
    invalidateCoupon();
    let next = ids.map(id => ({ planId: id, months }));
    if (plan.isUpgradeBundle) {
      // One upgrade bundle at a time, and never beside a plan it already includes
      const dropped = next.filter(item => { const other = plans.find(entry => entry.id === item.planId); return other && other.id !== plan.id && (other.isUpgradeBundle || bundleCovers(plan, other)); });
      next = next.filter(item => !dropped.includes(item));
      if (dropped.length) setMessage({ text: `أزلنا ${dropped.map(item => plans.find(entry => entry.id === item.planId)?.name).join(" و")} من طلبك لأن ${plan.name} تشملها`, error: false });
    }
    if (next.length > MAX_PLANS) { setMessage({ text: `يمكنك جمع ${MAX_PLANS} باقات كحد أقصى في طلب واحد`, error: true }); return; }
    setItems(next);
  }
  function removePlan(planId: string) {
    if (openRequest) { openRequestNotice(); return; }
    invalidateCoupon();
    setItems(items.filter(item => item.planId !== planId));
  }
  const coveredBy = (plan: PlatformPlan) => items.map(item => plans.find(entry => entry.id === item.planId)).find(other => other && bundleCovers(other, plan));
  async function run(action: () => Promise<ActionResult<BankSubscriptionRequest[]>>, success: string) {
    if (pendingLock.current) return;
    pendingLock.current = true;
    setBusy(true);
    setMessage(null);
    try {
      const result = await action();
      if (!result.ok) { setMessage({ text: result.message, error: true }); setCouponQuote(null); setQuoteRefresh(value => value + 1); return; }
      const nextRequests = result.data;
      setRequests(nextRequests);
      setMessage({ text: success, error: false });
      if (openRequest && nextRequests.some(request => request.id === openRequest.id && request.status === "approved")) {
        clearDashboardShellSnapshot();
        window.dispatchEvent(new Event("barndaksa:subscription-updated"));
        router.refresh();
      }
    }
    catch { setMessage({ text: "تعذر الاتصال لإكمال الطلب حاول مجددًا", error: true }); }
    finally { pendingLock.current = false; setBusy(false); }
  }
  function startCheckout() {
    if (single) {
      const quote = lineQuote(0);
      if (!quote) return;
      return run(() => createBankSubscriptionRequestAction(items[0].planId, items[0].months, appliedCoupon?.couponCode ?? undefined, quote.totalAmount, (quote.upgradeCreditAmount ?? 0) + (quote.upgradeExtraCreditAmount ?? 0), quote.extendedSeconds ?? 0), quote.totalAmount === 0 ? "تم إرسال طلب الاشتراك للمراجعة دون مبلغ" : "أكمل الدفع بالبطاقة لتفعيل اشتراكك");
    }
    return run(() => createSubscriptionCheckoutAction(items.map(item => ({ planId: item.planId, months: item.months })), amount), "أكمل الدفع بالبطاقة لتفعيل باقاتك");
  }
  const canStart = !maintenance && verified && !quoteError && !coveredLine && !busy && !checkingCoupon && !configError && !(couponCode.trim() && single && !appliedCoupon);
  const unselected = purchasablePlans.filter(plan => !items.some(item => item.planId === plan.id) && !coveredBy(plan));


  return <div className={styles.page} dir="rtl"><DashboardPageShell title="إدارة اشتراكك في برندة" subtitle="اختر خدمات علامتك واجمع أكثر من باقة في الوقت نفسه">
    {!active && <section role="status" className={styles.currentIdentity}><p>انتهت مدة باقتك فعّل اشتراكك لاستعادة خدمات اللوحة أو تواصل معنا للمساعدة</p><a href="https://wa.me/966508333556" target="_blank" rel="noopener noreferrer" className={styles.lightButton}><MessageCircle size={17} aria-hidden="true" />تواصل معنا عبر واتساب <span dir="ltr">0508333556</span></a></section>}
    {configError ? <p role="alert" className={styles.error}>{configError}</p> : null}
    <section className={styles.current} aria-labelledby="current-plan-title">
      <div className={styles.currentIdentity}><span className={styles.eyebrow}>اشتراكات علامتك</span><h2 id="current-plan-title">{active ? subscriptions.length > 1 ? `${money.format(subscriptions.length)} باقات تعمل معًا` : activePlan?.name ?? subscriptions[0]?.planName : "انتهى اشتراككم مع برندة"}</h2><p>{active ? currentSubscription?.awaitingOwnerDelivery ? "خدمات التجربة جاهزة وتبدأ المدة بعد إرسال تفاصيل الدخول للمالك" : currentSubscription?.status === "trialing" ? "أنت الآن في الفترة التجريبية" : "كل باقة بمدة مستقلة ويمكنك إضافة خدمات جديدة في أي وقت" : "اختر باقة لتفعيل خدمات علامتك والمنيو المستقل"}</p><a href="#available-plans" className={styles.lightButton}>{active ? "استعراض الباقات والترقية" : "اختر باقتك"}<Layers3 size={17} aria-hidden="true" /></a></div>
      <div className={styles.currentDetails}><div><span>{subscriptions.length > 1 ? "المدة المتبقية لأحدث باقة" : "المدة المتبقية"}</span><strong>{active ? currentSubscription?.awaitingOwnerDelivery ? "٧ أيام بعد الإرسال" : daysRemaining === null ? "غير محددة" : `${money.format(daysRemaining)} يوم` : "—"}</strong></div><div><span>تاريخ انتهاء الاشتراك</span><strong>{active ? currentSubscription?.awaitingOwnerDelivery ? "العداد لم يبدأ" : date(currentSubscription?.expiresAt) : "—"}</strong></div><div className={styles.currentServices}><span>الخدمات المفعلة</span><div>{active && activeFeatures.length ? activeFeatures.map(row => <span key={row.feature.id}><Check size={13} aria-hidden="true" />{row.feature.sidebarLabel ?? row.feature.titleAr}</span>) : <span>لا توجد خدمات مفعلة</span>}</div></div></div>
    </section>

    {card?.card ? <SavedCardPanel state={card} onChange={setCard} /> : null}
    {active && currentSubscription?.status !== "trialing" ? <CancelSubscriptionPanel state={cancellation ?? null} brandName={customerName} maintenance={maintenance} /> : null}

    {subscriptions.length > 1 ? <section className={styles.subscriptionList} aria-label="الباقات المفعلة">{subscriptions.map(item => <article key={item.id}><span className={styles.eyebrow}>باقة مفعلة</span><h3>{item.planName ?? plans.find(plan => plan.id === item.planId)?.name}</h3><p>تنتهي في {date(item.expiresAt)}</p></article>)}</section> : null}

    <section id="available-plans" className={styles.plansSection} aria-labelledby="available-plans-title"><div className={styles.sectionHeading}><div><span className={styles.eyebrow}>اختر ما يناسب علامتك</span><h2 id="available-plans-title">باقات واضحة خدمات تختارها</h2><p>اجمع الباقات التي تحتاجها وادفعها معًا بعملية واحدة</p><p>السعر المعروض هو السعر النهائي</p></div><span className={styles.bankBadge}><ShieldCheck size={17} aria-hidden="true" />دفع آمن بالبطاقة وتفعيل فوري</span></div>
      <div className={styles.plans}>{purchasablePlans.map(plan => {
        const offerMonths = 3;
        const annual = calculateSubscriptionPricing(plan, offerMonths);
        const hasAnnualOffer = annual.discountAmount > 0;
        const inOrder = items.find(item => item.planId === plan.id);
        const includedIn = inOrder ? undefined : coveredBy(plan);
        return <article key={plan.id} className={`${styles.plan} ${inOrder ? styles.selectedPlan : ""}`}>
        <div className={styles.planTop}><Layers3 size={22} aria-hidden="true" />{activePlanIds.has(plan.id) ? <span>باقتك الحالية</span> : inOrder ? <span>في طلبك</span> : null}</div><h3>{plan.name}</h3><p>{plan.description || "خدمات واضحة لإدارة علامتك"}</p><div className={styles.price}>{money.format(getPlanMonthlyAmount(plan))}<span>ر.س / شهر</span></div>
        {hasAnnualOffer ? <div className={styles.annualOffer} role="group" aria-label={`عرض الاشتراك لثلاثة أشهر لباقة ${plan.name}`}>
          <div className={styles.annualOfferHeading}><span>٣ أشهر أو أكثر بتوفير أكبر</span><strong className={styles.annualBadge}>خصم {money.format(annual.discountPercent)}٪</strong></div>
          <div className={styles.annualOriginal}><span>بدلًا من</span><del>{money.format(annual.baseAmount)} ر.س</del></div>
          <div className={styles.annualPrice}><strong>{money.format(annual.totalAmount)}</strong><span>ر.س / ثلاثة أشهر</span></div>
          <p className={styles.annualSaving}>توفر <strong>{money.format(annual.discountAmount)} ر.س</strong> مع اشتراك ثلاثة أشهر</p>
          <span className={styles.annualPayment}>الخصم نفسه لكل اشتراك من ٣ أشهر إلى سنة</span>
          <button className={styles.annualButton} type="button" disabled={busy || Boolean(configError)} onClick={() => addPlan(plan, offerMonths)} aria-label={`اختيار الاشتراك لثلاثة أشهر لباقة ${plan.name}`}>اختيار اشتراك ثلاثة أشهر<ArrowUpLeft size={18} aria-hidden="true" /></button>
        </div> : null}
        <ul>{planHighlights(plan.id)?.map(label => <li key={label} className={styles.included}><span aria-hidden="true">✓</span>{label}<span className={styles.srOnly}>مشمولة</span></li>) ?? catalog.map(feature => { const included = (plan.features.includes("all") && !feature.explicitPackageOnly) || plan.features.includes(feature.id); return <li key={feature.id} className={included ? styles.included : styles.excluded}><span aria-hidden="true">{included ? "✓" : "—"}</span>{feature.sidebarLabel ?? feature.titleAr}<span className={styles.srOnly}>{included ? "مشمولة" : "غير مشمولة"}</span></li>; })}</ul>
        {inOrder ? <button className={styles.primary} type="button" aria-pressed="true" onClick={() => removePlan(plan.id)} disabled={busy || Boolean(configError)}><Check size={16} aria-hidden="true" />إزالة من طلبك</button>
          : <button className={styles.secondary} type="button" aria-pressed="false" onClick={() => addPlan(plan)} disabled={busy || Boolean(configError) || Boolean(includedIn)}>{includedIn ? `مشمولة في ${includedIn.name}` : hasAnnualOffer ? "إضافة الاشتراك الشهري" : activePlanIds.has(plan.id) ? "إضافة تجديد الباقة" : "إضافة إلى طلبك"}</button>}
      </article>})}</div>{!purchasablePlans.length && !configError ? <p className={styles.empty}>لا توجد باقات متاحة حاليًا تواصل معنا لمساعدتك</p> : null}
    </section>

    <section ref={checkoutRef} tabIndex={-1} className={styles.checkout} aria-labelledby="checkout-title">
      <div className={styles.checkoutMain}><span className={styles.eyebrow}>خطوة واحدة قبل التفعيل</span><h2 id="checkout-title">{openRequest ? "إكمال الدفع" : "اشترك في برندة"}</h2>
        <p className={styles.hint}>يتفعّل اشتراكك فور نجاح الدفع بمدى أو فيزا أو ماستركارد{(openRequest ? openPlans.some(includesLoyalty) : lines.some(line => includesLoyalty(line.plan))) ? " وتجهيز خدمة الولاء خلال 72 ساعة من الدفع" : ""}</p>
        {message ? <p role={message.error ? "alert" : "status"} className={message.error ? styles.error : styles.success}>{message.text}</p> : null}
        {openRequest ? <><div className={styles.orderLines}>{openOrder.map(request => <div key={request.id} className={styles.requestSummary}><strong>{request.planName}</strong><span>{formatSubscriptionDuration(request.durationMonths)} بمبلغ {money.format(request.amount)} ر.س</span>{request.id === openRequest.id ? <span className={styles.requestStatus}>{statuses[openRequest.status]}</span> : null}</div>)}</div>
          {openOrder.length > 1 ? <div className={styles.total}><span>المبلغ المطلوب لكل الباقات</span><strong>{money.format(openTotal)} <small>ر.س</small></strong></div> : null}
          {openOrder.map(request => request.upgradeCredits?.length ? <UpgradeSummary key={request.id} quote={{ ...request, totalAmount: request.amount }} /> : null)}{openRequest.couponCode ? <p className={styles.hint}>كوبون <b dir="ltr">{openRequest.couponCode}</b> خصم {money.format(openRequest.couponDiscountAmount ?? 0)} ر.س بعد خصم مدة الاشتراك {money.format(openRequest.annualDiscountAmount ?? 0)} ر.س</p> : null}<p className={styles.requestId}>رقم الطلب <b dir="ltr">{openRequest.id}</b></p>
          {openRequest.status === "awaiting_receipt" ? <button type="button" className={styles.cancelRequest} disabled={busy} onClick={() => run(() => cancelSubscriptionRequestAction(openRequest.id), "اختر الباقات والمدة من جديد")}><RotateCcw size={18} aria-hidden="true" />تغيير الباقة أو المدة</button> : null}
          {openRequest.status === "awaiting_receipt" && card && openTotal >= 1 ? <div className={styles.cardOption}>
            <MoyasarCardPayment requestId={openRequest.id} checkoutGroup={openGroup} cafeId={card.cafeId} amount={openTotal} publishableKey={card.publishableKey} testMode={card.testMode} disabled={busy} savedAutoRenew={Boolean(card.card?.autoRenew)}
              renewalAmount={Math.max((openRequest.baseAmount ?? openRequest.amount) - (openRequest.annualDiscountAmount ?? 0), 0)} durationLabel={formatSubscriptionDuration(openRequest.durationMonths)}
              renewals={openOrder.map(request => ({ planName: request.planName, amount: Math.max((request.baseAmount ?? request.amount) - (request.annualDiscountAmount ?? 0), 0), durationLabel: formatSubscriptionDuration(request.durationMonths) }))} />
            <button type="button" className={styles.secondary} disabled={busy} onClick={refreshCardPayment}>تحديث حالة الدفع</button>
          </div> : null}
          {openRequest.status === "awaiting_receipt" ? (maintenance ? <div className={styles.reviewNotice}><ShieldCheck size={26} aria-hidden="true" /><div><h3>أنت في وضع الصيانة</h3><p>يمكنك إلغاء الطلب أو تغيير الباقة من هنا أما الدفع بالبطاقة فيتم من حساب المالك نفسه</p></div></div> : !card || openTotal < 1 ? <div className={styles.reviewNotice}><MessageCircle size={26} aria-hidden="true" /><div><h3>{openTotal < 1 ? "لا يوجد مبلغ للدفع" : "الدفع بالبطاقة غير متاح الآن"}</h3><p>تواصل معنا عبر واتساب لإكمال اشتراكك</p><a href={subscriptionWhatsappUrl(customerName, openOrder.map(request => request.planName).join(" و"), openRequest.id)} target="_blank" rel="noreferrer" className={styles.secondary}>التواصل عبر واتساب<ExternalLink size={15} aria-hidden="true" /></a></div></div> : null) : <div className={styles.reviewNotice}><Clock3 size={26} aria-hidden="true" /><div><h3>طلبك لدى فريق المراجعة</h3><p>{openRequest.amount === 0 ? (openRequest.upgradeCreditAmount ? "رصيد باقاتك يغطي الترقية بالكامل لا تحتاج إلى دفع وستتفعّل بلس بعد اعتماد الطلب" : "لا يوجد مبلغ للدفع وسيتم تفعيل الاشتراك بعد اعتماد الطلب") : "ستظهر الباقة بعد اعتماد الطلب"}</p><button type="button" className={styles.secondary} disabled={busy} onClick={() => run(() => refreshSubscriptionRequestsAction(), "تم تحديث حالة الطلب إذا اعتمدت الباقة حدّث الصفحة لعرض خدماتها")}>تحديث حالة الطلب</button></div></div>}
        </> : <div className={styles.orderForm}>
          {lines.length ? <ul className={styles.orderItems} aria-label="الباقات في طلبك">{lines.map((line, index) => { const quote = lineQuote(index); return <li key={line.planId}>
            <div><strong>{line.plan.name}</strong><span>{quote ? `${money.format(quote.totalAmount)} ر.س` : "جارٍ احتساب السعر"}{(quote?.annualDiscountAmount ?? line.pricing.discountAmount) > 0 ? ` بعد خصم ${money.format(quote?.annualDiscountAmount ?? line.pricing.discountAmount)} ر.س` : ""}</span></div>
            <MonthsStepper plan={line.plan} months={line.months} disabled={busy} onChange={next => addPlan(line.plan, next)} />
            <button type="button" className={styles.removeItem} disabled={busy} onClick={() => removePlan(line.planId)} aria-label={`إزالة ${line.plan.name} من الطلب`}><X size={17} aria-hidden="true" /></button>
          </li>; })}</ul> : <p className={styles.quoteNote}>اختر باقة واحدة أو أكثر من الباقات أعلاه</p>}
          {unselected.length && items.length < MAX_PLANS ? <label className={styles.addItem}>أضف باقة أخرى إلى الطلب نفسه<select value="" disabled={busy || Boolean(configError)} onChange={event => { const next = plans.find(plan => plan.id === event.target.value); if (next) addPlan(next); }}><option value="">اختر باقة</option>{unselected.map(plan => <option key={plan.id} value={plan.id}>{plan.name}</option>)}</select></label> : null}
          {single ? <div className={styles.couponField}><label htmlFor="subscription-coupon">لديك كوبون خصم</label><div><input id="subscription-coupon" dir="ltr" maxLength={40} value={couponCode} disabled={busy} placeholder="أدخل الكود" onChange={event => { invalidateCoupon(); setCouponCode(event.target.value.toUpperCase()); }} /><button type="button" className={styles.secondary} disabled={busy || checkingCoupon || !couponCode.trim() || Boolean(configError)} onClick={applyCoupon}>{checkingCoupon ? "جارٍ التحقق" : "تطبيق الكوبون"}</button></div><small>قد يخصص الكوبون لباقات أو مدد اشتراك محددة</small></div> : lines.length > 1 ? <p className={styles.quoteNote}>تدفع الباقات معًا بعملية واحدة وبمدة واحدة لكلها والكوبون يطبق عند اختيار باقة واحدة</p> : null}
          {upgradeQuote ? <UpgradeSummary quote={upgradeQuote} /> : lines.some(line => line.plan.isUpgradeBundle) ? <p className={styles.quoteNote}>يُخصم رصيد الأيام المتبقية من الباقات المدفوعة المشمولة في بلس تلقائيًا</p> : null}
          {coveredLine ? <p className={styles.quoteNote} role="alert">رصيد باقاتك يغطي {coveredLine.plan.name} بالكامل اطلبها وحدها ثم أضف بقية الباقات</p> : null}
          {quoteError ? <div className={styles.quoteNote} role="alert"><p>{quoteError}</p><button type="button" className={styles.secondary} onClick={() => { invalidateCoupon(); setQuoteRefresh(value => value + 1); }}>إعادة احتساب السعر</button></div> : lines.length && !verified ? <p className={styles.quoteNote} role="status">جارٍ احتساب السعر ورصيد اشتراكاتك</p> : null}
          {lines.length ? <><dl className={styles.priceBreakdown}><div><dt>السعر الأساسي</dt><dd>{money.format(baseTotal)} ر.س</dd></div>{periodDiscount > 0 ? <div><dt>خصم مدة الاشتراك</dt><dd>− {money.format(periodDiscount)} ر.س</dd></div> : null}{appliedCoupon?.couponCode ? <div><dt>خصم الكوبون <b dir="ltr">{appliedCoupon.couponCode}</b></dt><dd>− {money.format(couponDiscount)} ر.س</dd></div> : null}{creditTotal > 0 ? <div><dt>خصم رصيد الباقات الحالية</dt><dd>− {money.format(creditTotal)} ر.س</dd></div> : null}</dl><div className={styles.total}><span>{lines.length > 1 ? `المبلغ المطلوب لـ ${money.format(lines.length)} باقات` : "المبلغ المطلوب"}</span><strong>{verified ? money.format(amount) : "—"} <small>ر.س</small></strong></div>
          {maintenance ? <p className={styles.quoteNote} role="status">إنشاء طلب الاشتراك والدفع يتمان من حساب المالك نفسه</p> : null}
          <button className={styles.primary} type="button" disabled={!canStart} onClick={startCheckout}>{busy ? "جارٍ إنشاء الطلب" : single && amount === 0 && verified ? (lineQuote(0)?.upgradeCreditAmount ? "تأكيد الترقية من رصيد باقاتي" : "تأكيد طلب الاشتراك") : "متابعة للدفع بالبطاقة"}</button></> : null}
        </div>}
      </div>
    </section>

    <SubscriptionRecords log={log} requests={requests} initialTab={recordsTab} requestsTable={<>{requests.length || initialHistory.length ? <div className={styles.tableScroll} tabIndex={0} role="region" aria-label="سجل الاشتراكات"><table><thead><tr><th scope="col">الباقة</th><th scope="col">التاريخ</th><th scope="col">المبلغ</th><th scope="col">الحالة</th></tr></thead><tbody>{requests.map(request => <tr key={request.id}><th scope="row">{request.planName}{request.adminResponse ? <small>{request.adminResponse}</small> : null}</th><td>{date(request.createdAt)}</td><td>{money.format(request.amount)} ر.س</td><td>{statuses[request.status] ?? "قيد المعالجة"}{request.status === "approved" && request.paymentMethod === "card_moyasar" ? <Link href={`/dashboard/subscription/receipt/${request.id}`} className={styles.receiptLink}>عرض الإيصال</Link> : null}</td></tr>)}{initialHistory.map(record => <tr key={record.id}><th scope="row">{record.planName}</th><td>{date(record.createdAt)}</td><td>{money.format(record.amount)} ر.س</td><td>{record.paymentStatus === "paid" ? "اشتراك مسجل" : "منتهٍ أو ملغي"}</td></tr>)}</tbody></table></div> : <p className={styles.empty}>سيظهر سجل اشتراكاتك وطلباتك هنا</p>}</>} />
    {result ? <CardResultDialog result={result} onClose={() => setResult(null)} onRetry={() => { setResult(null); checkoutRef.current?.focus({ preventScroll: true }); checkoutRef.current?.scrollIntoView({ block: "start", behavior: "smooth" }); }} /> : null}
  </DashboardPageShell></div>;
}
