/** The interface language a person chose on this device. One cookie serves the home page, sign-in and the dashboard. */
export type InterfaceLanguage = "ar" | "en" | "nb";

export const interfaceLanguageCookie = "branda-language";

/** null when the device has not chosen: the brand's first language, then Arabic, applies. */
export function interfaceLanguageChoice(value: unknown): InterfaceLanguage | null {
  return value === "en" ? "en" : value === "ar" ? "ar" : value === "nb" ? "nb" : null;
}
