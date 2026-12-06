"use client";

import { useCallback, useEffect, useState, useTransition } from "react";
import { Check, Search, Ticket, UtensilsCrossed, X } from "lucide-react";
import { decideCouponRequestAsStaffAction, lookupCouponsAction, redeemCouponAction, removeStaffCouponPushAction, saveStaffCouponPushAction, staffCouponRequestsAction } from "@/app/actions/coupons-staff";
import { RastCameraScanner } from "@/components/rast-loyalty/rast-camera-scanner";
import { CouponPushToggle } from "@/components/coupons/coupon-push-toggle";
import { useCashierLanguage } from "./cashier-language";
import type { CouponLookup, CouponRequest, CouponSubscription } from "@/lib/coupons/types";

/**
 * The staff side of prepaid packages (user's word of 2026-12-06): read the customer's card QR, its short number or the
 * mobile, give the meal and take its coupons, and answer meals customers asked for from their card. One coupon covers
 * several items when the package allows it. Arabic and English, as the staff screen.
 */
function words(en: boolean) {
  const coupons = (count: number) => en ? (count === 1 ? "1 coupon" : `${count} coupons`) : count === 1 ? "كوبون واحد" : count === 2 ? "كوبونان" : `${count} كوبونات`;
  return {
    en, coupons,
    requests: (count: number) => en ? `Customer orders from their cards · ${count}` : `طلبات العملاء من بطاقاتهم · ${count}`,
    accept: en ? "Accept" : "قبول", reject: en ? "Reject" : "رفض",
    accepted: en ? "Order accepted and the coupon taken" : "قُبل الطلب وخُصم الكوبون",
    rejected: en ? "Order rejected" : "رُفض الطلب",
    field: en ? "Customer card, card number or mobile" : "بطاقة العميل أو رقمها أو جوال العميل",
    placeholder: en ? "Scan the card or type its number or the mobile" : "امسح البطاقة أو اكتب رقمها أو الجوال",
    show: en ? "Show the customer's packages" : "عرض باقات العميل",
    notFound: en ? "No card was found with this number" : "ما لقينا بطاقة بهذا الرقم",
    noPackage: en ? "The customer has no live coupon package" : "العميل ما عنده باقة كوبونات سارية",
    of: (total: number) => en ? `of ${total} coupons` : `من ${total} كوبون`,
    waiting: (name: string) => en ? `Has an order «${name}» waiting for a reply` : `عنده طلب «${name}» ينتظر الرد`,
    give: en ? "Give" : "صرف",
    pick: en ? "Pick" : "اختر", picked: en ? "Picked" : "مختار",
    multiHint: (max: number) => en ? `Up to ${max} items per coupon` : `حتى ${max} أصناف في الكوبون الواحد`,
    tooMany: (max: number) => en ? `Up to ${max} items per coupon` : `الحد ${max} أصناف في الكوبون الواحد`,
    giveMany: (count: number, cost: number) => en ? `Give ${count} ${count === 1 ? "item" : "items"} · ${coupons(cost)}` : `صرف ${count} ${count === 1 ? "صنف" : "أصناف"} · ${coupons(cost)}`,
    pickFirst: en ? "Pick the items" : "اختر الأصناف",
    confirm: (name: string, cost: number) => en ? `Give «${name}» from the customer's package? ${coupons(cost)} will be taken` : `صرف «${name}» من باقة العميل؟ يُخصم ${coupons(cost)}`,
    given: (name: string, left: number) => en ? `«${name}» given. The customer has ${left} coupons left` : `صُرف «${name}» وباقي للعميل ${left} كوبون`,
  };
}

export function CashierCouponPanel({ pushKey = null }: { pushKey?: string | null }) {
  const { locale } = useCashierLanguage();
  const w = words(locale === "en");
  const [value, setValue] = useState("");
  const [found, setFound] = useState<CouponLookup | null>(null);
  const [requests, setRequests] = useState<CouponRequest[]>([]);
  const [picked, setPicked] = useState<Record<string, string[]>>({});
  const [message, setMessage] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const [pending, start] = useTransition();

  const loadRequests = useCallback(() => { void staffCouponRequestsAction().then(result => { if (result.ok) setRequests(result.data); }); }, []);
  useEffect(() => {
    loadRequests();
    const timer = window.setInterval(() => { if (document.visibilityState === "visible") loadRequests(); }, 20_000);
    return () => window.clearInterval(timer);
  }, [loadRequests]);

  function lookup(identifier = value) {
    if (!identifier.trim()) return;
    setMessage(null);
    start(async () => {
      const result = await lookupCouponsAction(identifier);
      if (!result.ok) { setMessage({ tone: "error", text: result.message }); return; }
      setFound(result.data);
      setPicked({});
      if (!result.data.found) setMessage({ tone: "error", text: w.notFound });
      else if (!result.data.subscriptions.length) setMessage({ tone: "error", text: w.noPackage });
    });
  }
  function redeem(subscription: CouponSubscription, productIds: string[]) {
    const chosen = subscription.items.filter(item => productIds.includes(item.productId));
    if (!chosen.length) return;
    const name = chosen.map(item => item.name).join(" + ");
    if (!window.confirm(w.confirm(name, Math.max(...chosen.map(item => item.cost))))) return;
    setMessage(null);
    start(async () => {
      const result = await redeemCouponAction(subscription.id, chosen.map(item => item.productId), crypto.randomUUID());
      if (!result.ok) { setMessage({ tone: "error", text: result.message }); return; }
      setMessage({ tone: "ok", text: w.given(name, result.data.available) });
      const again = await lookupCouponsAction(found && found.found ? found.cardCode : value);
      if (again.ok) { setFound(again.data); setPicked({}); }
    });
  }
  function toggle(subscription: CouponSubscription, productId: string) {
    setMessage(null);
    const list = picked[subscription.id] ?? [];
    if (list.includes(productId)) { setPicked({ ...picked, [subscription.id]: list.filter(id => id !== productId) }); return; }
    if (list.length >= subscription.maxItems) { setMessage({ tone: "error", text: w.tooMany(subscription.maxItems) }); return; }
    setPicked({ ...picked, [subscription.id]: [...list, productId] });
  }
  function decide(id: string, accept: boolean) {
    start(async () => {
      const result = await decideCouponRequestAsStaffAction(id, accept);
      if (!result.ok) setMessage({ tone: "error", text: result.message });
      else setMessage({ tone: "ok", text: accept ? w.accepted : w.rejected });
      loadRequests();
    });
  }

  return <div className="grid gap-4">
    {requests.length > 0 && <section aria-labelledby="coupon-requests-title" className="rounded-2xl border-2 border-amber-300 bg-amber-50 p-4">
      <h3 id="coupon-requests-title" className="font-bold">{w.requests(requests.length)}</h3>
      <ul className="mt-3 grid gap-2">{requests.map(request => <li key={request.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-white p-3">
        <div className="flex min-w-0 items-center gap-3">
          <span className="flex shrink-0 -space-x-3 space-x-reverse" aria-hidden="true">{request.items.slice(0, 3).map(item => item.image
            ? <img key={item.productId} src={item.image} alt="" className="h-14 w-14 rounded-xl border-2 border-white object-cover shadow-sm" />
            : <span key={item.productId} className="grid h-14 w-14 place-items-center rounded-xl border-2 border-white bg-stone-100"><UtensilsCrossed size={20} /></span>)}</span>
          <div className="min-w-0"><p className="font-bold">{request.itemName} · {w.coupons(request.cost)}</p><p className="text-xs opacity-75">{request.customerName} · <bdi dir="ltr">+{request.customerPhone}</bdi></p></div>
        </div>
        <div className="flex gap-2"><button type="button" disabled={pending} onClick={() => decide(request.id, true)} className="inline-flex min-h-11 items-center gap-1 rounded-xl bg-[var(--cashier-ink)] px-3 font-bold text-[var(--cashier-button-text)]"><Check size={16} aria-hidden="true" />{w.accept}</button>
          <button type="button" disabled={pending} onClick={() => decide(request.id, false)} className="inline-flex min-h-11 items-center gap-1 rounded-xl border px-3 font-bold"><X size={16} aria-hidden="true" />{w.reject}</button></div>
      </li>)}</ul>
    </section>}

    <form onSubmit={event => { event.preventDefault(); lookup(); }} className="grid gap-2" aria-busy={pending}>
      <label htmlFor="coupon-lookup" className="text-sm font-bold">{w.field}</label>
      <input id="coupon-lookup" dir="ltr" value={value} onChange={event => setValue(event.target.value)} maxLength={500} autoComplete="off" placeholder={w.placeholder} className="min-h-12 rounded-xl border px-4" />
      <button type="submit" disabled={pending || !value.trim()} className="flex min-h-11 items-center justify-center gap-2 rounded-xl bg-[var(--cashier-ink)] px-4 font-bold text-white disabled:opacity-50"><Search size={18} aria-hidden="true" />{w.show}</button>
    </form>
    <RastCameraScanner disabled={pending} onDetected={code => { setValue(code); lookup(code); }} />

    {message && <p role={message.tone === "ok" ? "status" : "alert"} className={`rounded-xl px-4 py-3 text-sm font-bold ${message.tone === "ok" ? "bg-emerald-50 text-emerald-800" : "bg-red-50 text-red-800"}`}>{message.text}</p>}

    {found?.found && found.subscriptions.map(subscription => {
      const multi = subscription.maxItems > 1;
      const list = picked[subscription.id] ?? [];
      const listCost = list.length ? Math.max(...subscription.items.filter(item => list.includes(item.productId)).map(item => item.cost)) : 0;
      return <section key={subscription.id} className="rounded-2xl border p-4" aria-label={subscription.packageName}>
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0"><p className="font-bold">{found.customerName}</p><p className="text-sm opacity-75">{subscription.packageName}{multi ? ` · ${w.multiHint(subscription.maxItems)}` : ""}</p></div>
          <p className="shrink-0 text-center"><span className="block text-2xl font-black">{subscription.available}</span><span className="text-xs opacity-75">{w.of(subscription.total)}</span></p>
        </div>
        {subscription.pending && <p className="mt-2 rounded-xl bg-amber-50 px-3 py-2 text-xs font-bold text-amber-900">{w.waiting(subscription.pending.itemName)}</p>}
        <ul className="mt-3 grid gap-2">{subscription.items.map(item => { const on = list.includes(item.productId); return <li key={item.productId}>
          <button type="button" disabled={pending || subscription.available < item.cost} aria-pressed={multi ? on : undefined}
            onClick={() => multi ? toggle(subscription, item.productId) : redeem(subscription, [item.productId])}
            className={`flex min-h-12 w-full items-center justify-between gap-2 rounded-xl border px-3 text-start font-bold disabled:opacity-40 ${on ? "border-[var(--cashier-ink)] bg-stone-50" : ""}`}>
            <span className="flex min-w-0 items-center gap-2">{on ? <Check size={16} aria-hidden="true" /> : <Ticket size={16} aria-hidden="true" />}<span className="truncate">{item.name}</span></span>
            <span className="shrink-0 text-xs opacity-75">{multi ? (on ? w.picked : w.pick) : w.give} · {w.coupons(item.cost)}</span>
          </button>
        </li>; })}</ul>
        {multi && <button type="button" disabled={pending || !list.length || subscription.available < listCost} onClick={() => redeem(subscription, list)}
          className="mt-3 flex min-h-12 w-full items-center justify-center rounded-xl bg-[var(--cashier-ink)] px-4 font-bold text-[var(--cashier-button-text)] disabled:opacity-50">{list.length ? w.giveMany(list.length, listCost) : w.pickFirst}</button>}
      </section>;
    })}

    {pushKey && <CouponPushToggle tone="cashier" en={w.en} publicKey={pushKey} save={saveStaffCouponPushAction} remove={removeStaffCouponPushAction} />}
  </div>;
}
