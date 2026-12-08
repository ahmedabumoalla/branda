"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Building2, Check, CreditCard, Landmark, RefreshCw, RotateCcw, ShieldCheck, X } from "lucide-react";
import { decideCancellationAction, fetchCancellationsAction } from "@/app/actions/admin-cancellations";
import type { AdminCancellation, AdminCancellationPage, CancellationFilter } from "@/lib/data/admin-cancellations";
import { formatSubscriptionDuration } from "@/lib/platform/subscription-durations";
import s from "./admin-subscription-requests-page.module.css";

const number = new Intl.NumberFormat("ar-SA", { maximumFractionDigits: 2 });
const filters: { value: CancellationFilter; label: string }[] = [
  { value: "open", label: "بانتظار القرار" }, { value: "approved", label: "المقبولة" }, { value: "rejected", label: "المرفوضة" }, { value: "all", label: "جميع الطلبات" },
];
const statuses: Record<AdminCancellation["status"], string> = { pending: "بانتظار القرار", processing: "الاسترجاع لم يكتمل", approved: "مقبول ومسترد", rejected: "مرفوض" };
const paymentStates: Record<string, string> = { paid: "مدفوعة", refunded: "مستردة", refund_needed: "رفضت ميسر الاسترجاع" };
const date = (value: string) => new Date(value).toLocaleString("ar-SA", { calendar: "gregory", timeZone: "Asia/Riyadh", dateStyle: "medium", timeStyle: "short" });
const duration = (count: number, unit: string) => unit === "month" ? formatSubscriptionDuration(count) : `${number.format(count)} ${unit === "year" ? "سنة" : "يوم"}`;
type Decision = { id: string; kind: "approve" | "reject" };

function outcome(request: AdminCancellation) {
  if (request.status === "rejected") return `رُفض الطلب وبقي الاشتراك والمبلغ كما هما${request.result?.autoRenewRestored ? " وعاد التجديد التلقائي" : ""}`;
  if (request.status !== "approved") return null;
  const refund = request.refundStatus === "manual" ? "التحويل البنكي يُعاد يدويًا من حساب برندة" : request.refundStatus === "mixed" ? "استُرجع مبلغ البطاقة والتحويل البنكي يُعاد يدويًا" : "استُرجع المبلغ إلى بطاقة العميل";
  const cancelled = request.result?.cancelledSubscriptions ? `وأُلغيت ${number.format(request.result.cancelledSubscriptions)} باقة` : "";
  const deadline = request.result?.deadline === "review" ? "راجع تاريخ انتهاء الاشتراك من صفحة العلامة" : request.result?.deadline && request.result.deadline !== "unchanged" ? `ورجع تاريخ الانتهاء إلى ${date(request.result.deadline)}` : "";
  return [refund, cancelled, deadline].filter(Boolean).join(" ");
}

export function AdminSubscriptionCancellationsPage({ initialData, configError }: { initialData: AdminCancellationPage; configError?: string }) {
  const [data, setData] = useState(initialData);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ error: boolean; text: string } | null>(configError ? { error: true, text: configError } : null);
  const [decision, setDecision] = useState<Decision | null>(null);
  const [note, setNote] = useState("");
  const lock = useRef(false);

  const refresh = useCallback(async (filter: CancellationFilter, quiet = false) => {
    if (lock.current) return;
    lock.current = true; setBusy("refresh");
    if (!quiet) { setNotice(null); setDecision(null); }
    try {
      const result = await fetchCancellationsAction({ filter });
      if (!result.ok) { setNotice({ error: true, text: result.message }); return; }
      setData(result.data);
    } catch { setNotice({ error: true, text: "تعذر تحديث الطلبات حاول مجددًا" }); }
    finally { lock.current = false; setBusy(null); }
  }, []);

  useEffect(() => {
    const update = () => { if (document.visibilityState === "visible" && !decision) void refresh(data.filter, true); };
    const timer = window.setInterval(update, 30000);
    window.addEventListener("focus", update);
    return () => { window.clearInterval(timer); window.removeEventListener("focus", update); };
  }, [data.filter, decision, refresh]);

  async function decide() {
    if (!decision || lock.current) return;
    lock.current = true; setBusy(decision.id); setNotice(null);
    let text = "";
    let failed = false;
    try {
      const result = await decideCancellationAction({ id: decision.id, decision: decision.kind, note });
      if (!result.ok) { failed = true; text = result.message; }
      else if (result.data.kind === "reject") text = "رُفض الطلب وبقي اشتراك العميل كما هو";
      else if ("waiting" in result.data) { failed = true; text = "رفضت ميسر استرجاع المبلغ ولم يُلغ شيء اضغط الموافقة مجددًا أو أرجعه من لوحة ميسر"; }
      else text = result.data.refundStatus === "manual" ? "قُبل الطلب وأُلغي الاشتراك أعد التحويل البنكي للعميل يدويًا" : "قُبل الطلب واسترجع المبلغ إلى بطاقة العميل وأُلغي الاشتراك";
    } catch { failed = true; text = "تعذر الاتصال حدّث القائمة للتحقق من حالة الطلب قبل المحاولة مجددًا"; }
    finally { lock.current = false; setBusy(null); }
    setDecision(null); setNote("");
    await refresh(data.filter, true);
    setNotice({ error: failed, text });
  }

  return <div className={s.page} dir="rtl">
    <header className={s.header}><div><span className={s.eyebrow}>مراجعة الاشتراكات</span><h1>طلبات الإلغاء والاسترجاع</h1><p>الموافقة ترجع المبلغ إلى بطاقة العميل من ميسر وتلغي ما دفع له والرفض يبقي الاشتراك والمبلغ كما هما</p></div><button className={s.secondary} type="button" disabled={Boolean(busy)} onClick={() => refresh(data.filter)}><RefreshCw size={17} aria-hidden="true" />{busy === "refresh" ? "جارٍ التحديث" : "تحديث الطلبات"}</button></header>
    <div className={s.guide}><ShieldCheck size={23} aria-hidden="true" /><div><strong>يرفع العميل الطلب خلال 7 أيام من الدفع فقط</strong><p>بعدها يتواصل مع الفريق عبر واتساب ويمكنك رفعه نيابة عنه من وضع الصيانة في صفحة اشتراكه</p></div><span>{number.format(data.openCount)} بانتظار القرار</span></div>
    {notice ? <p className={notice.error ? s.error : s.success} role={notice.error ? "alert" : "status"}>{notice.text}</p> : null}
    <section className={s.registry} aria-label="طلبات الإلغاء والاسترجاع">
      <div className={s.toolbar}><div className={s.filters} role="group" aria-label="تصفية الطلبات حسب الحالة">{filters.map(filter => <button key={filter.value} type="button" aria-pressed={data.filter === filter.value} disabled={Boolean(busy)} onClick={() => refresh(filter.value)}>{filter.label}</button>)}</div><span className={s.count}>{`${number.format(data.requests.length)} طلب`}</span></div>
      <div className={s.requests} aria-busy={Boolean(busy)}>
        {data.requests.map(request => {
          const open = request.status === "pending" || request.status === "processing";
          const confirming = decision?.id === request.id;
          const card = request.items.filter(item => item.method === "card_moyasar").reduce((sum, item) => sum + item.amount, 0);
          const bank = request.items.filter(item => item.method === "bank_transfer").reduce((sum, item) => sum + item.amount, 0);
          const plans = request.items.map(item => item.planName).join(" و");
          const result = outcome(request);
          return <article key={request.id} className={s.request} aria-label={`طلب إلغاء ${request.cafeName}`}>
            <div className={s.requestHeader}><div className={s.brand}><span className={s.brandIcon}><Building2 size={22} aria-hidden="true" /></span><div><h2>{request.cafeName || "علامة تجارية"}</h2>{request.cafeSlug ? <span dir="ltr">{request.cafeSlug}</span> : null}</div></div><span className={s.status} data-status={request.status === "approved" ? "approved" : request.status === "rejected" ? "rejected" : "pending_review"}>{statuses[request.status]}</span></div>
            <div className={s.details}>
              <div className={s.brandDetails}><h3>صاحب الطلب</h3><dl><div><dt>المسؤول</dt><dd>{request.ownerName || "غير مسجل"}</dd></div><div><dt>رقم الجوال</dt><dd><bdi>{request.ownerPhone || "غير مسجل"}</bdi></dd></div><div><dt>البريد الإلكتروني</dt><dd><bdi>{request.ownerEmail || "غير مسجل"}</bdi></dd></div><div><dt>وقت الطلب</dt><dd><time dateTime={request.requestedAt}>{date(request.requestedAt)}</time></dd></div><div><dt>المدة</dt><dd>{request.withinWindow ? "ضمن 7 أيام من الدفع" : "بعد مدة الاسترجاع"}</dd></div>{request.onBehalf ? <div><dt>رفعه</dt><dd>فريق برندة نيابة عن العميل</dd></div> : null}</dl></div>
              <div className={s.pricing}><h3>المبلغ المطلوب استرجاعه</h3><strong className={s.amount}>{number.format(request.amount)} <small>ر.س</small></strong>{card > 0 ? <p>إلى البطاقة من ميسر <b>{number.format(card)} ر.س</b></p> : null}{bank > 0 ? <p>تحويل بنكي يُعاد يدويًا <b>{number.format(bank)} ر.س</b></p> : null}</div>
              <div className={s.receipt}><h3>ما دُفع</h3>{request.items.map(item => <p key={item.requestId}>{item.method === "card_moyasar" ? <CreditCard size={15} aria-hidden="true" style={{ display: "inline", verticalAlign: "middle" }} /> : <Landmark size={15} aria-hidden="true" style={{ display: "inline", verticalAlign: "middle" }} />} {item.planName} {duration(item.durationCount, item.durationUnit)} <b>{number.format(item.amount)} ر.س</b><br /><small>{item.method === "card_moyasar" ? `بطاقة ${item.cardBrand ? item.cardBrand.toUpperCase() : ""} ${item.lastFour ? `تنتهي بـ ${item.lastFour}` : ""}` : "تحويل بنكي"}{item.paidAt ? ` ${date(item.paidAt)}` : ""}{item.paymentId && request.paymentStates[item.paymentId] ? ` ${paymentStates[request.paymentStates[item.paymentId]] ?? ""}` : ""}</small></p>)}</div>
            </div>
            {result ? <p className={s.response}><strong>{request.reviewedAt ? date(request.reviewedAt) : ""}</strong> {result}</p> : null}
            {request.adminNote ? <p className={s.response}><strong>ملاحظة الإدارة</strong> {request.adminNote}</p> : null}
            {open ? <div className={s.actions}><span>{request.status === "processing" ? "لم يكتمل الاسترجاع ولم يُلغ شيء بعد أعد المحاولة أو ارفض الطلب" : "الموافقة ترجع المبلغ فورًا وتلغي الباقات المدفوعة"}</span><button className={s.approve} type="button" disabled={Boolean(busy)} onClick={() => { setDecision({ id: request.id, kind: "approve" }); setNote(""); setNotice(null); }}>{request.status === "processing" ? <RotateCcw size={17} aria-hidden="true" /> : <Check size={17} aria-hidden="true" />}{request.status === "processing" ? "إعادة محاولة الاسترجاع" : "موافقة واسترجاع المبلغ"}</button><button className={s.reject} type="button" disabled={Boolean(busy)} onClick={() => { setDecision({ id: request.id, kind: "reject" }); setNote(""); setNotice(null); }}><X size={17} aria-hidden="true" />رفض الطلب</button></div> : null}
            {confirming ? <fieldset className={s.confirmation} disabled={Boolean(busy)}><legend>{decision.kind === "approve" ? "تأكيد الموافقة والاسترجاع" : "تأكيد رفض الطلب"}</legend><p>{decision.kind === "approve" ? `سيُسترجع ${number.format(card)} ر.س إلى بطاقة العميل من ميسر وتُلغى ${plans} لعلامة ${request.cafeName}${bank > 0 ? ` ويبقى ${number.format(bank)} ر.س تحويلًا بنكيًا تعيده يدويًا` : ""}` : "يبقى اشتراك العميل ساريًا ولا يُسترجع أي مبلغ ويعود التجديد التلقائي إن كان مفعّلًا قبل الطلب"}</p>{decision.kind === "reject" ? <label>سبب الرفض <span>اختياري ويظهر للعميل</span><textarea maxLength={1000} rows={3} value={note} onChange={event => setNote(event.target.value)} /></label> : <p>لا يمكن التراجع عن الاسترجاع بعد تنفيذه</p>}<div><button type="button" className={decision.kind === "approve" ? s.approve : s.reject} onClick={decide}>{busy === request.id ? "جارٍ التنفيذ" : decision.kind === "approve" ? "تأكيد الاسترجاع والإلغاء" : "تأكيد الرفض"}</button><button type="button" className={s.secondary} onClick={() => setDecision(null)}>تراجع</button></div></fieldset> : null}
          </article>;
        })}
        {!data.requests.length ? <div className={s.empty}><RotateCcw size={34} aria-hidden="true" /><h2>لا توجد طلبات في هذا القسم</h2><p>تظهر طلبات الإلغاء الجديدة هنا تلقائيًا</p></div> : null}
      </div>
    </section>
  </div>;
}
