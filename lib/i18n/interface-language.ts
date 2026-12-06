import { isReadingLanguage, type ReadingLanguage } from "./reading-languages";

/** The interface language a person chose on this device. One cookie serves the home page, sign-in and the dashboard. */
export type InterfaceLanguage = "ar" | "en" | ReadingLanguage;

export const interfaceLanguageCookie = "branda-language";

/** null when the device has not chosen: the brand's first language, then Arabic, applies. */
export function interfaceLanguageChoice(value: unknown): InterfaceLanguage | null {
  return value === "en" ? "en" : value === "ar" ? "ar" : isReadingLanguage(value) ? value : null;
}
