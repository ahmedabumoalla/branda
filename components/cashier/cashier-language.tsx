"use client";
import { createContext, useContext, useMemo, useSyncExternalStore, type ReactNode } from "react";
import { Languages } from "lucide-react";
import { cashierLanguageCookie, cashierLocale, cashierText, cashierError, type CashierLocale, type CashierMessage } from "@/lib/cashier/language";
import { useBrandCurrency } from "@/components/currency/brand-currency";
import { currencyText } from "@/lib/currency/account-currency";
import s from "./cashier-language.module.css";
import { chooseStaffNorwegian, useNorwegianBrand } from "@/components/i18n/norwegian-layer";

// null: this device has not chosen a language yet
const InitialLocale = createContext<CashierLocale | null>(null);
const BrandLocale = createContext<CashierLocale | null>(null);
const FixedLocale = createContext<CashierLocale | null>(null);
const EmbeddedTranslation = createContext<{ lang: string; labels: Record<string, string> } | undefined>(undefined);
const changeEvent = "branda-cashier-language-change";
let memoryLocale: CashierLocale | null = null;
function readLocale(): CashierLocale | null {
  try {
    const cookie = document.cookie.split("; ").find(value => value.startsWith(cashierLanguageCookie + "="))?.split("=")[1];
    return cookie ? cashierLocale(cookie) : memoryLocale;
  } catch { return memoryLocale; }
}
function subscribe(listener: () => void) {
  window.addEventListener(changeEvent, listener);
  window.addEventListener("storage", listener);
  window.addEventListener("focus", listener);
  return () => { window.removeEventListener(changeEvent, listener); window.removeEventListener("storage", listener); window.removeEventListener("focus", listener); };
}
function selectLocale(locale: CashierLocale) {
  memoryLocale = locale;
  try { document.cookie = `${cashierLanguageCookie}=${locale}; Path=/; Max-Age=31536000; SameSite=Lax${location.protocol === "https:" ? "; Secure" : ""}`; } catch { /* In-memory language switching still works when cookies are blocked */ }
  try { localStorage.setItem(cashierLanguageCookie, locale); } catch { /* Cookie / in-memory selection remains usable */ }
  window.dispatchEvent(new Event(changeEvent));
}
export function useCashierLanguage() {
  const initial = useContext(InitialLocale);
  const fixed = useContext(FixedLocale);
  const translation = useContext(EmbeddedTranslation);
  const stored = useSyncExternalStore(subscribe, readLocale, () => initial);
  // The device's own choice first, then the brand's first language, then Arabic
  const brand = useContext(BrandLocale);
  const locale: CashierLocale = fixed ?? stored ?? brand ?? "ar";
  // Every cashier string passes here, so the brand's currency replaces the riyal in one place
  const currency = useBrandCurrency();
  return useMemo(() => ({ locale, lang: translation?.lang ?? locale, dir: locale === "ar" ? "rtl" as const : "ltr" as const,
    t: (message: CashierMessage) => currencyText(cashierText(locale, message, translation?.labels), currency), errorText: (message: string) => { const result = cashierError(locale, message); return currencyText(translation?.labels[result] ?? result, currency); },
    selectLocale: (next: CashierLocale) => { if (!fixed) selectLocale(next); } }), [locale, fixed, translation, currency]);
}
function LanguageFrame({ children }: { children: ReactNode }) {
  const { lang, dir } = useCashierLanguage();
  return <div lang={lang} dir={dir} className={s.frame}>{children}</div>;
}
/** Placed by a page that knows the brand: its staff open in the brand's first language until they choose another. */
export function CashierBrandLanguage({ locale, fixed = false, children }: { locale: CashierLocale; fixed?: boolean; children: ReactNode }) {
  // fixed: a Norwegian brand keeps its staff on the English wording that Norwegian is read from, whatever this
  // device chose for other brands; its own switch moves between Norwegian and English (2026-12-06)
  const frame = <BrandLocale.Provider value={locale}><LanguageFrame>{children}</LanguageFrame></BrandLocale.Provider>;
  return fixed ? <FixedLocale.Provider value={locale}>{frame}</FixedLocale.Provider> : frame;
}
export function CashierLanguageProvider({ initialLocale, fixedLocale, translation, children }: { initialLocale: CashierLocale | null; fixedLocale?: CashierLocale; translation?: { lang: string; labels: Record<string, string> }; children: ReactNode }) {
  return <InitialLocale.Provider value={initialLocale}><FixedLocale.Provider value={fixedLocale ?? null}><EmbeddedTranslation.Provider value={translation}><LanguageFrame>{children}</LanguageFrame></EmbeddedTranslation.Provider></FixedLocale.Provider></InitialLocale.Provider>;
}
export function CashierLanguageSwitch({ dark = false }: { dark?: boolean }) {
  const { locale, selectLocale } = useCashierLanguage();
  // A Norwegian brand switches its staff between Norwegian and English (user's word of 2026-12-06)
  const norwegian = useNorwegianBrand();
  if (norwegian.brand) {
    const next = norwegian.active ? "English" : norwegian.name;
    return <button type="button" data-no-translate className={`${s.switch} ${dark ? s.dark : ""}`} aria-label={next} title={next} dir="ltr" onClick={() => { if (locale !== "en") selectLocale("en"); chooseStaffNorwegian(!norwegian.active); }}>
      <Languages size={16} strokeWidth={1.7} aria-hidden="true" className={s.icon} />
      <span lang={norwegian.active ? "en" : norwegian.language}>{next}</span>
    </button>;
  }
  const nextLocale = locale === "ar" ? "en" : "ar";
  const label = locale === "ar" ? "التبديل إلى الإنجليزية" : "Switch to Arabic";
  return <button type="button" className={`${s.switch} ${dark ? s.dark : ""}`} aria-label={label} title={label} dir="ltr" onClick={() => selectLocale(nextLocale)}>
    <Languages size={16} strokeWidth={1.7} aria-hidden="true" className={s.icon} />
    <span lang={nextLocale}>{nextLocale === "en" ? "English" : "العربية"}</span>
  </button>;
}
