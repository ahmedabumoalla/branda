import "server-only";
import { norwegianReader, type NorwegianReader } from "./norwegian";
import type { ReadingLanguage } from "./reading-languages";
import { turkishWalletText } from "@/lib/wallet/turkish";

/**
 * Server-side Norwegian reading of English wording (wallet passes). The dictionary is served from the CDN and read
 * once per instance, never bundled: bundled, it sat in every server function that touches wallets and broke the
 * deployment size limit (2026-12-06).
 */
const readers = new Map<ReadingLanguage, Promise<NorwegianReader>>();
export function serverReadingReader(language: ReadingLanguage): Promise<NorwegianReader> {
  const origin = (process.env.NEXT_PUBLIC_APP_URL?.trim() || process.env.APP_URL?.trim() || "https://barndaksa.com").replace(/\/+$/, "");
  let reader = readers.get(language);
  if (!reader) {
    reader = fetch(`${origin}/i18n/interface-${language}.json`, { cache: "force-cache", signal: AbortSignal.timeout(5000) })
      .then(response => { if (!response.ok) throw new Error("READING_DICTIONARY_UNAVAILABLE"); return response.json(); })
      .then(dictionary => norwegianReader(dictionary as Record<string, string>))
      .catch(error => { readers.delete(language); throw error; });
    readers.set(language, reader);
  }
  return reader;
}

/** The brand's language when the dictionary answers, else the English wording stays: a pass is never refused for it */
export async function readingTextReader(language: ReadingLanguage): Promise<NorwegianReader> {
  if (language === "tr") return turkishWalletText;
  return serverReadingReader(language).catch(() => () => null);
}

const TEXT_KEYS = new Set(["label", "value", "header", "body", "string", "changeMessage", "description", "logoText", "organizationName"]);

/** A wallet pass or object with its English wording read in Norwegian; identifiers, links and numbers are left as they are */
export function inNorwegian<T>(input: T, read: NorwegianReader, language: ReadingLanguage = "nb"): T {
  const walk = (value: unknown, key?: string): unknown => {
    if (key === "barcode" || key === "sourceUri") return value;
    if (typeof value === "string") {
      if (key === "language" && value === "en") return language;
      return key && TEXT_KEYS.has(key) ? read(value) ?? value : value;
    }
    if (Array.isArray(value)) return value.map(item => walk(item));
    if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([name, item]) => [name, walk(item, name)]));
    return value;
  };
  return walk(input) as T;
}
