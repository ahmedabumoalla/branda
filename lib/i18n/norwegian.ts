
/**
 * Norwegian (Bokmål) is a reading of the English interface: public/i18n/interface-nb.json maps each English phrase to its
 * Norwegian wording. The dashboard reads Arabic through English into Norwegian; the loyalty pages, the staff
 * screens and the wallet pass are rendered in English and read into Norwegian. A phrase without a Norwegian
 * reading stays English. User's word of 2026-12-06: Norwegian first, English second for Norway's brands.
 */
import type { ReadingLanguage } from "./reading-languages";

type Template = { test: RegExp; anchor: string; norwegian: string; names: string[] };
export type NorwegianReader = (english: string) => string | null;

const PLACEHOLDER = /\{([^{}\s]{1,24})\}/g;
const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export function norwegianReader(source: Record<string, string>, language?: ReadingLanguage): NorwegianReader {
  const exact = new Map<string, string>(), templates: Template[] = [];
  for (const [english, norwegian] of Object.entries(source as Record<string, string>)) {
    if (!norwegian || norwegian === english) continue;
    const names = [...english.matchAll(PLACEHOLDER)].map(match => match[1]);
    if (!names.length) { exact.set(english.replace(/\s+/g, " ").trim(), norwegian); continue; }
    // «Credited {points} points» matches «Credited 5 points» and carries the 5 into the Norwegian wording
    const parts = english.split(PLACEHOLDER).filter((_, index) => index % 2 === 0);
    const anchor = [...parts].sort((a, b) => b.length - a.length)[0].trim();
    // A short fixed part («{0} card») would catch unrelated phrases such as «Your card»
    if (anchor.length < 3) continue;
    const short = parts.join("").trim().length < 9;
    if (short && language !== "tr") continue;
    const slot = short ? "([0-9٠-٩][0-9٠-٩.,٫٬]*)" : "(.+?)";
    templates.push({ test: new RegExp("^" + parts.map(escape).join(slot) + "$"), anchor, norwegian, names });
  }
  // The most specific phrase wins over a general one that would also match
  templates.sort((a, b) => b.anchor.length - a.anchor.length);
  const read = (english: string): string | null => {
    const core = english.replace(/\s+/g, " ").trim();
    if (core.length < 2 || core.length > 600) return null;
    const found = exact.get(core);
    if (found) return found;
    // The same phrase followed by a colon, an asterisk or an ellipsis
    const mark = /[\s]*[:：*…]+$/.exec(core);
    if (mark) { const base = exact.get(core.slice(0, mark.index)); if (base) return base + mark[0]; }
    for (const template of templates) {
      if (!core.includes(template.anchor)) continue;
      const match = template.test.exec(core);
      if (!match) continue;
      return template.norwegian.replace(PLACEHOLDER, (whole, name: string) => {
        const place = template.names.indexOf(name);
        const part = place >= 0 ? match[place + 1] : undefined;
        // What the phrase carries is read too when it is interface wording («the brjoos community»)
        return part === undefined ? whole : exact.get(part.trim()) ?? read(part) ?? part;
      });
    }
    return null;
  };
  return read;
}

const shared = new Map<ReadingLanguage, Promise<NorwegianReader>>();
const dictionaries = new Map<ReadingLanguage, Promise<Record<string, string>>>();
export function loadReadingDictionary(language: ReadingLanguage): Promise<Record<string, string>> {
  let dictionary = dictionaries.get(language);
  if (!dictionary) {
    dictionary = fetch(`/i18n/interface-${language}.json`)
      .then(response => {
        if (!response.ok) throw new Error("READING_DICTIONARY_UNAVAILABLE");
        return response.json() as Promise<Record<string, string>>;
      })
      .catch(error => { dictionaries.delete(language); throw error; });
    dictionaries.set(language, dictionary);
  }
  return dictionary;
}
/** Loaded on demand, so pages in other languages never download a dictionary. Every reading language (Norwegian,
 * Dutch...) works the same way from its own file */
export function loadReadingReader(language: ReadingLanguage): Promise<NorwegianReader> {
  // Served from the CDN beside the pages, so no bundle carries the dictionary
  let reader = shared.get(language);
  if (!reader) {
    reader = loadReadingDictionary(language).then(dictionary => norwegianReader(dictionary, language)).catch(error => { shared.delete(language); throw error; });
    shared.set(language, reader);
  }
  return reader;
}
export const loadNorwegianReader = () => loadReadingReader("nb");
