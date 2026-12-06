"use client";

import { useEffect, useState } from "react";
import { BellOff, BellRing, LoaderCircle } from "lucide-react";

type Saved = { ok: true; data: unknown } | { ok: false; message: string };
type Props = {
  publicKey: string;
  save: (subscription: { endpoint: string; p256dh: string; auth: string }) => Promise<Saved>;
  remove: (endpoint: string) => Promise<Saved>;
  tone?: "dashboard" | "cashier";
  en?: boolean;
};

const bytes = (base64: string) => { const raw = atob(base64.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - base64.length % 4) % 4)); return Uint8Array.from(raw, char => char.charCodeAt(0)); };
const b64u = (buffer: ArrayBuffer | null) => buffer ? btoa(String.fromCharCode(...new Uint8Array(buffer))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "") : "";

/**
 * Lock-screen notices of new coupon requests on this device (user's word of 2026-12-06). On iPhone the page must be
 * added to the home screen and opened from its icon first: Safari gives notices only to installed web apps.
 */
export function CouponPushToggle({ publicKey, save, remove, tone = "dashboard", en = false }: Props) {
  const L = (arabic: string, english: string) => en ? english : arabic;
  const [state, setState] = useState<"checking" | "unsupported" | "install" | "denied" | "off" | "on" | "busy">("checking");
  const [message, setMessage] = useState("");

  useEffect(() => {
    let alive = true;
    (async () => {
      const ios = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
      const installed = window.matchMedia("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
      if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) { if (alive) setState(ios && !installed ? "install" : "unsupported"); return; }
      if (Notification.permission === "denied") { if (alive) setState("denied"); return; }
      const registration = await navigator.serviceWorker.getRegistration("/");
      const current = await registration?.pushManager.getSubscription();
      if (current && Notification.permission === "granted") {
        // The same device is kept on the account and person now signed in
        void save({ endpoint: current.endpoint, p256dh: b64u(current.getKey("p256dh")), auth: b64u(current.getKey("auth")) });
        if (alive) setState("on");
      } else if (alive) setState("off");
    })().catch(() => { if (alive) setState("unsupported"); });
    return () => { alive = false; };
  }, [save]);

  async function enable() {
    setMessage(""); setState("busy");
    try {
      const permission = await Notification.requestPermission();
      if (permission !== "granted") { setState(permission === "denied" ? "denied" : "off"); return; }
      const registration = await navigator.serviceWorker.register("/coupon-sw.js", { scope: "/" });
      await navigator.serviceWorker.ready;
      const subscription = await registration.pushManager.getSubscription() ?? await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes(publicKey) });
      const result = await save({ endpoint: subscription.endpoint, p256dh: b64u(subscription.getKey("p256dh")), auth: b64u(subscription.getKey("auth")) });
      if (!result.ok) { setMessage(result.message); setState("off"); return; }
      setState("on"); setMessage(L("تم تفعيل الإشعارات على هذا الجهاز", "Notifications are on for this device"));
    } catch { setState("off"); setMessage(L("تعذر تفعيل الإشعارات على هذا الجهاز حاول مجددًا", "Couldn't turn on notifications on this device. Try again")); }
  }
  async function disable() {
    setMessage(""); setState("busy");
    try {
      const registration = await navigator.serviceWorker.getRegistration("/");
      const subscription = await registration?.pushManager.getSubscription();
      if (subscription) { await remove(subscription.endpoint); await subscription.unsubscribe(); }
      setState("off"); setMessage(L("أوقفت الإشعارات على هذا الجهاز", "Notifications are off for this device"));
    } catch { setState("on"); setMessage(L("تعذر إيقاف الإشعارات حاول مجددًا", "Couldn't turn off notifications. Try again")); }
  }

  if (state === "checking" || state === "unsupported") return null;
  const box = tone === "cashier" ? "rounded-2xl border p-4" : "rounded-3xl border border-[#E8DED5] bg-white p-5 shadow-sm";
  return <section aria-labelledby="coupon-push-title" className={box}>
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="min-w-0">
        <h2 id="coupon-push-title" className="flex items-center gap-2 font-black">{state === "on" ? <BellRing size={18} aria-hidden="true" /> : <BellOff size={18} aria-hidden="true" />}{L("إشعارات الطلبات على شاشة القفل", "Order notifications on the lock screen")}</h2>
        <p className="mt-1 text-sm opacity-75">{state === "on" ? L("يوصلك إشعار على هذا الجهاز مع كل طلب كوبون جديد حتى لو الجوال مقفل", "This device gets a notice for every new coupon order, even when the phone is locked")
          : state === "install" ? L("على الآيفون أضف الصفحة للشاشة الرئيسية من زر المشاركة ثم افتحها من الأيقونة وفعّل الإشعارات", "On iPhone, add this page to the Home Screen from the Share button, open it from its icon, then turn notifications on")
          : state === "denied" ? L("الإشعارات محظورة لهذا الموقع فعّلها من إعدادات المتصفح ثم ارجع هنا", "Notifications are blocked for this site. Allow them in the browser settings, then come back")
          : L("فعّلها على جوال الكاشير أو المالك ليوصله تنبيه مع كل طلب جديد", "Turn them on on the cashier's or owner's phone to get an alert for every new order")}</p>
      </div>
      {state === "on" && <button type="button" onClick={disable} className="inline-flex min-h-11 items-center gap-2 rounded-xl border px-4 text-sm font-bold">{L("إيقاف على هذا الجهاز", "Turn off on this device")}</button>}
      {(state === "off" || state === "busy") && <button type="button" onClick={enable} disabled={state === "busy"} aria-busy={state === "busy"} className={`inline-flex min-h-11 items-center gap-2 rounded-xl px-4 text-sm font-black disabled:opacity-70 ${tone === "cashier" ? "bg-[var(--cashier-ink)] text-[var(--cashier-button-text)]" : "bg-[#3A2117] text-white"}`}>
        {state === "busy" ? <LoaderCircle size={16} className="animate-spin" aria-hidden="true" /> : <BellRing size={16} aria-hidden="true" />}{state === "busy" ? L("جار التفعيل", "Turning on") : L("تفعيل الإشعارات", "Turn on notifications")}</button>}
    </div>
    {message && <p role="status" className="mt-3 text-sm font-bold">{message}</p>}
  </section>;
}
