"use client";

import { useEffect, useRef, useState, useTransition, type MouseEvent } from "react";
import { CalendarClock, Check, CheckCircle2, Clock3, Hourglass, LoaderCircle, UtensilsCrossed, Wallet } from "lucide-react";
import { RastQrCode } from "@/components/rast-loyalty/qr-code";
import { requestCouponMealAction } from "@/app/actions/coupons-public";
import { InterfaceLanguageToggle, useInterfaceLanguage } from "@/components/i18n/interface-language";
import type { CouponCard, CouponSubscription } from "@/lib/coupons/types";

/**
 * The customer's coupon card (user's word of 2026-12-06): the card QR the staff scan, the coupons left, the meals the
 * package covers, and a request that waits for the brand to accept it. When the brand allows it, one coupon covers
 * several items picked together. Arabic and English, as everything else of the brand.
 */
export type CouponCardColors = { background: string; foreground: string; accent: string };
type Words = ReturnType<typeof words>;

function words(en: boolean) {
  const date = (value: string) => new Date(value).toLocaleDateString(en ? "en-GB" : "ar-SA-u-ca-gregory-nu-latn", { day: "numeric", month: "long", year: "numeric" });
  const coupons = (count: number) => en ? (count === 1 ? "1 coupon" : `${count} coupons`) : count === 1 ? "كوبون واحد" : count === 2 ? "كوبونان" : `${count} كوبونات`;
  return {
    en, date, coupons,
    card: en ? "Coupon card" : "بطاقة الكوبونات",
    available: en ? "Coupons available" : "الكوبونات المتاحة",
    until: (value: string) => en ? `Until ${date(value)}` : `حتى ${date(value)}`,
    qrLabel: en ? "Card code for the staff to scan" : "رمز البطاقة يمسحه الموظف",
    showQr: en ? "Show this code to the staff when you collect" : "اعرض الرمز للموظف عند الاستلام",
    walletOpening: en ? "Opening wallet" : "جار فتح المحفظة",
    walletRetry: en ? "Didn't open? Try again" : "لم تفتح؟ حاول مجددًا",
    walletAdd: en ? "Add the card to" : "إضافة البطاقة إلى",
    ended: en ? "This package has run out or expired. Contact the restaurant to renew it" : "انتهت كوبونات هذه الباقة أو صلاحيتها تواصل مع المطعم لتجديدها",
    validUntil: (subscription: CouponSubscription) => en
      ? `Valid until ${date(subscription.expiresAt)}${subscription.dailyLimit ? ` · up to ${subscription.dailyLimit} a day` : ""}`
      : `صالحة حتى ${date(subscription.expiresAt)}${subscription.dailyLimit ? ` · حتى ${subscription.dailyLimit} كوبون في اليوم` : ""}`,
    of: (total: number) => en ? `of ${total}` : `من ${total}`,
    waiting: (name: string) => en ? `Your order «${name}» is waiting for the restaurant` : `طلب «${name}» بانتظار تأكيد المطعم`,
    meals: en ? "Meals in your package" : "الوجبات المتاحة في باقتك",
    multiHint: (max: number) => en ? `Pick up to ${max} items. One coupon is taken per order, or the coupons of the dearest item` : `اختر حتى ${max} أصناف ويُخصم كوبون واحد للطلب أو كوبونات أغلى صنف`,
    tooMany: (max: number) => en ? `You can pick up to ${max} items per coupon` : `تقدر تختار حتى ${max} أصناف في الكوبون الواحد`,
    pick: en ? "Pick" : "اختر", picked: en ? "Picked" : "مختار", order: en ? "Order" : "اطلب",
    orderMany: (count: number, cost: number) => en ? `Order ${count} ${count === 1 ? "item" : "items"} · ${coupons(cost)}` : `اطلب ${count} ${count === 1 ? "صنف" : "أصناف"} · ${coupons(cost)}`,
    pickFirst: en ? "Pick the items of your order" : "اختر أصناف طلبك",
    confirm: (name: string, cost: number) => en ? `Send «${name}» to the restaurant? ${coupons(cost)} will be taken once the restaurant accepts` : `إرسال طلب «${name}» للمطعم؟ يُخصم ${coupons(cost)} بعد قبول المطعم`,
    sent: (name: string) => en ? `«${name}» reached the restaurant. You will get its confirmation` : `وصل طلب «${name}» للمطعم وبيوصلك تأكيده`,
    keep: en ? "Keep this link, it is your card" : "احفظ هذا الرابط فهو بطاقتك",
  };
}

/** The wallet link shows it is working until the wallet opens, as the loyalty card's own buttons do */
function WalletLink({ href, provider, w }: { href: string; provider: "apple" | "google"; w: Words }) {
  const [phase, setPhase] = useState<"idle" | "opening" | "retry">("idle");
  const locked = useRef(false);
  useEffect(() => {
    if (phase !== "opening") return;
    const reset = () => { locked.current = false; setPhase("idle"); };
    const visible = () => { if (document.visibilityState === "visible") reset(); };
    // A pass download has no completion event: offer a retry instead of claiming the card was saved
    const timer = window.setTimeout(() => { locked.current = false; setPhase("retry"); }, 12000);
    window.addEventListener("pageshow", reset);
    window.addEventListener("focus", reset);
    document.addEventListener("visibilitychange", visible);
    return () => { window.clearTimeout(timer); window.removeEventListener("pageshow", reset); window.removeEventListener("focus", reset); document.removeEventListener("visibilitychange", visible); };
  }, [phase]);
  function open(event: MouseEvent<HTMLAnchorElement>) {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    if (locked.current) { event.preventDefault(); return; }
    locked.current = true; setPhase("opening");
  }
  const dark = provider === "apple";
  return <a href={href} onClick={open} aria-busy={phase === "opening"} aria-disabled={phase === "opening" || undefined}
    className={`flex min-h-14 items-center justify-center gap-2 rounded-2xl px-3 text-sm font-bold ${dark ? "bg-black text-white" : "border border-[#0F2A44]/15 bg-white"} ${phase === "opening" ? "opacity-80" : ""}`}>
    {phase === "opening" ? <LoaderCircle size={18} className="animate-spin" aria-hidden="true" /> : <Wallet size={18} aria-hidden="true" />}
    <span className="grid text-start leading-tight"><small role="status" className="text-[11px] font-semibold opacity-80">{phase === "opening" ? w.walletOpening : phase === "retry" ? w.walletRetry : w.walletAdd}</small>
      <strong dir="ltr">{dark ? "Apple Wallet" : "Google Wallet"}</strong></span>
  </a>;
}

export function CouponCardView({ token, card, qr, logoUrl, brandName, colors }: { token: string; card: CouponCard; qr: string; logoUrl: string; brandName: string; colors?: CouponCardColors | null }) {
  const w = words(useInterfaceLanguage() !== "ar");
  const [pending, start] = useTransition();
  const [message, setMessage] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const [sent, setSent] = useState<Record<string, string>>({});
  const [picked, setPicked] = useState<Record<string, string[]>>({});
  const packages = [card.current, ...card.others].filter(item => item.live);
  const totalAvailable = packages.reduce((sum, item) => sum + item.available, 0);
  const background = colors?.background ?? "#0B4A7A";
  const foreground = colors?.foreground ?? "#ffffff";

  function ask(subscription: CouponSubscription, productIds: string[]) {
    const chosen = subscription.items.filter(item => productIds.includes(item.productId));
    if (!chosen.length) return;
    const name = chosen.map(item => item.name).join(" + ");
    const cost = Math.max(...chosen.map(item => item.cost));
    if (!window.confirm(w.confirm(name, cost))) return;
    setMessage(null);
    start(async () => {
      const result = await requestCouponMealAction(token, subscription.id, chosen.map(item => item.productId));
      if (!result.ok) { setMessage({ tone: "error", text: result.message }); return; }
      setSent(current => ({ ...current, [subscription.id]: name }));
      setPicked(current => ({ ...current, [subscription.id]: [] }));
      setMessage({ tone: "ok", text: w.sent(name) });
    });
  }
  function toggle(subscription: CouponSubscription, productId: string) {
    setMessage(null);
    const list = picked[subscription.id] ?? [];
    if (list.includes(productId)) { setPicked({ ...picked, [subscription.id]: list.filter(id => id !== productId) }); return; }
    if (list.length >= subscription.maxItems) { setMessage({ tone: "error", text: w.tooMany(subscription.maxItems) }); return; }
    setPicked({ ...picked, [subscription.id]: [...list, productId] });
  }

  return <main dir={w.en ? "ltr" : "rtl"} lang={w.en ? "en" : "ar"} className="min-h-dvh bg-[#F3F7FB] px-4 py-6 text-[#0F2A44]">
    <div className="mx-auto w-full max-w-md">
      <div className="mb-3 flex justify-end"><InterfaceLanguageToggle /></div>
      <section className="overflow-hidden rounded-[28px] p-5 shadow-xl" style={{ background, color: foreground }} aria-label={w.card}>
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0"><p className="truncate text-lg font-black">{brandName}</p><p className="truncate text-sm opacity-80">{card.customerName}</p></div>
          {/* The wallet rendition of the logo is drawn for the card's own colour, so it sits on it without a white box */}
          <img src={logoUrl} alt={brandName} className="h-14 w-auto max-w-[45%] shrink-0 object-contain" />
        </div>
        <div className="mt-5 flex items-end justify-between gap-3">
          <div><p className="text-sm opacity-80">{w.available}</p><p className="text-5xl font-black leading-none">{totalAvailable}</p></div>
          {card.current.live && <p className="text-sm opacity-85"><CalendarClock className="mb-1 inline h-4 w-4" aria-hidden="true" /> {w.until(card.current.expiresAt)}</p>}
        </div>
        <div className="mt-5 rounded-3xl bg-white p-4 text-center text-[#0F2A44]">
          <RastQrCode value={qr} label={w.qrLabel} className="mx-auto h-44 w-44" />
          <p className="mt-2 text-xs text-[#55708A]">{w.showQr}</p>
          <p dir="ltr" className="mt-1 font-mono text-lg font-black tracking-widest">{card.cardCode}</p>
        </div>
      </section>

      <div className="mt-4 grid grid-cols-2 gap-2">
        <WalletLink w={w} provider="apple" href={`/api/wallet/apple/${encodeURIComponent(card.cardCode)}?coupon=${token}${w.en ? "&lang=en" : ""}`} />
        <WalletLink w={w} provider="google" href={`/api/wallet/google/${encodeURIComponent(card.cardCode)}?coupon=${token}${w.en ? "&lang=en" : ""}`} />
      </div>

      {message && <p role={message.tone === "ok" ? "status" : "alert"} className={`mt-4 rounded-2xl px-4 py-3 text-sm font-bold ${message.tone === "ok" ? "bg-emerald-50 text-emerald-800" : "bg-red-50 text-red-800"}`}>{message.text}</p>}

      {!packages.length && <p className="mt-5 rounded-3xl bg-white p-6 text-center font-bold text-[#55708A]">{w.ended}</p>}

      {packages.map(subscription => {
        const waiting = Boolean(subscription.pending || sent[subscription.id]);
        const multi = subscription.maxItems > 1;
        const list = picked[subscription.id] ?? [];
        const listCost = list.length ? Math.max(...subscription.items.filter(item => list.includes(item.productId)).map(item => item.cost)) : 0;
        return <section key={subscription.id} className="mt-5 rounded-3xl bg-white p-5 shadow-sm" aria-label={subscription.packageName}>
          <div className="flex items-start justify-between gap-3">
            <div><h1 className="text-xl font-black">{subscription.packageName}</h1><p className="mt-1 text-sm text-[#55708A]">{w.validUntil(subscription)}</p></div>
            <p className="shrink-0 rounded-2xl bg-[#E8F2FB] px-3 py-2 text-center"><span className="block text-2xl font-black text-[#1375BB]">{subscription.available}</span><span className="text-xs text-[#55708A]">{w.of(subscription.total)}</span></p>
          </div>
          <div className="mt-3 h-2 overflow-hidden rounded-full bg-[#E8F2FB]" aria-hidden="true"><div className="h-full rounded-full bg-[#1375BB]" style={{ width: `${Math.round((subscription.available / subscription.total) * 100)}%` }} /></div>
          {waiting && <p role="status" className="mt-4 flex items-center gap-2 rounded-2xl bg-amber-50 px-4 py-3 text-sm font-bold text-amber-900"><Hourglass size={16} aria-hidden="true" />{w.waiting(subscription.pending?.itemName ?? sent[subscription.id])}</p>}
          <h2 className="mt-5 flex items-center gap-2 text-sm font-black"><UtensilsCrossed size={16} aria-hidden="true" />{w.meals}</h2>
          {multi && <p className="mt-1 text-xs text-[#55708A]">{w.multiHint(subscription.maxItems)}</p>}
          <ul className="mt-3 grid gap-3">
            {subscription.items.map(item => {
              const blocked = pending || waiting || subscription.available < item.cost;
              const on = list.includes(item.productId);
              return <li key={item.productId} className={`flex items-center gap-3 rounded-2xl border p-3 ${on ? "border-[#1375BB] bg-[#F3F9FE]" : "border-[#E3ECF4]"}`}>
                {item.image ? <img src={item.image} alt="" className="h-16 w-16 shrink-0 rounded-2xl object-cover" /> : <span className="grid h-16 w-16 shrink-0 place-items-center rounded-2xl bg-[#E8F2FB] text-[#1375BB]"><UtensilsCrossed size={22} aria-hidden="true" /></span>}
                <div className="min-w-0 flex-1"><p className="font-black">{item.name}</p><p className="text-xs text-[#55708A]">{w.coupons(item.cost)}</p></div>
                {multi
                  ? <button type="button" disabled={blocked} aria-pressed={on} onClick={() => toggle(subscription, item.productId)} className={`inline-flex min-h-11 shrink-0 items-center gap-1 rounded-xl px-4 text-sm font-black disabled:opacity-40 ${on ? "bg-[#1375BB] text-white" : "border border-[#1375BB] text-[#1375BB]"}`}>{on && <Check size={16} aria-hidden="true" />}{on ? w.picked : w.pick}</button>
                  : <button type="button" disabled={blocked} onClick={() => ask(subscription, [item.productId])} className="min-h-11 shrink-0 rounded-xl bg-[#1375BB] px-4 text-sm font-black text-white disabled:bg-[#B9CDE0]">{w.order}</button>}
              </li>;
            })}
          </ul>
          {multi && <button type="button" disabled={pending || waiting || !list.length || subscription.available < listCost} onClick={() => ask(subscription, list)}
            className="mt-4 flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl bg-[#1375BB] px-4 font-black text-white disabled:bg-[#B9CDE0]">
            {pending && <LoaderCircle size={18} className="animate-spin" aria-hidden="true" />}
            {list.length ? w.orderMany(list.length, listCost) : w.pickFirst}</button>}
          {subscription.terms && <p className="mt-4 text-xs leading-6 text-[#55708A]">{subscription.terms}</p>}
        </section>;
      })}

      <p className="mt-6 flex items-center justify-center gap-2 text-center text-xs text-[#55708A]"><CheckCircle2 size={14} aria-hidden="true" />{w.keep}<Clock3 size={14} aria-hidden="true" /></p>
    </div>
  </main>;
}
