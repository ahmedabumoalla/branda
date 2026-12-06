"use client";

import { createContext, useContext, useEffect, useRef, useSyncExternalStore, type ReactNode } from "react";
import s from "./interface-language.module.css";

/**
 * Wraps a page rendered in English (loyalty, staff screens) for a Norwegian brand: while active, the English
 * wording on screen reads in Norwegian and keeps in step as the page changes. User's word of 2026-12-06.
 */
const NorwegianBrand = createContext<{ brand: boolean; active: boolean }>({ brand: false, active: false });
/** brand: the brand's first language is Norwegian; active: this page is shown in Norwegian now */
export function useNorwegianBrand() { return useContext(NorwegianBrand); }

export function NorwegianLayer({ active, brand = true, children }: { active: boolean; brand?: boolean; children: ReactNode }) {
  const frame = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const reveal = () => frame.current?.removeAttribute("data-interface-pending");
    if (!active) { reveal(); return; }
    let stop: (() => void) | null = null, cancelled = false;
    const spoken = document.documentElement.lang;
    document.documentElement.lang = "nb";
    import("@/lib/i18n/translate-norwegian").then(module => module.readEnglishPageInNorwegian(document.body)).then(undo => {
      if (cancelled) undo(); else stop = undo;
    }).catch(() => { /* the page stays English */ }).finally(reveal);
    return () => { cancelled = true; stop?.(); document.documentElement.lang = spoken; };
  }, [active]);
  // Hidden for a moment while Norwegian is prepared, so English does not flash first; the stylesheet shows it after two seconds
  return <NorwegianBrand.Provider value={{ brand, active }}><div ref={frame} className={s.frame} data-interface-pending={active ? "" : undefined} suppressHydrationWarning>{children}</div></NorwegianBrand.Provider>;
}

const staffCookie = "branda-staff-norwegian";
const staffEvent = "branda-staff-norwegian-change";
function staffOff() {
  try { return document.cookie.split("; ").some(item => item === staffCookie + "=off"); } catch { return false; }
}
function subscribeStaff(listener: () => void) {
  window.addEventListener(staffEvent, listener);
  return () => window.removeEventListener(staffEvent, listener);
}
/** The staff screens of a Norwegian brand: Norwegian until this device switches to English */
export function NorwegianStaffLayer({ children }: { children: ReactNode }) {
  const off = useSyncExternalStore(subscribeStaff, staffOff, () => false);
  return <NorwegianLayer active={!off}>{children}</NorwegianLayer>;
}
export function chooseStaffNorwegian(on: boolean) {
  try { document.cookie = `${staffCookie}=${on ? "on" : "off"}; Path=/; Max-Age=31536000; SameSite=Lax${location.protocol === "https:" ? "; Secure" : ""}`; } catch { /* the switch still applies until the page reloads */ }
  window.dispatchEvent(new Event(staffEvent));
}
