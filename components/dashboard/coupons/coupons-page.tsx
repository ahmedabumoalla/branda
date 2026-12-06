"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
import { Check, Copy, MessageCircle, Search, Send, TicketCheck, UtensilsCrossed, X } from "lucide-react";
import { cancelCouponSubscriptionAction, decideCouponRequestAction, issueCouponPackageAction, readCouponAdminAction, removeOwnerCouponPushAction, saveOwnerCouponPushAction } from "@/app/actions/coupons";
import { CouponPushToggle } from "@/components/coupons/coupon-push-toggle";
import { useInterfaceLanguage } from "@/components/i18n/interface-language";
import { useBrandCurrency } from "@/components/currency/brand-currency";
import { couponCardPath, PAYMENT_METHODS, type PaymentMethod } from "@/lib/coupons/config";
import type { CouponAdmin, CouponSubscription } from "@/lib/coupons/types";

/**
 * «الكوبونات»: the brand sells a confirmed package to a customer who paid, sends the card from its own WhatsApp,
 * answers meals customers asked for, and follows every sold package (user's word of 2026-12-06).
 */
const cardLink = (row: CouponSubscription) => `${typeof window === "undefined" ? "https://barndaksa.com" : window.location.origin}${couponCardPath(row.cardCode, row.token)}`;
const date = (value: string, en = false) => new Date(value).toLocaleDateString(en ? "en-GB" : "ar-SA-u-ca-gregory-nu-latn", { day: "numeric", month: "long", year: "numeric" });

// Arabic first, then English: the brand's customers read either (Mr. Fish, 2026-12-06)
function whatsappLink(subscription: CouponSubscription, brand: string) {
  const phone = (subscription.customerPhone ?? "").replace(/\D/g, "");
  const text = [`أهلًا ${subscription.customerName}`, `باقتك «${subscription.packageName}» من ${brand} جاهزة 🎉`,
    `عندك ${subscription.available} كوبون صالحة حتى ${date(subscription.expiresAt)}`, "",
    `Hi ${subscription.customerName}, your «${subscription.packageName}» package from ${brand} is ready 🎉`,
    `You have ${subscription.available} coupons valid until ${date(subscription.expiresAt, true)}`, "",
    `بطاقتك وقائمة الوجبات · Your card and meals:`, cardLink(subscription)].join("\n");
  return `https://wa.me/${phone}?text=${encodeURIComponent(text)}`;
}

export function CouponsPage({ initial, brandName, pushKey }: { initial: CouponAdmin; brandName: string; pushKey: string | null }) {
  const [data, setData] = useState(initial);
  const [form, setForm] = useState({ packageId: "", name: "", phone: "", amount: "", method: "transfer" as PaymentMethod });
  const [requestKey, setRequestKey] = useState(() => crypto.randomUUID());
  const [issued, setIssued] = useState<CouponSubscription | null>(null);
  const [query, setQuery] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [copied, setCopied] = useState("");
  const [pending, start] = useTransition();
  const en = useInterfaceLanguage() === "en";
  const currency = useBrandCurrency();
  const money = (value: number) => `${Number(value).toLocaleString(en ? "en-US" : "ar-SA-u-nu-latn", { maximumFractionDigits: 2 })} ${currency.currencyLabel}`;
  const active = data.packages.filter(pack => pack.status === "active");
  const chosen = active.find(pack => pack.id === form.packageId);
  const list = useMemo(() => {
    const value = query.trim().toLowerCase();
    return data.subscriptions.filter(row => !value || row.customerName.toLowerCase().includes(value) || (row.customerPhone ?? "").includes(value.replace(/\D/g, "") || "~") || row.packageName.toLowerCase().includes(value));
  }, [data.subscriptions, query]);

  function refresh() { start(async () => { const result = await readCouponAdminAction(); if (result.ok) setData(result.data); }); }
  // New requests show up without reloading the page
  useEffect(() => {
    const timer = window.setInterval(() => { if (document.visibilityState === "visible") void readCouponAdminAction().then(result => { if (result.ok) setData(result.data); }); }, 20_000);
    return () => window.clearInterval(timer);
  }, []);
  function issue() {
    setError(""); setNotice("");
    start(async () => {
      const result = await issueCouponPackageAction({ ...form, amount: Number(form.amount || 0), requestKey });
      if (!result.ok) { setError(result.message); return; }
      setIssued(result.data);
      setForm({ packageId: form.packageId, name: "", phone: "", amount: chosen ? String(chosen.price) : "", method: form.method });
      setRequestKey(crypto.randomUUID());
      refresh();
    });
  }
  function decide(id: string, accept: boolean) {
    setError("");
    start(async () => {
      const result = await decideCouponRequestAction(id, accept);
      if (!result.ok) setError(result.message); else { setNotice(accept ? "قُبل الطلب وخُصم الكوبون" : "رُفض الطلب وعاد الكوبون للعميل"); refresh(); }
    });
  }
  function cancel(row: CouponSubscription) {
    const why = window.prompt(en ? `Reason for cancelling ${row.customerName}'s package` : `سبب إلغاء باقة ${row.customerName}`);
    if (!why) return;
    start(async () => {
      const result = await cancelCouponSubscriptionAction(row.id, why);
      if (!result.ok) setError(result.message); else { setNotice("أُلغيت الباقة"); refresh(); }
    });
  }
  async function copy(row: CouponSubscription) {
    const token = row.token;
    try { await navigator.clipboard.writeText(cardLink(row)); setCopied(token); window.setTimeout(() => setCopied(""), 2000); } catch { /* the link stays visible */ }
  }

  return <div dir="rtl" className="mx-auto w-full max-w-6xl px-4 py-6 text-[#311912] sm:px-6">
    <header>
      <p className="text-sm font-bold text-[#9B6B3D]">إصدار الباقات ومتابعتها</p>
      <h1 className="mt-1 text-3xl font-black">الكوبونات</h1>
      <p className="mt-2 max-w-2xl text-sm leading-7 text-[#806A5E]">بعد ما يدفع العميل اختر باقته واكتب اسمه وجواله والمبلغ المدفوع ثم أرسل له البطاقة من واتساب محلك</p>
    </header>

    <dl className="mt-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
      {[["باقات مباعة", String(data.sales.count)], ["الإيراد", money(data.sales.revenue)], ["كوبونات مصروفة", String(data.sales.redeemed)], ["كوبونات مستحقة للعملاء", String(data.sales.outstanding)]].map(([label, value]) =>
        <div key={label} className="rounded-3xl border border-[#E8DED5] bg-white p-4"><dt className="text-xs font-bold text-[#806A5E]">{label}</dt><dd className="mt-2 text-2xl font-black">{value}</dd></div>)}
    </dl>

    {notice && <p role="status" className="mt-5 rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-bold text-emerald-800">{notice}</p>}
    {error && <p role="alert" className="mt-5 rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-bold text-red-800">{error}</p>}

    {pushKey && <div className="mt-6"><CouponPushToggle en={en} publicKey={pushKey} save={saveOwnerCouponPushAction} remove={removeOwnerCouponPushAction} /></div>}

    {data.pending.length > 0 && <section aria-labelledby="coupon-requests" className="mt-6 rounded-3xl border-2 border-amber-300 bg-amber-50 p-5">
      <h2 id="coupon-requests" className="text-lg font-black">{`طلبات وجبات تنتظر ردك · ${data.pending.length}`}</h2>
      <ul className="mt-3 grid gap-3">{data.pending.map(request => <li key={request.id} className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-white p-4">
        <div className="flex min-w-0 items-center gap-3">
          <span className="flex shrink-0 -space-x-3 space-x-reverse" aria-hidden="true">{request.items.slice(0, 3).map(item => item.image
            ? <img key={item.productId} src={item.image} alt="" className="h-16 w-16 rounded-2xl border-2 border-white object-cover shadow-sm" />
            : <span key={item.productId} className="grid h-16 w-16 place-items-center rounded-2xl border-2 border-white bg-[#F8F4EF] text-[#9B6B3D]"><UtensilsCrossed size={22} /></span>)}</span>
          <div className="min-w-0"><p className="font-black"><span>{request.itemName}</span><span>{request.cost === 1 ? " · كوبون واحد" : ` · ${request.cost} كوبونات`}</span></p><p className="text-sm text-[#806A5E]">{request.customerName} · <bdi dir="ltr">+{request.customerPhone}</bdi> · {request.packageName}</p></div>
        </div>
        <div className="flex gap-2"><button type="button" disabled={pending} onClick={() => decide(request.id, true)} className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-[#3A2117] px-4 font-bold text-white"><Check size={16} aria-hidden="true" />قبول</button>
          <button type="button" disabled={pending} onClick={() => decide(request.id, false)} className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-[#E8DED5] bg-white px-4 font-bold"><X size={16} aria-hidden="true" />رفض</button></div>
      </li>)}</ul>
    </section>}

    <section aria-labelledby="issue-title" className="mt-6 rounded-3xl border border-[#E8DED5] bg-white p-5">
      <h2 id="issue-title" className="flex items-center gap-2 text-lg font-black"><TicketCheck size={20} aria-hidden="true" />إصدار باقة لعميل</h2>
      {!active.length ? <p className="mt-3 text-sm text-[#806A5E]">أكد باقة أولًا من «الباقات والاشتراكات» لتصدرها هنا</p> : <form className="mt-4 grid gap-4 sm:grid-cols-2" onSubmit={event => { event.preventDefault(); issue(); }}>
        <label className="grid gap-2 text-sm font-black sm:col-span-2">الباقة<select required value={form.packageId} onChange={event => { const pack = active.find(item => item.id === event.target.value); setForm({ ...form, packageId: event.target.value, amount: pack ? String(pack.price) : form.amount }); }} className="min-h-12 rounded-2xl border border-[#E8DED5] bg-white px-4 font-normal"><option value="">اختر الباقة</option>{active.map(pack => <option key={pack.id} value={pack.id}>{`${pack.name} · ${pack.coupons} كوبون · ${money(pack.price)}`}</option>)}</select></label>
        <label className="grid gap-2 text-sm font-black">اسم العميل<input required minLength={2} maxLength={120} value={form.name} onChange={event => setForm({ ...form, name: event.target.value })} className="min-h-12 rounded-2xl border border-[#E8DED5] px-4 font-normal" /></label>
        <label className="grid gap-2 text-sm font-black">جوال العميل<input required type="tel" inputMode="tel" dir="ltr" maxLength={30} value={form.phone} onChange={event => setForm({ ...form, phone: event.target.value })} className="min-h-12 rounded-2xl border border-[#E8DED5] px-4 font-normal" /></label>
        <label className="grid gap-2 text-sm font-black">{`المبلغ المدفوع (${currency.currencyLabel})`}<input required inputMode="decimal" dir="ltr" value={form.amount} onChange={event => setForm({ ...form, amount: event.target.value.replace(/[^\d.]/g, "") })} className="min-h-12 rounded-2xl border border-[#E8DED5] px-4 font-normal" /></label>
        <label className="grid gap-2 text-sm font-black">طريقة الدفع<select value={form.method} onChange={event => setForm({ ...form, method: event.target.value as PaymentMethod })} className="min-h-12 rounded-2xl border border-[#E8DED5] bg-white px-4 font-normal">{Object.entries(PAYMENT_METHODS).map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></label>
        <div className="sm:col-span-2"><button type="submit" disabled={pending || !form.packageId} className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl bg-[#3A2117] px-5 font-black text-white disabled:opacity-50 sm:w-auto"><Send size={18} aria-hidden="true" />{pending ? "جار الإصدار" : "إصدار الباقة"}</button></div>
      </form>}
      {issued && <div role="status" className="mt-5 rounded-2xl border border-emerald-200 bg-emerald-50 p-4">
        <p className="font-black text-emerald-900">{`صدرت باقة «${issued.packageName}» لـ ${issued.customerName} · ${issued.available} كوبون حتى ${date(issued.expiresAt, en)}`}</p>
        <div className="mt-3 flex flex-wrap gap-2">
          <a href={whatsappLink(issued, brandName)} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-[#1F7A4D] px-4 font-bold text-white"><MessageCircle size={17} aria-hidden="true" />إرسال البطاقة عبر واتساب</a>
          <button type="button" onClick={() => void copy(issued)} className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-emerald-300 bg-white px-4 font-bold"><Copy size={16} aria-hidden="true" />{copied === issued.token ? "نُسخ الرابط" : "نسخ رابط البطاقة"}</button>
        </div>
      </div>}
    </section>

    <section aria-labelledby="sold-title" className="mt-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="sold-title" className="text-lg font-black">الباقات المصدرة</h2>
        <label className="flex min-h-11 items-center gap-2 rounded-2xl border border-[#E8DED5] bg-white px-3"><Search size={16} aria-hidden="true" className="text-[#806A5E]" /><span className="sr-only">ابحث بالاسم أو الجوال</span><input value={query} onChange={event => setQuery(event.target.value)} placeholder="ابحث بالاسم أو الجوال" className="min-h-10 bg-transparent outline-none" /></label>
      </div>
      <ul className="mt-3 grid gap-3">
        {list.map(row => <li key={row.id} className={`rounded-3xl border bg-white p-4 ${row.live ? "border-[#E8DED5]" : "border-[#EFE8DF] opacity-70"}`}>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="font-black">{row.customerName} <span className="font-normal text-[#806A5E]">· <bdi dir="ltr">+{row.customerPhone}</bdi></span></p>
              <p className="mt-1 text-sm text-[#806A5E]"><span>{row.packageName}</span><span>{` · دفع ${money(row.amountPaid ?? 0)}`}</span>{row.paymentMethod ? <> · <span>{PAYMENT_METHODS[row.paymentMethod]}</span></> : null} · <span>{date(row.createdAt, en)}</span>{row.issuedBy ? <> · <span>{row.issuedBy}</span></> : null}</p>
            </div>
            <p className="text-left"><span className="text-2xl font-black">{row.available}</span><span className="text-sm text-[#806A5E]">{` / ${row.total} كوبون`}</span><br /><span className="text-xs text-[#806A5E]">{row.status === "cancelled" ? "ملغاة" : row.live ? `صالحة حتى ${date(row.expiresAt, en)}` : new Date(row.expiresAt) <= new Date() ? "منتهية الصلاحية" : "استُخدمت بالكامل"}</span></p>
          </div>
          {row.live && <div className="mt-3 flex flex-wrap gap-2">
            <a href={whatsappLink(row, brandName)} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-[#E8DED5] px-3 text-sm font-bold"><MessageCircle size={15} aria-hidden="true" />إرسال عبر واتساب</a>
            <button type="button" onClick={() => void copy(row)} className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-[#E8DED5] px-3 text-sm font-bold"><Copy size={15} aria-hidden="true" />{copied === row.token ? "نُسخ" : "نسخ الرابط"}</button>
            <button type="button" disabled={pending} onClick={() => cancel(row)} className="min-h-10 rounded-xl border border-[#E8DED5] px-3 text-sm font-bold text-[#8A3B2B]">إلغاء الباقة</button>
          </div>}
        </li>)}
        {!list.length && <li className="rounded-3xl border border-dashed border-[#E8DED5] bg-white p-8 text-center text-sm text-[#806A5E]">لا توجد باقات مصدرة بعد</li>}
      </ul>
    </section>
  </div>;
}
