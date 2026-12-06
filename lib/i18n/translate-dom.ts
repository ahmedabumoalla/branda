import type dictionaryJson from "./interface-en.json";
import { loadNorwegianReader, type NorwegianReader } from "./norwegian";

/**
 * The English interface is a reading of the Arabic one. The pages are written and rendered in Arabic; when a person
 * chooses English, the interface text on screen is replaced with its English reading from interface-en.json and kept
 * in step as the page changes. A phrase without an English reading stays Arabic, and so does everything a brand or
 * a customer wrote, because only phrases that exist in the source are in the dictionary.
 *
 * Only text and four attributes are touched. Elements are never added, moved or removed, so React keeps working
 * on the same nodes. Loaded on demand, so Arabic readers never download it.
 */
type Pattern = { test: RegExp; english: string; anchor: string };
type Dictionary = { exact: Map<string, string>; patterns: Pattern[] };

const ARABIC = /[ء-ي]/;
const ATTRIBUTES = ["placeholder", "title", "aria-label", "alt"] as const;
const SKIPPED = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "TEXTAREA", "CODE", "PRE"]);

let loading: Promise<Dictionary> | null = null;
function loadDictionary(): Promise<Dictionary> {
  loading ??= import("./interface-en.json").then(module => {
    const source = (module as { default: typeof dictionaryJson }).default as Record<string, string>;
    const exact = new Map<string, string>(), patterns: Pattern[] = [];
    for (const [arabic, english] of Object.entries(source)) {
      if (!english || english === arabic) continue;
      if (!/\{\d\}/.test(arabic)) { exact.set(arabic, english); continue; }
      // «قبل {0} دقيقة» matches «قبل 5 دقيقة» and carries the 5 into its English reading
      const parts = arabic.split(/\{\d\}/);
      const order = [...arabic.matchAll(/\{(\d)\}/g)].map(match => Number(match[1]));
      const test = new RegExp("^" + parts.map(part => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("(.+?)") + "$");
      const anchor = [...parts].sort((a, b) => b.length - a.length)[0].trim();
      if (anchor.length < 2) continue;
      patterns.push({ test, anchor, english: english.replace(/\{(\d)\}/g, (_, place) => `$${order.indexOf(Number(place)) + 1}`) });
    }
    return { exact, patterns };
  });
  return loading;
}

// The platform's own names for the Arab countries, then every region as this device names it in Arabic
const ARAB_COUNTRIES: Record<string, string> = {
  "السعودية": "Saudi Arabia", "الإمارات": "United Arab Emirates", "البحرين": "Bahrain", "الكويت": "Kuwait", "عُمان": "Oman", "قطر": "Qatar",
  "اليمن": "Yemen", "الأردن": "Jordan", "فلسطين": "Palestine", "لبنان": "Lebanon", "سوريا": "Syria", "العراق": "Iraq", "مصر": "Egypt",
  "السودان": "Sudan", "ليبيا": "Libya", "تونس": "Tunisia", "الجزائر": "Algeria", "المغرب": "Morocco", "موريتانيا": "Mauritania",
  "الصومال": "Somalia", "جيبوتي": "Djibouti", "جزر القمر": "Comoros",
};
let regions: Map<string, string> | null = null;
let regionsIn = "en";
function regionName(arabic: string, target = "en"): string | undefined {
  if (!regions || regionsIn !== target) {
    regions = new Map(); regionsIn = target;
    try {
      const inArabic = new Intl.DisplayNames(["ar"], { type: "region" }), inEnglish = new Intl.DisplayNames([target], { type: "region" });
      for (let first = 65; first <= 90; first++) for (let second = 65; second <= 90; second++) {
        const code = String.fromCharCode(first, second);
        let name: string | undefined;
        try { name = inArabic.of(code); } catch { continue; }
        if (name && name !== code) regions.set(name, inEnglish.of(code) ?? code);
      }
    } catch { /* the Arab list below still serves */ }
    if (target === "en") for (const [name, english] of Object.entries(ARAB_COUNTRIES)) regions.set(name, english);
  }
  return regions.get(arabic);
}

function reading(dictionary: Dictionary, text: string, norwegian?: NorwegianReader): string | null {
  const english = englishReading(dictionary, text, norwegian ? "nb" : "en");
  if (!english || !norwegian) return english;
  // Norwegian reads the English wording; a phrase it does not know stays English
  const lead = english.slice(0, english.length - english.trimStart().length), tail = english.slice(english.trimEnd().length);
  const read = norwegian(english);
  return read ? lead + read + tail : english;
}

function englishReading(dictionary: Dictionary, text: string, target: "en" | "nb"): string | null {
  if (!ARABIC.test(text)) return null;
  const core = text.replace(/\s+/g, " ").trim();
  if (core.length < 2 || core.length > 400) return null;
  const lead = text.slice(0, text.length - text.trimStart().length), tail = text.slice(text.trimEnd().length);
  let english = dictionary.exact.get(core);
  if (!english) {
    // The same phrase followed by a colon, an asterisk or an ellipsis
    const mark = /[\s]*[:：*…]+$/.exec(core);
    if (mark) { const base = dictionary.exact.get(core.slice(0, mark.index)); if (base) english = base + mark[0]; }
  }
  if (!english) {
    for (const pattern of dictionary.patterns) {
      if (!core.includes(pattern.anchor)) continue;
      if (pattern.test.test(core)) { english = core.replace(pattern.test, pattern.english); break; }
    }
  }
  if (!english) english = regionName(core, target);
  if (!english) {
    // «السعودية (+966)»: the name is read, what follows in brackets stays
    const bracket = /^(.+?)(\s*\([^()]*\))$/.exec(core);
    if (bracket) { const head = dictionary.exact.get(bracket[1]) ?? regionName(bracket[1], target); if (head) english = head + bracket[2]; }
  }
  return english ? lead + english + tail : null;
}

// React marks every element it has attached to with its own property. Server-rendered text whose element does not
// carry it yet is still waiting to hydrate and is left alone until it does.
let reactMark: string | null = null;
function attached(element: Element | null): boolean {
  if (!element) return false;
  if (!reactMark) reactMark = Object.keys(element).find(key => key.startsWith("__reactFiber$") || key.startsWith("__reactProps$")) ?? null;
  return reactMark !== null && reactMark in element;
}

/** Starts reading the page in English and returns the function that puts the Arabic back. */
export function readPageInEnglish(root: HTMLElement): Promise<() => void> {
  return readPageIn(root, "en");
}

/** The Arabic page in Norwegian: each phrase is read through its English wording. */
export function readPageInNorwegian(root: HTMLElement): Promise<() => void> {
  return readPageIn(root, "nb");
}

/** A page rendered in English (loyalty, staff screens) read in Norwegian */
export async function readEnglishPageInNorwegian(root: HTMLElement): Promise<() => void> {
  const norwegian = await loadNorwegianReader();
  return watch(root, value => {
    if (!/[A-Za-z]{2}/.test(value)) return null;
    const lead = value.slice(0, value.length - value.trimStart().length), tail = value.slice(value.trimEnd().length);
    const read = norwegian(value);
    return read ? lead + read + tail : null;
  });
}

async function readPageIn(root: HTMLElement, target: "en" | "nb"): Promise<() => void> {
  const [dictionary, norwegian] = await Promise.all([loadDictionary(), target === "nb" ? loadNorwegianReader() : Promise.resolve(undefined)]);
  if (target === "en") return watch(root, value => reading(dictionary, value));
  // Norwegian screens show Western digits: amounts and dates formatted for Arabic are rewritten as they appear
  const digits = /[٠-٩٫٬]/;
  const western = (text: string) => text.replace(/[٠-٩]/g, digit => String(digit.charCodeAt(0) - 0x0660)).replace(/٫/g, ",").replace(/٬/g, " ");
  return watch(root, value => {
    const read = reading(dictionary, value, norwegian);
    const shown = read ?? value;
    return digits.test(shown) ? western(shown) : read;
  });
}

function watch(root: HTMLElement, read: (value: string) => string | null): () => void {
  const originalText = new WeakMap<Text, string>(), shownText = new WeakMap<Text, string>();
  const originalAttributes = new WeakMap<Element, Map<string, string>>(), shownAttributes = new WeakMap<Element, Map<string, string>>();
  const skipped = (element: Element | null) => !element || SKIPPED.has(element.tagName) || Boolean(element.closest("[data-no-translate],[contenteditable='true']"));

  function text(node: Text) {
    const value = node.nodeValue ?? "";
    if (shownText.get(node) === value || skipped(node.parentElement) || !attached(node.parentElement)) return;
    const english = read(value);
    if (!english) return;
    originalText.set(node, value); shownText.set(node, english);
    node.nodeValue = english;
  }
  function attributes(element: Element) {
    if (skipped(element) || !attached(element)) return;
    for (const name of ATTRIBUTES) {
      const value = element.getAttribute(name);
      if (!value || shownAttributes.get(element)?.get(name) === value) continue;
      const english = read(value);
      if (!english) continue;
      if (!originalAttributes.has(element)) { originalAttributes.set(element, new Map()); shownAttributes.set(element, new Map()); }
      originalAttributes.get(element)!.set(name, value); shownAttributes.get(element)!.set(name, english);
      element.setAttribute(name, english);
    }
  }
  function tree(node: Node) {
    if (node.nodeType === Node.TEXT_NODE) { text(node as Text); return; }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const element = node as Element;
    attributes(element);
    element.querySelectorAll("[placeholder],[title],[aria-label],[alt]").forEach(attributes);
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    for (let current = walker.nextNode(); current; current = walker.nextNode()) text(current as Text);
  }

  tree(root);
  // Parts of the page that hydrate late give no signal: look again a few times, and once everything has loaded
  const later = [250, 800, 2000, 5000].map(delay => window.setTimeout(() => tree(root), delay));
  const loaded = () => tree(root);
  window.addEventListener("load", loaded);
  const observer = new MutationObserver(changes => {
    for (const change of changes) {
      if (change.type === "characterData") text(change.target as Text);
      else if (change.type === "attributes") attributes(change.target as Element);
      else change.addedNodes.forEach(tree);
    }
  });
  observer.observe(root, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: [...ATTRIBUTES] });

  return () => {
    observer.disconnect();
    later.forEach(timer => window.clearTimeout(timer)); window.removeEventListener("load", loaded);
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let current = walker.nextNode(); current; current = walker.nextNode()) {
      const node = current as Text, original = originalText.get(node);
      // Only where the English we wrote is still there: React may have written newer Arabic since
      if (original !== undefined && node.nodeValue === shownText.get(node)) node.nodeValue = original;
    }
    root.querySelectorAll("[placeholder],[title],[aria-label],[alt]").forEach(element => {
      originalAttributes.get(element)?.forEach((original, name) => { if (element.getAttribute(name) === shownAttributes.get(element)?.get(name)) element.setAttribute(name, original); });
    });
  };
}
