// Offline rendering of the real registration, QR poster and membership routes.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";

const require = createRequire(import.meta.url);
const slug = "brand-d08ef904ea60";
const branch = "11111111-2222-4333-8444-555555555555";
const identity = { slug, name: "Çiğköfteci vedat usta", logoUrl: null };
const program = { enabled: true, purchasesRequired: 7, stampLabel: "ختم", cardTitle: "بطاقة الولاء",
  cardSubtitle: "اجمع الأختام واستبدل مكافأتك بسهولة", rewardName: "منتج مجاني", rewardProductName: "",
  terms: "تطبق الشروط والأحكام الخاصة بالعلامة التجارية", appleWalletEnabled: true, googleWalletEnabled: true };
const brand = { cafeId: "test", identity, program };
let customer = false;
let query = new URLSearchParams();
const member = { ...brand, card: { cardCode: "SAMPLE", customerName: "Deneme", stampsInCycle: 2 }, rewards: [], loadedAt: 0 };
const stubs = {
  "server-only": {},
  react: { ...React, cache: fn => fn },
  "next/navigation": { useRouter: () => ({}), useSearchParams: () => query, usePathname: () => "/loyalty/" + slug,
    notFound: () => { throw Error("not found"); } },
  "next/link": ({ prefetch, scroll, children, ...props }) => React.createElement("a", props, children),
  "@/components/analytics/public-page-analytics": { PublicPageAnalytics: () => null },
  "@/lib/analytics/brand-analytics": { loyaltyVisitKind: () => "qr" },
  "@/lib/data/brand-language": { getBrandDisplayLanguageBySlug: async () => "tr" },
  "@/lib/data/brand-phone-country": { getBrandPhoneCountry: async () => "TR" },
  "@/lib/data/brand-currency": { getBrandCurrency: async () => ({ code: "TRY" }) },
  "@/lib/data/loyalty-branches": {},
  "@/lib/auth/rast-loyalty-session": { getLoyaltyCustomerProfile: async () => customer ? {} : null },
  "@/lib/data/loyalty-experience": { getBranchLoyaltyBrand: async () => brand, getLoyaltyMembership: async () => member },
  "@/lib/wallet": { getWalletReadiness: () => ({ apple: true, google: true }) },
  "@/app/actions/loyalty-experience": { enrollLoyaltyAction: () => { throw Error("Unexpected submission"); } },
  "@/lib/cashier/catalog-translation": { englishCatalogText: async s => s, readingCatalogText: async () => { throw Error("Unexpected translation request"); } },
};

const loaded = new Map();
function load(file) {
  const absolute = path.resolve(file);
  if (loaded.has(absolute)) return loaded.get(absolute);
  const exports = {};
  loaded.set(absolute, exports);
  const compiled = ts.transpileModule(fs.readFileSync(absolute, "utf8"), { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true,
  } }).outputText;
  new Function("require", "exports", compiled)(name => {
    if (Object.hasOwn(stubs, name)) return stubs[name];
    if (name.endsWith(".css")) return {};
    if (!name.startsWith("@/") && !name.startsWith(".")) return require(name);
    const base = name.startsWith("@/") ? name.slice(2) : path.resolve(path.dirname(absolute), name);
    return load(base + (fs.existsSync(base + ".ts") ? ".ts" : ".tsx"));
  }, exports);
  return exports;
}

const join = load("app/loyalty/[slug]/page.tsx");
const qr = load("app/loyalty/[slug]/qr/page.tsx");
async function render(page, params) {
  query = new URLSearchParams(params);
  const props = { params: Promise.resolve({ slug }), searchParams: Promise.resolve(params) };
  return renderToStaticMarkup(await page.default(props));
}

const signup = await render(join, {});
for (const part of ['lang="tr"', 'dir="ltr"', "Sadakat programımıza hoş geldiniz", "Cep telefonu numarası", "Türkiye", "damga", "Ücretsiz ürün", "Kartımı aç", "Çiğköfteci Vedat Usta"]) assert.ok(signup.includes(part), part);
assert.doesNotMatch(signup, /[\u0600-\u06ff]/u);
assert.equal((await join.generateMetadata({ params: Promise.resolve({ slug }), searchParams: Promise.resolve({}) })).title, "Sadakat kartı ve ödüller");

const poster = await render(qr, { branch });
assert.match(poster, /Sadakat kartını aç/);
assert.ok(poster.includes("source=qr&amp;lang=tr&amp;branch=" + branch));
const { loyaltyQrPath } = load("lib/loyalty/public-language.ts");
assert.equal(loyaltyQrPath(slug, "tr", branch), "/loyalty/" + slug + "/qr?lang=tr&branch=" + branch);

customer = true;
for (const [lang, label, next] of [["tr", "Cüzdana ekle", "en"], ["en", "Add to", "ar"], ["ar", "تحميل البطاقة إلى", "tr"]]) {
  const html = await render(join, { lang });
  assert.ok(html.includes('lang="' + lang + '"'));
  assert.ok(html.includes(label), label);
  for (const wallet of ["apple", "google"]) assert.ok(html.includes("/api/wallet/" + wallet + "/SAMPLE?lang=" + lang));
  assert.ok(html.includes("lang=" + next));
  if (lang === "tr") {
    assert.ok(html.includes("Sıradaki ödülünüz için 5 damga kaldı"));
    assert.ok(html.includes("Markanın şartları ve koşulları geçerlidir"));
    assert.doesNotMatch(html, /[\u0600-\u06ff]/u);
  }
}
const digital = load("components/loyalty/public-loyalty-card-view.tsx").PublicLoyaltyCardView;
const html = renderToStaticMarkup(React.createElement(digital, { language: "tr", cardCode: "SAMPLE", cafeName: "Çiğköfteci Vedat Usta",
  cafeHref: "/menu/" + slug, backHref: "/loyalty/" + slug, cardTitle: "Sadakat kartı", cardSubtitle: "Damga toplayın", rewardName: "Ücretsiz ürün",
  required: 7, lit: 2, availableRewards: 0, loyaltyUnitLit: "أختام", loyaltyUnitPlural: "زيارات", pointsEnabled: false }));
for (const part of ["Sadakat kartı", "Ücretsiz ürün için 5 damga kaldı", "Toplanan damga", "Geri", "Kullanılabilir ödüller"]) assert.ok(html.includes(part), part);
assert.doesNotMatch(html, /[\u0600-\u06ff]/u);
console.log("Passed Turkish registration, QR, sample member card, TR/EN/AR switching and both wallet links");
