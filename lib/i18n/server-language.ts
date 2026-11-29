import "server-only";
import { headers } from "next/headers";
import { interfaceLanguageChoice, interfaceLanguageCookie, type InterfaceLanguage } from "./interface-language";

/** The language this device chose, read from the request's cookie; null when it never chose one. */
export async function getInterfaceLanguageChoice(): Promise<InterfaceLanguage | null> {
  try {
    const cookie = (await headers()).get("cookie") ?? "";
    const value = cookie.split(/;\s*/).find(item => item.startsWith(interfaceLanguageCookie + "="))?.split("=")[1];
    return interfaceLanguageChoice(value);
  } catch { return null; }
}
