"use client";

import { useState, useTransition } from "react";
import { CalendarClock, CheckCircle2, Clock3, Hourglass, UtensilsCrossed } from "lucide-react";
import { RastQrCode } from "@/components/rast-loyalty/qr-code";
import { requestCouponMealAction } from "@/app/actions/coupons-public";
import type { CouponCard, CouponSubscription } from "@/lib/coupons/types";

/**
 * The customer's coupon card (user's word of 2026-12-06): the card QR the staff scan, the coupons left, the meals the
 * package covers, and a request for a meal that waits for the brand to accept it.
 */
const date = (value: string) => new Date(value).toLocaleDateString("ar-SA-u-ca-gregory-nu-latn", { day: "numeric", month: "long", year: "numeric" });

export function CouponCardView({ token, card, qr, logoUrl, brandName }: { token: string; card: CouponCard; qr: string; logoUrl: string; brandName: string }) {
  const [pending, start] = useTransition();
  const [message, setMessage] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const [sent, setSent] = useState<Record<string, string>>({});
  const packages = [card.current, ...card.others].filter(item => item.live);
  const totalAvailable = packages.reduce((sum, item) => sum + item.available, 0);

  function ask(subscription: CouponSubscription, productId: string, name: string) {
    if (!window.confirm(`إرسال طلب «${name}» للمطعم؟ يُخصم الكوبون بعد قبول المطعم`)) return;
    setMessage(null);
    start(async () => {
      const result = await requestCouponMealAction(token, subscription.id, productId);
      if (!result.ok) { setMessage({ tone: "error", text: result.message }); return; }
      setSent(current => ({ ...current, [subscription.id]: name }));
      setMessage({ tone: "ok", text: `وصل طلب «${name}» للمطعم وبيوصلك تأكيده` });
    });
  }

  return <main dir="rtl" className="min-h-dvh bg-[#F3F7FB] px-4 py-6 text-[#0F2A44]">
    <div className="mx-auto w-full max-w-md">
      <section className="overflow-hidden rounded-[28px] bg-gradient-to-br from-[#1375BB] to-[#0B4A7A] p-5 text-white shadow-xl" aria-label="بطاقة الكوبونات">
        <div className="flex items-center gap-3">
          <img src={logoUrl} alt="" className="h-14 w-14 rounded-2xl bg-white object-contain p-1" />
          <div className="min-w-0"><p className="truncate text-lg font-black">{brandName}</p><p className="truncate text-sm text-white/80">{card.customerName}</p></div>
        </div>
        <div className="mt-5 flex items-end justify-between gap-3">
          <div><p className="text-sm text-white/80">الكوبونات المتاحة</p><p className="text-5xl font-black leading-none">{totalAvailable}</p></div>
          {card.current.live && <p className="text-left text-sm text-white/85"><CalendarClock className="mb-1 inline h-4 w-4" aria-hidden="true" /> حتى {date(card.current.expiresAt)}</p>}
        </div>
        <div className="mt-5 rounded-3xl bg-white p-4 text-center text-[#0F2A44]">
          <RastQrCode value={qr} label="رمز البطاقة يمسحه الموظف" className="mx-auto h-44 w-44" />
          <p className="mt-2 text-xs text-[#55708A]">اعرض الرمز للموظف عند الاستلام</p>
          <p dir="ltr" className="mt-1 font-mono text-lg font-black tracking-widest">{card.cardCode}</p>
        </div>
      </section>

      <div className="mt-4 grid grid-cols-2 gap-2">
        <a href={`/api/wallet/apple/${encodeURIComponent(card.cardCode)}?coupon=${token}`} className="flex min-h-12 items-center justify-center rounded-2xl bg-black px-3 text-sm font-bold text-white">إضافة إلى Apple Wallet</a>
        <a href={`/api/wallet/google/${encodeURIComponent(card.cardCode)}?coupon=${token}`} className="flex min-h-12 items-center justify-center rounded-2xl border border-[#0F2A44]/15 bg-white px-3 text-sm font-bold">إضافة إلى Google Wallet</a>
      </div>

      {message && <p role={message.tone === "ok" ? "status" : "alert"} className={`mt-4 rounded-2xl px-4 py-3 text-sm font-bold ${message.tone === "ok" ? "bg-emerald-50 text-emerald-800" : "bg-red-50 text-red-800"}`}>{message.text}</p>}

      {!packages.length && <p className="mt-5 rounded-3xl bg-white p-6 text-center font-bold text-[#55708A]">انتهت كوبونات هذه الباقة أو صلاحيتها تواصل مع المطعم لتجديدها</p>}

      {packages.map(subscription => <section key={subscription.id} className="mt-5 rounded-3xl bg-white p-5 shadow-sm" aria-label={subscription.packageName}>
        <div className="flex items-start justify-between gap-3">
          <div><h1 className="text-xl font-black">{subscription.packageName}</h1><p className="mt-1 text-sm text-[#55708A]">صالحة حتى {date(subscription.expiresAt)}{subscription.dailyLimit ? ` · حتى ${subscription.dailyLimit} كوبون في اليوم` : ""}</p></div>
          <p className="shrink-0 rounded-2xl bg-[#E8F2FB] px-3 py-2 text-center"><span className="block text-2xl font-black text-[#1375BB]">{subscription.available}</span><span className="text-xs text-[#55708A]">من {subscription.total}</span></p>
        </div>
        <div className="mt-3 h-2 overflow-hidden rounded-full bg-[#E8F2FB]" aria-hidden="true"><div className="h-full rounded-full bg-[#1375BB]" style={{ width: `${Math.round((subscription.available / subscription.total) * 100)}%` }} /></div>
        {(subscription.pending || sent[subscription.id]) && <p role="status" className="mt-4 flex items-center gap-2 rounded-2xl bg-amber-50 px-4 py-3 text-sm font-bold text-amber-900"><Hourglass size={16} aria-hidden="true" />طلب «{subscription.pending?.itemName ?? sent[subscription.id]}» بانتظار تأكيد المطعم</p>}
        <h2 className="mt-5 flex items-center gap-2 text-sm font-black"><UtensilsCrossed size={16} aria-hidden="true" />الوجبات المتاحة في باقتك</h2>
        <ul className="mt-3 grid gap-3">
          {subscription.items.map(item => { const blocked = pending || Boolean(subscription.pending || sent[subscription.id]) || subscription.available < item.cost;
            return <li key={item.productId} className="flex items-center gap-3 rounded-2xl border border-[#E3ECF4] p-3">
              {item.image ? <img src={item.image} alt="" className="h-16 w-16 shrink-0 rounded-2xl object-cover" /> : <span className="grid h-16 w-16 shrink-0 place-items-center rounded-2xl bg-[#E8F2FB] text-[#1375BB]"><UtensilsCrossed size={22} aria-hidden="true" /></span>}
              <div className="min-w-0 flex-1"><p className="font-black">{item.name}</p><p className="text-xs text-[#55708A]">{item.cost === 1 ? "كوبون واحد" : `${item.cost} كوبونات`}</p></div>
              <button type="button" disabled={blocked} onClick={() => ask(subscription, item.productId, item.name)} className="min-h-11 shrink-0 rounded-xl bg-[#1375BB] px-4 text-sm font-black text-white disabled:bg-[#B9CDE0]">اطلب</button>
            </li>; })}
        </ul>
        {subscription.terms && <p className="mt-4 text-xs leading-6 text-[#55708A]">{subscription.terms}</p>}
      </section>)}

      <p className="mt-6 flex items-center justify-center gap-2 text-center text-xs text-[#55708A]"><CheckCircle2 size={14} aria-hidden="true" />احفظ هذا الرابط فهو بطاقتك<Clock3 size={14} aria-hidden="true" /></p>
    </div>
  </main>;
}
