import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import ts from "typescript";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

const dependency = createRequire(import.meta.url);
const events=[];
globalThis.window={dispatchEvent:event=>{events.push(event.type);return true;}};
function load(file, stubs = {}, cache = new Map()) {
  if (cache.has(file)) return cache.get(file);
  const exports = {};
  cache.set(file, exports);
  const output = ts.transpileModule(fs.readFileSync(file, "utf8"), { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true,
  } }).outputText;
  new Function("require", "exports", output)((name) => {
    if (Object.hasOwn(stubs, name)) return stubs[name];
    if (name.endsWith(".css")) return { __esModule: true, default: new Proxy({}, { get: (_, key) => key }) };
    if (name.startsWith("@/") || name.startsWith(".")) {
      const next = name.startsWith("@/") ? path.resolve(name.slice(2)) : path.resolve(path.dirname(file), name);
      return load(fs.existsSync(`${next}.tsx`) ? `${next}.tsx` : `${next}.ts`, stubs, cache);
    }
    return dependency(name);
  }, exports);
  return exports;
}

const access = load(path.resolve("lib/platform/feature-access.ts"));
const durations = load(path.resolve("lib/platform/subscription-durations.ts"));
const plans = [
  { id: "owner_trial_7d", name: "Trial", priceMonthly: 0, active: true, features: ["menu", "settings"], durationUnit: "day", durationCount: 7 },
  { id: "paid", name: "Menu plan", description: "Menu only", priceMonthly: 115, offerEnabled: false, active: true, features: ["menu"], durationOptions: [1, 12] },
  { id: "loyalty", name: "Loyalty plan", description: "Menu and loyalty", priceMonthly: 230, offerEnabled: false, active: true, features: ["menu", "loyalty"], durationOptions: [1, 12] },
];
const request = { id: "00000000-0000-4000-8000-000000000001", planId: "loyalty", planName: "Loyalty plan", amount: 230, durationMonths: 1, status: "awaiting_receipt", createdAt: "2026-10-09T10:00:00Z", receiptChannel: "upload" };
const base = { initialPlans: plans, initialActivePlanId: "owner_trial_7d", initialHistory: [], initialPending: null,
  initialFeatureAccess: access.getEffectiveBrandFeatureAccess(["menu", "settings"]),
  currentSubscription: { id: "current", planId: "owner_trial_7d", status: "trialing", startedAt: "2026-10-09T10:00:00Z", expiresAt: "2026-10-16T10:00:00Z" },
  bankDetails: null, initialRequests: [], customerName: "Test Customer", referenceTime: Date.parse("2026-10-09T10:00:00Z"),
};
function harness(props = {}, actions = {}) {
  const values = []; let index = 0; const calls = []; const previews = []; const effects = new Map(); let queuedEffects = [];
  const hooks = { ...React, useState(initial) { const slot = index++; if (!(slot in values)) values[slot] = typeof initial === "function" ? initial() : initial; return [values[slot], next => { values[slot] = typeof next === "function" ? next(values[slot]) : next; }]; }, useRef(initial) { const slot = index++; if (!(slot in values)) values[slot] = { current: initial }; return values[slot]; },
    useEffect(effect, deps) {
      const slot = index++; const previous = effects.get(slot);
      if (previous && deps?.length === previous.deps?.length && deps.every((item, position) => Object.is(item, previous.deps[position]))) return;
      queuedEffects.push(() => { previous?.cleanup?.(); effects.set(slot, { deps, cleanup: effect() }); });
    },
  };
  const { SubscriptionPageClient } = load(path.resolve("components/dashboard/pages/subscription-page.tsx"), {
    react: hooks, "next/navigation": { useRouter: () => ({ refresh: () => calls.push(["refresh"]) }) },
    "@/lib/performance/dashboard-shell-client": { clearDashboardShellSnapshot: () => calls.push(["clear-cache"]) },
    "@/app/actions/subscription-cancellation": { requestSubscriptionCancellationAction: async () => ({ ok: false, message: "" }) },
    "@/app/actions/subscription": {
      previewBankSubscriptionAction: async (id, months, coupon) => {
        previews.push([id, months, coupon]);
        const pricing = durations.calculateSubscriptionPricing((props.initialPlans ?? plans).find(plan => plan.id === id), months);
        return { ok: true, data: { baseAmount: pricing.baseAmount, annualDiscountAmount: pricing.discountAmount, couponDiscountAmount: 0, totalAmount: pricing.totalAmount, couponCode: null, upgradeCreditAmount: 0, upgradeCredits: [], extendedDays: 0 } };
      },
      createBankSubscriptionRequestAction: async (...args) => { calls.push(["create", ...args]); return { ok: true, data: [request] }; },
      createSubscriptionCheckoutAction: async (...args) => { calls.push(["checkout", ...args]); return { ok: true, data: [] }; },
      uploadSubscriptionReceiptAction: async (id, form) => { calls.push(["upload", id, form.get("receipt")]); return { ok: true, data: [{ ...request, status: "pending_review" }] }; },
      submitSubscriptionWhatsappAction: async id => { calls.push(["whatsapp", id]); return { ok: true, data: [{ ...request, status: "pending_review", receiptChannel: "whatsapp" }] }; },
      refreshSubscriptionRequestsAction: async () => ({ ok: true, data: [{ ...request, status: "approved" }] }), ...actions,
    },
  });
  const view = { calls, previews, values,
    render() { index = 0; const tree = SubscriptionPageClient({ ...base, ...props }); const pendingEffects = queuedEffects; queuedEffects = []; pendingEffects.forEach(effect => effect()); return tree; },
    async flush() { let tree = view.render(); await new Promise(resolve => setTimeout(resolve, 300)); for (let pass = 0; pass < 4; pass++) { await Promise.resolve(); tree = view.render(); } return tree; },
    unmount() { for (const effect of effects.values()) effect.cleanup?.(); effects.clear(); },
  };
  return view;
}
function nodes(tree) { if (!tree || typeof tree !== "object") return []; if (Array.isArray(tree)) return tree.flatMap(nodes); return [tree, ...nodes(tree.props?.children)]; }
function text(tree) { if (tree == null || typeof tree === "boolean") return ""; if (Array.isArray(tree)) return tree.map(text).join(""); return typeof tree === "object" ? text(tree.props?.children) : String(tree); }
function button(tree, label) { return nodes(tree).find(node => node.type === "button" && text(node) === label); }

const component = (tree, name) => nodes(tree).find(node => typeof node.type === "function" && node.type.name === name);
const arabicMoney = new Intl.NumberFormat("ar-SA", { maximumFractionDigits: 2 });

// The page as a trial brand first sees it
const view = harness();
let tree = view.render();
let html = renderToStaticMarkup(tree);
assert.ok(html.includes("أنت الآن في الفترة التجريبية") && html.includes("Trial") && html.includes("إدارة اشتراكك في برندة"));
assert.equal(nodes(tree).filter(node => node.type === "article").length, 2, "trial displayed as current but not offered for purchase");
assert.ok(html.includes("المنيو والمنتجات") && html.includes("الولاء والمكافآت"));
assert.ok(!html.includes("paypal") && !html.includes("Paymob") && !html.includes("التحويل البنكي") && !html.includes("ضريبة"));
assert.equal(button(tree, "متابعة للدفع بالبطاقة").props.disabled, true, "checkout waits for the server's price");
tree = await view.flush();
assert.equal(button(tree, "متابعة للدفع بالبطاقة").props.disabled, false);

// One plan: the single path, exactly as before
await button(tree, "متابعة للدفع بالبطاقة").props.onClick();
assert.deepEqual(view.calls[0], ["create", "paid", 1, undefined, 115, 0, 0]);
assert.ok(renderToStaticMarkup(view.render()).includes("بانتظار الدفع"));

// Two plans in one checkout share one duration: a brand's plans share one end date
const multi = harness({}, { createSubscriptionCheckoutAction: async (items, total) => { multi.calls.push(["checkout", items, total]); return { ok: true, data: [] }; } });
tree = multi.render();
button(tree, "إضافة إلى طلبك").props.onClick();
tree = await multi.flush();
assert.ok(nodes(tree).some(node => node.props?.id === "subscription-coupon") === false, "the coupon goes with one plan only");
const loyaltyStepper = component(tree, "MonthsStepper") && nodes(tree).filter(node => typeof node.type === "function" && node.type.name === "MonthsStepper").find(node => node.props.plan.id === "loyalty");
loyaltyStepper.props.onChange(5);
tree = await multi.flush();
assert.ok(multi.previews.some(([id, months]) => id === "loyalty" && months === 5), "the server prices the months the owner stopped at");
html = renderToStaticMarkup(tree);
const fiveMonths = ["paid", "loyalty"].map(id => durations.calculateSubscriptionPricing(plans.find(plan => plan.id === id), 5).totalAmount);
assert.ok(multi.previews.some(([id, months]) => id === "paid" && months === 5), "changing the months changes every plan of the order");
assert.ok(html.includes(arabicMoney.format(fiveMonths[0] + fiveMonths[1])), "the total is the sum of every plan");
await button(tree, "متابعة للدفع بالبطاقة").props.onClick();
assert.deepEqual(multi.calls.at(-1), ["checkout", [{ planId: "paid", months: 5 }, { planId: "loyalty", months: 5 }], fiveMonths[0] + fiveMonths[1]]);
assert.ok(!multi.calls.some(call => call[0] === "create"), "several plans never go through the single path");

// Months are counted from one to twelve, and the plan's discount applies from three months on
assert.deepEqual(durations.getPlanDurationOptions({ id: "paid" }).map(item => item.months), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
assert.deepEqual(durations.getPlanDurationOptions({ id: "finance" }).map(item => item.months), [1, 3]);
assert.equal(durations.calculateSubscriptionAmount({ priceMonthly: 100, annualDiscountPercent: 20 }, 2), 200);
assert.equal(durations.calculateSubscriptionAmount({ priceMonthly: 100, annualDiscountPercent: 20 }, 3), 240);
assert.equal(durations.calculateSubscriptionAmount({ priceMonthly: 100, annualDiscountPercent: 20 }, 12), 960);
assert.equal(durations.formatSubscriptionDuration(11), "١١ شهرًا");
assert.equal(durations.formatSubscriptionDuration(12), "سنة");
assert.throws(() => durations.calculateSubscriptionAmount({ priceMonthly: 115 }, 13));

// An upgrade bundle replaces the plans it already includes
const plusPlan = { id: "plus", name: "برندة بلس", priceMonthly: 480, active: true, features: ["menu", "loyalty", "marketing_campaigns"], durationOptions: [1, 3], isUpgradeBundle: true };
const bundle = harness({ initialPlans: [...plans, plusPlan] });
tree = bundle.render();
nodes(tree).filter(node => node.type === "button" && text(node) === "إضافة إلى طلبك").at(-1).props.onClick();
tree = bundle.render(); html = renderToStaticMarkup(tree);
assert.ok(html.includes("أزلنا Menu plan من طلبك لأن برندة بلس تشملها"));
assert.ok(nodes(tree).some(node => node.type === "button" && text(node) === "مشمولة في برندة بلس" && node.props.disabled), "a plan the bundle covers cannot be added beside it");

// An open checkout of two plans: one total, one payment, the change button
const group = "77777777-6666-4555-8444-333333333333";
const groupRequests = [
  { id: "00000000-0000-4000-8000-000000000002", planId: "paid", planName: "Menu plan", amount: 115, baseAmount: 115, durationMonths: 1, status: "awaiting_receipt", createdAt: "2026-12-08T10:00:00Z", receiptChannel: "upload", checkoutGroup: group },
  { id: "00000000-0000-4000-8000-000000000001", planId: "loyalty", planName: "Loyalty plan", amount: 690, baseAmount: 690, durationMonths: 3, status: "awaiting_receipt", createdAt: "2026-12-08T10:00:00Z", receiptChannel: "upload", checkoutGroup: group },
];
const cardState = { cafeId: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee", publishableKey: "pk_test_fixture", testMode: true, card: null, renewals: [] };
const open = harness({ initialRequests: groupRequests, cardPayment: cardState }, { cancelSubscriptionRequestAction: async id => { open.calls.push(["cancel", id]); return { ok: true, data: [] }; } });
tree = open.render(); html = renderToStaticMarkup(tree);
assert.ok(html.includes(arabicMoney.format(805)) && html.includes("Menu plan") && html.includes("Loyalty plan"));
const form = component(tree, "MoyasarCardPayment");
assert.equal(form.props.checkoutGroup, group);
assert.equal(form.props.amount, 805);
assert.equal(form.props.requestId, "00000000-0000-4000-8000-000000000001", "the group's first request by the server's order");
assert.deepEqual(form.props.renewals.map(item => item.amount), [115, 690]);
await button(tree, "تغيير الباقة أو المدة").props.onClick();
assert.deepEqual(open.calls[0], ["cancel", "00000000-0000-4000-8000-000000000001"]);
assert.equal(open.previews.length, 0, "an open checkout is not priced again");

// A late price after the page closed changes nothing
let resolveUnmounted;
const unmounted = harness({}, { previewBankSubscriptionAction: () => new Promise(resolve => { resolveUnmounted = resolve; }) });
unmounted.render(); await new Promise(resolve => setTimeout(resolve, 300)); unmounted.unmount();
const before = JSON.stringify(unmounted.values);
resolveUnmounted?.({ ok: true, data: { baseAmount: 115, annualDiscountAmount: 0, couponDiscountAmount: 0, totalAmount: 115, couponCode: null } });
await Promise.resolve(); await Promise.resolve();
assert.equal(JSON.stringify(unmounted.values), before, "unmount cancels late quote state writes");

const css = await fs.promises.readFile("components/dashboard/pages/subscription-page.module.css", "utf8");
const source = await fs.promises.readFile("components/dashboard/pages/subscription-page.tsx", "utf8");
for (const [, className] of source.matchAll(/styles\.([a-zA-Z]+)/g)) assert.ok(css.includes(`.${className}`), `defined ${className}`);
assert.ok(css.includes(":focus-visible") && css.includes("prefers-reduced-motion") && css.includes("max-width: 560px"));
const expiredPage = renderToStaticMarkup(harness({ initialActivePlanId: "", referenceTime: Date.parse("2026-11-01T00:00:00Z") }).render());
assert.ok(expiredPage.includes("انتهت مدة باقتك") && expiredPage.includes("https://wa.me/966508333556") && expiredPage.includes("0508333556"));
console.log("PASS subscription UI: one plan on the single path, several plans in one checkout with one shared duration, one to twelve months, bundle rules, open checkout paid once, change button, late quotes ignored.");
