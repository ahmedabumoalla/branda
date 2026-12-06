"use client";

import { useCallback, useEffect, useState, useTransition } from "react";
import { Check, Search, Ticket, X } from "lucide-react";
import { decideCouponRequestAsStaffAction, lookupCouponsAction, redeemCouponAction, staffCouponRequestsAction } from "@/app/actions/coupons-staff";
import { RastCameraScanner } from "@/components/rast-loyalty/rast-camera-scanner";
import type { CouponLookup, CouponRequest } from "@/lib/coupons/types";

/**
 * The staff side of prepaid packages (user's word of 2026-12-06): read the customer's card QR or mobile, give the
 * meal and take its coupons, and answer meals customers asked for from their card.
 */
export function CashierCouponPanel() {
  const [value, setValue] = useState("");
  const [found, setFound] = useState<CouponLookup | null>(null);
  const [requests, setRequests] = useState<CouponRequest[]>([]);
  const [message, setMessage] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const [pending, start] = useTransition();

  const loadRequests = useCallback(() => { void staffCouponRequestsAction().then(result => { if (result.ok) setRequests(result.data); }); }, []);
  useEffect(() => {
    loadRequests();
    const timer = window.setInterval(loadRequests, 20_000);
    return () => window.clearInterval(timer);
  }, [loadRequests]);

  function lookup(identifier = value) {
    if (!identifier.trim()) return;
    setMessage(null);
    start(async () => {
      const result = await lookupCouponsAction(identifier);
      if (!result.ok) { setMessage({ tone: "error", text: result.message }); return; }
      setFound(result.data);
      if (!result.data.found) setMessage({ tone: "error", text: "ما لقينا بطاقة بهذا الرقم" });
      else if (!result.data.subscriptions.length) setMessage({ tone: "error", text: "العميل ما عنده باقة كوبونات سارية" });
    });
  }
  function redeem(subscriptionId: string, productId: string, name: string) {
    if (!window.confirm(`صرف «${name}» من باقة العميل؟`)) return;
    setMessage(null);
    start(async () => {
      const result = await redeemCouponAction(subscriptionId, productId, crypto.randomUUID());
      if (!result.ok) { setMessage({ tone: "error", text: result.message }); return; }
      setMessage({ tone: "ok", text: `صُرف «${name}» وباقي للعميل ${result.data.available} كوبون` });
      lookup(found && found.found ? found.cardCode : value);
    });
  }
  function decide(id: string, accept: boolean) {
    start(async () => {
      const result = await decideCouponRequestAsStaffAction(id, accept);
      if (!result.ok) setMessage({ tone: "error", text: result.message });
      else setMessage({ tone: "ok", text: accept ? "قُبل الطلب وخُصم الكوبون" : "رُفض الطلب" });
      loadRequests();
    });
  }

  return <div dir="rtl" className="grid gap-4">
    {requests.length > 0 && <section aria-labelledby="coupon-requests-title" className="rounded-2xl border-2 border-amber-300 bg-amber-50 p-4">
      <h3 id="coupon-requests-title" className="font-bold">طلبات العملاء من بطاقاتهم · {requests.length}</h3>
      <ul className="mt-3 grid gap-2">{requests.map(request => <li key={request.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-white p-3">
        <div className="min-w-0"><p className="font-bold">{request.itemName} · {request.cost} كوبون</p><p className="text-xs opacity-75">{request.customerName} · <bdi dir="ltr">+{request.customerPhone}</bdi></p></div>
        <div className="flex gap-2"><button type="button" disabled={pending} onClick={() => decide(request.id, true)} className="inline-flex min-h-11 items-center gap-1 rounded-xl bg-[var(--cashier-ink)] px-3 font-bold text-[var(--cashier-button-text)]"><Check size={16} aria-hidden="true" />قبول</button>
          <button type="button" disabled={pending} onClick={() => decide(request.id, false)} className="inline-flex min-h-11 items-center gap-1 rounded-xl border px-3 font-bold"><X size={16} aria-hidden="true" />رفض</button></div>
      </li>)}</ul>
    </section>}

    <form onSubmit={event => { event.preventDefault(); lookup(); }} className="grid gap-2" aria-busy={pending}>
      <label htmlFor="coupon-lookup" className="text-sm font-bold">بطاقة العميل أو رقم جواله</label>
      <input id="coupon-lookup" dir="ltr" value={value} onChange={event => setValue(event.target.value)} maxLength={500} autoComplete="off" placeholder="امسح البطاقة أو اكتب الجوال" className="min-h-12 rounded-xl border px-4" />
      <button type="submit" disabled={pending || !value.trim()} className="flex min-h-11 items-center justify-center gap-2 rounded-xl bg-[var(--cashier-ink)] px-4 font-bold text-white disabled:opacity-50"><Search size={18} aria-hidden="true" />عرض باقات العميل</button>
    </form>
    <RastCameraScanner disabled={pending} onDetected={code => { setValue(code); lookup(code); }} />

    {message && <p role={message.tone === "ok" ? "status" : "alert"} className={`rounded-xl px-4 py-3 text-sm font-bold ${message.tone === "ok" ? "bg-emerald-50 text-emerald-800" : "bg-red-50 text-red-800"}`}>{message.text}</p>}

    {found?.found && found.subscriptions.map(subscription => <section key={subscription.id} className="rounded-2xl border p-4" aria-label={subscription.packageName}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0"><p className="font-bold">{found.customerName}</p><p className="text-sm opacity-75">{subscription.packageName}</p></div>
        <p className="shrink-0 text-center"><span className="block text-2xl font-black">{subscription.available}</span><span className="text-xs opacity-75">من {subscription.total} كوبون</span></p>
      </div>
      {subscription.pending && <p className="mt-2 rounded-xl bg-amber-50 px-3 py-2 text-xs font-bold text-amber-900">عنده طلب «{subscription.pending.itemName}» ينتظر الرد</p>}
      <ul className="mt-3 grid gap-2">{subscription.items.map(item => <li key={item.productId}>
        <button type="button" disabled={pending || subscription.available < item.cost} onClick={() => redeem(subscription.id, item.productId, item.name)} className="flex min-h-12 w-full items-center justify-between gap-2 rounded-xl border px-3 text-start font-bold disabled:opacity-40">
          <span className="flex min-w-0 items-center gap-2"><Ticket size={16} aria-hidden="true" /><span className="truncate">{item.name}</span></span><span className="shrink-0 text-xs opacity-75">صرف · {item.cost} كوبون</span>
        </button>
      </li>)}</ul>
    </section>)}
  </div>;
}
