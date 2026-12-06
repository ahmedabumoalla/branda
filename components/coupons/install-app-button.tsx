"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { BellRing, Download, X } from "lucide-react";

type InstallPrompt = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: "accepted" | "dismissed" }> };

// Chrome and Edge announce the install offer once, often before the button mounts: it is kept here for the page
let offered: InstallPrompt | null = null;
const listeners = new Set<() => void>();
if (typeof window !== "undefined") {
  window.addEventListener("beforeinstallprompt", event => { event.preventDefault(); offered = event as InstallPrompt; listeners.forEach(listener => listener()); });
  window.addEventListener("appinstalled", () => { offered = null; listeners.forEach(listener => listener()); });
}

/**
 * The owner's and the cashier's web app beside the language switch (user's word of 2026-12-06), so a new coupon
 * order reaches the phone's lock screen. Installs where the browser offers it, shows the steps where it does not
 * (iPhone, Firefox), and once opened as the app points to the notifications switch until they are on.
 */
export function InstallAppButton({ app, en = false, tone = "light" }: { app: "owner" | "cashier"; en?: boolean; tone?: "light" | "dark" }) {
  const L = (arabic: string, english: string) => en ? english : arabic;
  const [mode, setMode] = useState<"hidden" | "install" | "notify">("hidden");
  const [steps, setSteps] = useState(false);
  const [, refresh] = useState(0);

  useEffect(() => {
    const update = () => refresh(value => value + 1);
    listeners.add(update);
    let alive = true;
    (async () => {
      const installed = window.matchMedia("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
      if (!installed) { if (alive) setMode("install"); return; }
      // Inside the app: the button stays only until this device receives order notifications
      const supported = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
      const registration = supported ? await navigator.serviceWorker.getRegistration("/") : undefined;
      const subscribed = Boolean(await registration?.pushManager.getSubscription()) && Notification.permission === "granted";
      if (alive) setMode(supported && !subscribed ? "notify" : "hidden");
    })().catch(() => { if (alive) setMode("hidden"); });
    return () => { alive = false; listeners.delete(update); };
  }, []);

  const look = `inline-flex min-h-10 items-center gap-2 rounded-xl border px-3 text-sm font-bold transition ${tone === "dark" ? "border-white/25 text-white hover:bg-white/10" : "border-[#E8DED5] bg-white text-[#3A2117] hover:bg-[#F7F1EA]"}`;
  if (mode === "hidden") return null;

  if (mode === "notify") {
    const label = L("تفعيل إشعارات الطلبات", "Turn on order notifications");
    // The switch itself lives with the coupons: the owner's coupons page and the cashier's coupon panel
    if (app === "owner") return <Link href="/dashboard/offers?view=coupons#coupon-push-title" data-no-translate className={look}><BellRing size={16} aria-hidden="true" />{label}</Link>;
    return <button type="button" data-no-translate className={look} onClick={() => document.getElementById("coupon-push-title")?.scrollIntoView({ behavior: "smooth", block: "center" })}><BellRing size={16} aria-hidden="true" />{label}</button>;
  }

  async function install() {
    if (!offered) { setSteps(true); return; }
    const prompt = offered;
    offered = null;
    await prompt.prompt().catch(() => undefined);
    const choice = await prompt.userChoice.catch(() => null);
    if (choice?.outcome !== "accepted") offered = prompt;
  }

  const ua = typeof navigator === "undefined" ? "" : navigator.userAgent;
  const ios = /iphone|ipad|ipod/i.test(ua) || (typeof navigator !== "undefined" && navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const android = /android/i.test(ua);
  const page = app === "owner" ? "https://barndaksa.com/dashboard" : "https://barndaksa.com/cashier";
  const where = app === "owner" ? L("في «الكوبونات» من القائمة", "in «Coupons» from the menu") : L("في لوحة الكوبونات", "in the coupon panel");
  const list = ios ? [
    L(`افتح ${page} في سفاري`, `Open ${page} in Safari`),
    L("اضغط زر المشاركة أسفل الشاشة", "Tap the Share button at the bottom of the screen"),
    L("اختر «إضافة إلى الشاشة الرئيسية» ثم «إضافة»", "Choose «Add to Home Screen», then «Add»"),
    L(`افتح التطبيق من أيقونته واضغط «تفعيل الإشعارات» ${where}`, `Open the app from its icon and tap «Turn on notifications» ${where}`),
  ] : android ? [
    L("افتح قائمة المتصفح ⋮ أعلى الشاشة", "Open the browser menu ⋮ at the top"),
    L("اختر «تثبيت التطبيق» أو «إضافة إلى الشاشة الرئيسية»", "Choose «Install app» or «Add to Home screen»"),
    L(`افتح التطبيق من أيقونته واضغط «تفعيل الإشعارات» ${where}`, `Open the app from its icon and tap «Turn on notifications» ${where}`),
  ] : [
    L("اضغط أيقونة التثبيت في شريط العنوان أو اختر «تثبيت» من قائمة المتصفح", "Click the install icon in the address bar or choose «Install» from the browser menu"),
    L(`افتح التطبيق واضغط «تفعيل الإشعارات» ${where}`, `Open the app and click «Turn on notifications» ${where}`),
  ];

  return <>
    <button type="button" data-no-translate className={look} onClick={install} aria-haspopup={offered ? undefined : "dialog"}>
      <Download size={16} aria-hidden="true" />{app === "owner" ? L("تثبيت تطبيق اللوحة", "Install the dashboard app") : L("تثبيت تطبيق الكاشير", "Install the cashier app")}
    </button>
    {steps && <div role="dialog" aria-modal="true" aria-labelledby="install-app-title" data-no-translate dir={en ? "ltr" : "rtl"} className="fixed inset-0 z-[90] grid place-items-center bg-black/40 p-4" onClick={event => { if (event.target === event.currentTarget) setSteps(false); }} onKeyDown={event => { if (event.key === "Escape") setSteps(false); }}>
      <section className="w-full max-w-sm rounded-3xl bg-white p-5 text-[#311912] shadow-xl">
        <div className="flex items-start justify-between gap-3">
          <h2 id="install-app-title" className="text-lg font-black">{L("ثبّت التطبيق على جوالك", "Install the app on your phone")}</h2>
          <button type="button" autoFocus onClick={() => setSteps(false)} aria-label={L("إغلاق", "Close")} className="grid h-9 w-9 shrink-0 place-items-center rounded-full border border-[#E8DED5]"><X size={16} aria-hidden="true" /></button>
        </div>
        <p className="mt-2 text-sm text-[#806A5E]">{L("يوصلك إشعار على شاشة القفل مع كل طلب كوبون جديد", "You get a lock-screen notice for every new coupon order")}</p>
        <ol className="mt-4 grid gap-3 text-sm leading-6">{list.map((step, index) => <li key={step} className="flex gap-3"><span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-[#3A2117] text-xs font-black text-white">{index + 1}</span><span dir="auto">{step}</span></li>)}</ol>
        {ios && <p className="mt-4 rounded-2xl bg-[#F7F1EA] p-3 text-xs leading-5">{L("الإشعارات تحتاج iOS 16.4 أو أحدث", "Notifications need iOS 16.4 or later")}</p>}
      </section>
    </div>}
  </>;
}
