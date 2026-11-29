import "server-only";
import { cookies } from "next/headers";
import { cashierLanguageCookie, cashierLocale } from "./language";
export async function getCashierLocale() { return cashierLocale((await cookies()).get(cashierLanguageCookie)?.value); }
/** null when this device never chose a language: the brand's first language then applies. */
export async function getCashierLocaleChoice() { const value = (await cookies()).get(cashierLanguageCookie)?.value; return value ? cashierLocale(value) : null; }
