"use client";

import { createContext, useContext, useEffect, useRef, useSyncExternalStore, type ReactNode } from "react";
import { READING_LANGUAGES, type ReadingLanguage } from "@/lib/i18n/reading-languages";
import s from "./interface-language.module.css";

/**
 * Wraps a page rendered in English (loyalty, staff screens) for a Norwegian brand: while active, the English
 * wording on screen reads in Norwegian and keeps in step as the page changes. User's word of 2026-12-06.
 */
const NorwegianBrand = createContext<{ brand: boolean; active: boolean; language: ReadingLanguage; name: string }>({ brand: false, active: false, language: "nb", name: READING_LANGUAGES.nb.name });
/** brand: the brand's first language is a reading language (Norwegian, Dutch...); active: this page is shown in it now */
export function useNorwegianBrand() { return useContext(NorwegianBrand); }

export function NorwegianLayer({ active, brand = true, language = "nb", children }: { active: boolean; brand?: boolean; language?: ReadingLanguage; children: ReactNode }) {
  const frame = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const reveal = () => frame.current?.removeAttribute("data-interface-pending");
    if (!active) { reveal(); return; }
    let stop: (() => void) | null = null, cancelled = false;
    const spoken = document.documentElement.lang;
    document.documentElement.lang = language;
    import("@/lib/i18n/translate-norwegian").then(module => module.readEnglishPageIn(document.body, language)).then(undo => {
      if (cancelled) undo(); else stop = undo;
    }).catch(() => { /* the page stays English */ }).finally(reveal);
    return () => { cancelled = true; stop?.(); document.documentElement.lang = spoken; };
  }, [active, language]);
  // Hidden for a moment while Norwegian is prepared, so English does not flash first; the stylesheet shows it after two seconds
  return <NorwegianBrand.Provider value={{ brand, active, language, name: READING_LANGUAGES[language].name }}><div ref={frame} className={s.frame} data-interface-pending={active ? "" : undefined} suppressHydrationWarning>{children}</div></NorwegianBrand.Provider>;
}

const staffCookie = (language: ReadingLanguage) => language === "tr" ? "branda-staff-tr" : "branda-staff-norwegian";
const staffEvent = "branda-staff-norwegian-change";
function staffOff(language: ReadingLanguage) {
  try { return document.cookie.split("; ").some(item => item === staffCookie(language) + "=off"); } catch { return false; }
}
function subscribeStaff(listener: () => void) {
  window.addEventListener(staffEvent, listener);
  return () => window.removeEventListener(staffEvent, listener);
}
/** The staff screens of a Norwegian brand: Norwegian until this device switches to English */
export function NorwegianStaffLayer({ language = "nb", children }: { language?: ReadingLanguage; children: ReactNode }) {
  const off = useSyncExternalStore(subscribeStaff, () => staffOff(language), () => false);
  return <NorwegianLayer active={!off} language={language}>{children}</NorwegianLayer>;
}
export function chooseStaffNorwegian(on: boolean, language: ReadingLanguage = "nb") {
  try { document.cookie = `${staffCookie(language)}=${on ? "on" : "off"}; Path=/; Max-Age=31536000; SameSite=Lax${location.protocol === "https:" ? "; Secure" : ""}`; } catch { /* the switch still applies until the page reloads */ }
  window.dispatchEvent(new Event(staffEvent));
}
