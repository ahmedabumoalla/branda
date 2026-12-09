/**
 * Languages a brand can work in besides Arabic and English (user's word of 2026-12-06: an owner's account opens in
 * their country's language, with English and Arabic as second languages). Each is a reading of the English
 * interface through public/i18n/interface-<code>.json, served from the CDN and never bundled. Adding a language is a
 * dictionary file and one line here
 */
export const READING_LANGUAGES = {
  nb: { name: "Norsk", translate: "no" },
  nl: { name: "Nederlands", translate: "nl" },
  tr: { name: "Türkçe", translate: "tr" },
} as const;

export type ReadingLanguage = keyof typeof READING_LANGUAGES;

export function isReadingLanguage(value: unknown): value is ReadingLanguage {
  return typeof value === "string" && Object.hasOwn(READING_LANGUAGES, value);
}

/** The language code Google Translate uses for owner-written text */
export const translateCode = (language: ReadingLanguage) => READING_LANGUAGES[language].translate;

/** The first language of a new account from its phone's country: a reading language where one exists, Arabic in
 * the Arab world and for +972 numbers, English elsewhere */
const COUNTRY_READING: Record<string, ReadingLanguage> = { NO: "nb", NL: "nl", BE: "nl", SR: "nl" };
export function firstLanguageForCountry(country: string | null | undefined, arab: boolean): "ar" | "en" | ReadingLanguage {
  if (arab || !country) return "ar";
  return COUNTRY_READING[country] ?? "en";
}
