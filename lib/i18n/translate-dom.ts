import type dictionaryJson from "./interface-en.json";
import { loadReadingReader, type NorwegianReader } from "./norwegian";
import type { ReadingLanguage } from "./reading-languages";
import { watch } from "./dom-watch";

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
    // The most specific phrase wins: «متبقي على الفترة التجريبية {0} أيام» before «متبقي على {0} {1} أيام»
    patterns.sort((a, b) => b.anchor.length - a.anchor.length);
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

function reading(dictionary: Dictionary, text: string, norwegian?: NorwegianReader, language: string = "en"): string | null {
  // A reading language names countries in its own words (Intl), everything else goes through English
  const english = englishReading(dictionary, text, norwegian ? language : "en");
  if (!english || !norwegian) return english;
  // Norwegian reads the English wording; a phrase it does not know stays English
  const lead = english.slice(0, english.length - english.trimStart().length), tail = english.slice(english.trimEnd().length);
  const read = norwegian(english);
  return read ? lead + read + tail : english;
}

function englishReading(dictionary: Dictionary, text: string, target: string, depth = 0): string | null {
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
      const match = pattern.test.exec(core);
      // What a phrase carries (a business word, a brand's community name) is read too when it is interface wording
      if (match) { english = pattern.english.replace(/\$(\d)/g, (_, place: string) => { const part = match[Number(place)] ?? ""; return dictionary.exact.get(part.trim()) ?? (depth < 1 && /[ء-ي]/.test(part) ? englishReading(dictionary, part, target, depth + 1)?.trim() : null) ?? part; }); break; }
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

/** Starts reading the page in English and returns the function that puts the Arabic back. */
export function readPageInEnglish(root: HTMLElement): Promise<() => void> {
  return readPageIn(root, "en");
}

/** The Arabic page in a reading language (Norwegian, Dutch...): each phrase is read through its English wording. */
export function readPageInReading(root: HTMLElement, language: ReadingLanguage): Promise<() => void> {
  return readPageIn(root, language);
}

async function readPageIn(root: HTMLElement, target: "en" | ReadingLanguage): Promise<() => void> {
  const [dictionary, norwegian] = await Promise.all([loadDictionary(), target !== "en" ? loadReadingReader(target) : Promise.resolve(undefined)]);
  if (target === "en") return watch(root, value => reading(dictionary, value));
  // Norwegian screens show Western digits: amounts and dates formatted for Arabic are rewritten as they appear
  const digits = /[٠-٩٫٬]/;
  const western = (text: string) => text.replace(/[٠-٩]/g, digit => String(digit.charCodeAt(0) - 0x0660)).replace(/٫/g, ",").replace(/٬/g, target === "tr" ? "." : " ");
  return watch(root, value => {
    let read = reading(dictionary, value, norwegian, target);
    if (target === "tr" && !read && !ARABIC.test(value)) {
      const translated = norwegian?.(value);
      if (translated) read = value.replace(value.trim(), () => translated);
    }
    const shown = read ?? value;
    return digits.test(shown) ? western(shown) : read;
  });
}
