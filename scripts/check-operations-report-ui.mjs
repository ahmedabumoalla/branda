import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import ts from "typescript";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
const require = createRequire(import.meta.url);
const cache = new Map();
function load(file, stubs = {}, modules = cache) {
  if (modules.has(file)) return modules.get(file);
  const loadedModule = { exports: {} }; modules.set(file, loadedModule.exports);
  const localRequire = id => {
    if (Object.hasOwn(stubs, id)) return stubs[id];
    if (id.endsWith(".css")) return new Proxy({}, { get: (_, key) => key });
    if (id === "@/app/actions/operations-report") return { loadOperationsReportAction: async () => ({ ok: false, message: "Unavailable" }) };
    if (id.startsWith("@/")) { const base = path.resolve(id.slice(2)); return load(fs.existsSync(`${base}.tsx`) ? `${base}.tsx` : `${base}.ts`, stubs, modules); }
    return require(id);
  };
  const output = ts.transpileModule(fs.readFileSync(file, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText;
  new Function("require", "module", "exports", output)(localRequire, loadedModule, loadedModule.exports);
  modules.set(file, loadedModule.exports); return loadedModule.exports;
}
const api = load(path.resolve("lib/analytics/operations-report.ts"));
const { OperationsReportPage } = load(path.resolve("components/admin/pages/operations-report-page.tsx"));
const { defaultReportFilters: defaults, filterReportBrands: filter, reportMetrics, reportPeriodSchema } = api;
const { BRAND_COUNTRIES } = load(path.resolve("lib/auth/brand-phone.ts"));
const brands = Array.from({ length: 31 }, (_, index) => ({ id: `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`, name: index === 0 ? "مَقْهَى ألوان" : `Brand ${String(index).padStart(2, "0")}`, slug: `brand-${index}`, status: "active", subscriptionStatus: index % 2 ? "expired" : "active", planName: "Pro", subscribed: index % 2 === 0, expiresAt: null, features: index % 2 ? ["menu"] : ["loyalty", "menu"], lastStorefrontVisit: null, lastMenuVisit: null, periodLastStorefrontVisit: null, periodLastMenuVisit: null, metrics: Object.fromEntries(reportMetrics.map(metric => [metric, index])) }));
assert.equal(filter(brands, { ...defaults, query: "مقهي الوان" })[0].id, brands[0].id);
assert.equal(filter(brands, { ...defaults, query: "brand Pro", subscription: "subscribed", feature: "loyalty", conditions: [{ metric: "pagerUses", operator: "gte", value: 10 }, { metric: "loyaltyCards", operator: "lte", value: 16 }] }).length, 4);
assert.deepEqual(filter(brands, { ...defaults, brandId: brands[3].id }).map(brand => brand.id), [brands[3].id]);
assert.equal(filter(brands, { ...defaults, sort: "appleCards", direction: "desc" })[0].metrics.appleCards, 30);
assert.equal(filter(brands, { ...defaults, conditions: [{ metric: "rewardOperations", operator: "eq", value: 21 }] })[0].id, brands[21].id);
assert.equal(filter(brands, { ...defaults, query: "<script>" }).length, 0);
assert.equal(api.totalReportMetrics(brands).loyaltyCards, 465);
for (const country of BRAND_COUNTRIES) {
  const international = brands.map((brand,index) => ({ ...brand, phoneCountry: index % 2 ? country.code : "SA" }));
  assert.equal(filter(international,{...defaults,country:country.code}).length,country.code === "SA" ? 31 : 15);
}
assert.equal(filter(brands,{...defaults,country:"SA"}).length,31);
assert.equal(filter(brands,{...defaults,country:"EG"}).length,0);
assert.equal(reportPeriodSchema.safeParse({ from: "2026-02-30", to: "" }).success, false);
assert.equal(reportPeriodSchema.safeParse({ from: "2026-10-10", to: "2026-10-09" }).success, false);
assert.equal(reportPeriodSchema.safeParse({ from: "2026-10-09", to: "2026-10-09" }).success, true);
assert.equal(reportPeriodSchema.safeParse({ from: "", to: "", injected: true }).success, false);
const date = "2026-10-09T12:00:00Z";
const report = { generatedAt: date, from: null, to: null, menuTrackingSince: date, walletTrackingSince: date, promotionTrackingSince: date, brands };
const html = renderToStaticMarkup(React.createElement(OperationsReportPage, { initialReport: report }));
assert.equal((html.match(/scope="row"/g) || []).length, 11, "10 brands plus total, independent of export scope");
assert.ok(html.includes("٣١ علامة"), "export includes all matching brands");
for (const label of ["دخول لوحة العلامة", "دخول نقطة التشغيل", "بدون اشتراك ساري", "تصدير تقرير PDF", "آخر زيارة للمنيو"]) assert.ok(html.includes(label), label);
assert.equal((html.match(/scope="col"/g) || []).length, 4, "brand and three overview metrics fit the table");
assert.equal((html.match(/aria-label="تفاصيل /g) || []).length, 10);
assert.equal((html.match(/aria-pressed=/g) || []).length, 9);
assert.ok(html.includes("الحملات المجدولة للمستقبل") && html.includes("ولا تُضاف إلى تعذر الإرسال"));
assert.ok(!/زوار الفرع|حسابات الفرع|آخر زيارة للفرع/.test(html));
assert.ok(html.includes('aria-haspopup="dialog"'));
const missing = renderToStaticMarkup(React.createElement(OperationsReportPage, { initialReport: null }));
assert.ok(missing.includes('role="alert"'));
assert.ok(!missing.includes("إجمالي النتائج"), "unavailable data is not rendered as zero totals");
const empty = renderToStaticMarkup(React.createElement(OperationsReportPage, { initialReport: { ...report, brands: [] } }));
assert.ok(empty.includes("لا توجد علامات تطابق"));

function nodes(tree) { if (!tree || typeof tree !== "object") return []; if (Array.isArray(tree)) return tree.flatMap(nodes); return [tree, ...nodes(tree.props?.action), ...nodes(tree.props?.children)]; }
function text(tree) { if (tree == null || typeof tree === "boolean") return ""; if (Array.isArray(tree)) return tree.map(text).join(""); return typeof tree === "object" ? text(tree.props?.children) : String(tree); }
function harness(initial = report) {
  const values = []; let cursor = 0;
  const hooks = { ...React, useState(initialValue) { const slot = cursor++; if (!(slot in values)) values[slot] = initialValue; return [values[slot], next => { values[slot] = typeof next === "function" ? next(values[slot]) : next; }]; }, useRef(initialValue) { const slot = cursor++; if (!(slot in values)) values[slot] = { current: initialValue }; return values[slot]; } };
  const { OperationsReportPage: Page } = load(path.resolve("components/admin/pages/operations-report-page.tsx"), { react: hooks, "@/app/actions/operations-report": { loadOperationsReportAction: async period => ({ ok: true, data: { ...report, from: period.from || null, to: period.to || null } }) } }, new Map());
  return { render() { cursor = 0; return Page({ initialReport: initial }); } };
}
const interactive = harness();
let tree = interactive.render();
nodes(tree).find(node => node.props?.["aria-label"] === `تفاصيل ${brands[1].name}`).props.onClick();
tree = interactive.render();
const details = nodes(tree).find(node => node.type === "dialog");
assert.equal(nodes(details).filter(node => node.type === "dt").length, reportMetrics.length, "all metrics appear in brand details");
nodes(tree).find(node => node.props?.["aria-label"] === `سجل حملات ${brands[1].name}`).props.onClick();
tree = interactive.render();
let dialog = nodes(tree).find(node => node.type === "dialog");
assert.equal(dialog.props["aria-label"], `سجل حملات ${brands[1].name}`);
let history = nodes(dialog).find(node => node.props?.brandId === brands[1].id);
assert.deepEqual([history.props.from, history.props.to], [null, null]);
let opened = 0, closed = 0;
dialog.props.ref({ open: false, showModal() { opened++; } });
assert.equal(opened, 1);
const closeButton = nodes(dialog).find(node => node.type === "button");
assert.equal(closeButton.props.autoFocus, true);
closeButton.props.onClick({ currentTarget: { closest: () => ({ close() { closed++; } }) } });
assert.equal(closed, 1);
const dates = nodes(tree).filter(node => node.type === "input" && node.props.type === "date");
dates[0].props.onChange({ target: { value: "2026-10-01" } }); tree = interactive.render();
nodes(tree).filter(node => node.type === "input" && node.props.type === "date")[1].props.onChange({ target: { value: "2026-10-21" } }); tree = interactive.render();
history = nodes(tree).find(node => node.props?.brandId === brands[1].id);
assert.deepEqual([history.props.from, history.props.to], [null, null], "dirty period inputs never replace loaded report history period");
const oldKey = history.key;
nodes(tree).find(node => node.type === "form").props.onSubmit({ preventDefault() {} });
await Promise.resolve(); await Promise.resolve(); tree = interactive.render();
history = nodes(tree).find(node => node.props?.brandId === brands[1].id);
assert.deepEqual([history.props.from, history.props.to], ["2026-10-01", "2026-10-21"]);
assert.notEqual(history.key, oldKey, "loaded period changes remount history and drop old data");
nodes(tree).find(node => node.type === "dialog").props.onClose(); tree = interactive.render();
assert.ok(!nodes(tree).some(node => node.type === "dialog"));
nodes(tree).find(node => node.type === "input" && node.props.type === "search").props.onChange({ target: { value: "Brand 03" } }); tree = interactive.render();
const footerRow = nodes(nodes(tree).find(node => node.type === "tfoot")).find(node => node.type === "tr");
assert.equal(nodes(footerRow).filter(node => node.type === "td").length, 3);
assert(nodes(footerRow).filter(node => node.type === "td").every(node => text(node) === "٣"), "totals follow filtered brands");
nodes(tree).find(node => node.type === "button" && text(node) === "الطلبات والبيجر").props.onClick();
tree = interactive.render();
assert(text(nodes(tree).find(node => node.type === "thead")).includes("تأكيد الطلبات"));
assert.equal(filter(brands, { ...defaults, conditions: [{ metric: "cashierLogins", operator: "gte", value: 29 }] }).length, 2);
assert.equal(filter(brands, { ...defaults, conditions: [{ metric: "campaignFailed", operator: "gte", value: 29 }] }).length, 2);
assert.equal(filter(brands, { ...defaults, sort: "campaignSent", direction: "desc" })[0].metrics.campaignSent, 30);
console.log("Operations report filters, validation, aggregation and actual React SSR checks passed.");
