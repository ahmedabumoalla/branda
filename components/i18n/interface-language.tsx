"use client";

import { createContext, useContext, useEffect, useRef, useSyncExternalStore, type ReactNode } from "react";
import { Languages } from "lucide-react";
import { interfaceLanguageChoice, interfaceLanguageCookie, type InterfaceLanguage } from "@/lib/i18n/interface-language";
import { isReadingLanguage } from "@/lib/i18n/reading-languages";
import s from "./interface-language.module.css";

const changeEvent = "branda-interface-language";
function readChoice(): InterfaceLanguage | null {
  try { return interfaceLanguageChoice(document.cookie.split("; ").find(item => item.startsWith(interfaceLanguageCookie + "="))?.split("=")[1]); }
  catch { return null; }
}
function subscribe(listener: () => void) {
  window.addEventListener(changeEvent, listener); window.addEventListener("focus", listener);
  return () => { window.removeEventListener(changeEvent, listener); window.removeEventListener("focus", listener); };
}
/** Remembers the choice on this device for a year and tells every open area on the page. */
export function chooseInterfaceLanguage(language: InterfaceLanguage) {
  try { document.cookie = `${interfaceLanguageCookie}=${language}; Path=/; Max-Age=31536000; SameSite=Lax${location.protocol === "https:" ? "; Secure" : ""}`; } catch { /* the page still switches until it is reloaded */ }
  window.dispatchEvent(new Event(changeEvent));
}

const Start = createContext<{ choice: InterfaceLanguage | null; first: InterfaceLanguage }>({ choice: null, first: "ar" });

/** The device's own choice, else the brand's first language, else Arabic. */
export function useInterfaceLanguage(): InterfaceLanguage {
  const start = useContext(Start);
  const choice = useSyncExternalStore(subscribe, readChoice, () => start.choice);
  if (choice === "tr" && start.first !== "tr") return start.first;
  return choice ?? start.first;
}

/** For a page that already carries both languages itself: it only needs to know the choice. */
export function InterfaceLanguageStart({ initialChoice = null, firstLanguage = "ar", children }: { initialChoice?: InterfaceLanguage | null; firstLanguage?: InterfaceLanguage; children: ReactNode }) {
  return <Start.Provider value={{ choice: initialChoice, first: firstLanguage }}>{children}</Start.Provider>;
}

/**
 * Wraps an area whose Arabic interface can be read in English: the dashboard, sign-in, registration.
 * initialChoice is what the server read from the cookie; firstLanguage is the brand's own first language.
 */
export function InterfaceLanguageArea({ initialChoice = null, firstLanguage = "ar", children }: { initialChoice?: InterfaceLanguage | null; firstLanguage?: InterfaceLanguage; children: ReactNode }) {
  return <Start.Provider value={{ choice: initialChoice, first: firstLanguage }}><Reader>{children}</Reader></Start.Provider>;
}

function Reader({ children }: { children: ReactNode }) {
  const language = useInterfaceLanguage();
  const frame = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const reveal = () => frame.current?.removeAttribute("data-interface-pending");
    if (language !== "en" && !isReadingLanguage(language)) { reveal(); return; }
    let stop: (() => void) | null = null, cancelled = false;
    // Dialogs open outside this frame, so the whole page is read
    document.documentElement.setAttribute("data-interface-language", language);
    // Screen readers pronounce the page by its language; the layout direction is left as it is
    const spoken = document.documentElement.lang;
    document.documentElement.lang = language;
    import("@/lib/i18n/translate-dom").then(module => language === "en" ? module.readPageInEnglish(document.body) : module.readPageInReading(document.body, language)).then(undo => {
      if (cancelled) undo(); else stop = undo;
    }).catch(() => { /* the page stays Arabic */ }).finally(reveal);
    return () => { cancelled = true; stop?.(); document.documentElement.removeAttribute("data-interface-language"); document.documentElement.lang = spoken; };
  }, [language]);
  // Hidden for a moment while English is prepared, so Arabic does not flash first. The stylesheet shows it by itself after two seconds
  return <div ref={frame} className={s.frame} data-interface-pending={language === "en" || isReadingLanguage(language) ? "" : undefined} suppressHydrationWarning>{children}</div>;
}

/** The switch between Arabic and English. Its own label is never read in the other language. */
const LANGUAGE_NAMES: Record<InterfaceLanguage, string> = { ar: "العربية", en: "English", nb: "Norsk", nl: "Nederlands", tr: "Türkçe" };
const SWITCH_LABELS: Record<InterfaceLanguage, string> = { ar: "التحويل إلى العربية", en: "Switch to English", nb: "Bytt til norsk", nl: "Overschakelen naar Nederlands", tr: "Türkçeye geç" };

export function InterfaceLanguageToggle({ tone = "light", compact = false, responsive = false, className = "" }: { tone?: "light" | "dark"; compact?: boolean; responsive?: boolean; className?: string }) {
  const language = useInterfaceLanguage();
  // A brand in a reading language (Norwegian, Dutch...) cycles it, English, then Arabic; every other brand keeps Arabic and English
  const first = useContext(Start).first;
  const order: InterfaceLanguage[] = isReadingLanguage(first) ? [first, "en", "ar"] : ["ar", "en"];
  const next: InterfaceLanguage = order[(Math.max(0, order.indexOf(language)) + 1) % order.length];
  const label = SWITCH_LABELS[next];
  return <button type="button" data-no-translate dir="ltr" className={`${s.toggle} ${tone === "dark" ? s.dark : ""} ${compact ? s.compact : ""} ${responsive ? s.responsive : ""} ${className}`} aria-label={label} title={label} onClick={() => chooseInterfaceLanguage(next)}>
    <Languages size={17} strokeWidth={1.7} aria-hidden="true" />
    {!compact && <span lang={next}>{LANGUAGE_NAMES[next]}</span>}
  </button>;
}
