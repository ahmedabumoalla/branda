import "server-only";
import { ARAB_CALLING_CODES, ARAB_COUNTRY_CODES, getBrandCountry, inferPhoneCountry, isBrandPhoneCountry, type BrandPhoneCountry } from "@/lib/auth/brand-phone";

/** How the agent should speak, chosen from the customer's WhatsApp number. */
const DIALECTS: Partial<Record<BrandPhoneCountry, string>> = {
  SA: "اللهجة السعودية البيضاء، مثل: هلا والله، أبشر، كيف نقدر نساعدك، تمام، يعطيك العافية. لا تستخدم كلمة «وش»، وقل «كيف» أو «ايش» بدالها",
  AE: "اللهجة الإماراتية، مثل: هلا وغلا، شو تبا، ان شاء الله، مشكور",
  KW: "اللهجة الكويتية، مثل: هلا والله، شلونك، شنو تبي، تامر أمر",
  QA: "اللهجة القطرية، مثل: هلا والله، شو تبي، أبشر، مشكور",
  BH: "اللهجة البحرينية، مثل: هلا والله، شنو تبي، ان شاء الله، مشكور",
  OM: "اللهجة العمانية، مثل: هلا والله، ايش تبا، ان شاء الله، مشكور",
  YE: "اللهجة اليمنية الخفيفة، مثل: أهلين، ايش تشتي، ابشر، الله يحفظك",
  IQ: "اللهجة العراقية، مثل: هلا بيك، شتحتاج، تدلل، عاشت ايدك",
  JO: "اللهجة الأردنية، مثل: أهلين، شو بتحتاج، تكرم، يعطيك العافية",
  PS: "اللهجة الفلسطينية، مثل: أهلين، شو بتحتاج، تكرم، يعطيك العافية",
  SY: "اللهجة الشامية السورية، مثل: أهلين، شو بتحتاج، تكرم عينك، يسلمو",
  LB: "اللهجة اللبنانية، مثل: أهلين، شو بتحتاج، تكرم، يسلمو",
  EG: "اللهجة المصرية، مثل: أهلاً بحضرتك، تحت أمرك، إزاي نقدر نساعدك، تمام",
  SD: "اللهجة السودانية الخفيفة، مثل: مرحب بيك، دايرين شنو، تمام، تسلم",
  LY: "اللهجة الليبية الخفيفة، مثل: مرحبتين، شن تبي، تمام، يعطيك الصحة",
  TN: "عربية سهلة قريبة من التونسية، ولو كتب العميل بالفرنسية رد بالفرنسية",
  DZ: "عربية سهلة قريبة من الجزائرية، ولو كتب العميل بالفرنسية رد بالفرنسية",
  MA: "عربية سهلة قريبة من المغربية، ولو كتب العميل بالفرنسية رد بالفرنسية",
  MR: "عربية فصحى بسيطة وودودة",
  SO: "عربية فصحى بسيطة وودودة، ولو كتب العميل بلغة ثانية رد بلغته",
  DJ: "عربية فصحى بسيطة وودودة، ولو كتب العميل بلغة ثانية رد بلغته",
  KM: "عربية فصحى بسيطة وودودة، ولو كتب العميل بلغة ثانية رد بلغته",
};

/** User's decision of 2026-11-29: no accounts for these countries for now. Sudan joined them on 2026-11-30, by the user's word. */
const NOT_SERVED = new Set<string>(["YE", "IL", "IR", "SD"]);
const NOT_SERVED_CODES = ["967", "972", "98", "249"];

/** A country code (ISO alpha-2) where accounts can be opened. Unknown or empty counts as served. */
export function isServedCountry(code: string | null | undefined): boolean {
  return !NOT_SERVED.has(String(code ?? "").trim().toUpperCase());
}

const arabicRegions = new Intl.DisplayNames(["ar"], { type: "region" });

/** Arabic name of a country code, in the platform's own wording where it has one. */
export function regionName(code: string | null | undefined): string | null {
  const value = String(code ?? "").trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(value)) return null;
  if (isBrandPhoneCountry(value)) return getBrandCountry(value).name;
  try { return arabicRegions.of(value) ?? null; } catch { return null; }
}

/** The brand's country is confirmed from the number and the location together: true when both are known and differ. */
export function countriesDiffer(phoneCountry: string | null | undefined, locationCountry: string | null | undefined) {
  return Boolean(phoneCountry && locationCountry && phoneCountry.toUpperCase() !== locationCountry.toUpperCase());
}

export type CustomerOrigin = {
  servable: boolean;
  phone: string;
  country: BrandPhoneCountry | null;
  countryName: string;
  inSaudi: boolean;
  speech: string;
};

/** Arab calling codes decide the dialect even when a number's local format is unusual. */
const BY_CALLING_CODE: [string, BrandPhoneCountry][] = ARAB_CALLING_CODES.map((code, index) => [code, ARAB_COUNTRY_CODES[index]]);
const MAIN_REGION: Record<string, BrandPhoneCountry> = { "44": "GB", "7": "RU", "61": "AU" };

/** Palestinian mobiles (Jawwal 59, Ooredoo 56) are often written with +972: they are Palestine's, not Israel's. */
const PALESTINIAN_UNDER_972 = /^972(5[69]\d{7})$/;

/**
 * The number an account is opened on, from what a person typed: digits only, a Saudi local
 * number in its international form, and a Palestinian mobile in its +970 form.
 */
export function accountPhone(raw: string): string | null {
  let digits = String(raw ?? "").replace(/\D/g, "").replace(/^00/, "");
  if (/^05\d{8}$/.test(digits)) digits = "966" + digits.slice(1);
  const palestinian = digits.match(PALESTINIAN_UNDER_972);
  if (palestinian) digits = "970" + palestinian[1];
  return /^[1-9]\d{8,14}$/.test(digits) ? digits : null;
}

export function customerOrigin(chatId: string): CustomerOrigin {
  // A username account (@lid) hides the number: no phone and no country from it
  if (chatId.endsWith("@lid")) return { servable: true, phone: "", country: null, countryName: "غير معروفة من الحساب", inSaudi: false, speech: "رد بنفس لغة العميل ولهجته، ولو كتب بالعربي استخدم عربية بيضاء سهلة" };
  const phone = chatId.replace(/@c\.us$/, "");
  const arab = PALESTINIAN_UNDER_972.test(phone) ? "PS" as BrandPhoneCountry : BY_CALLING_CODE.find(([code]) => phone.startsWith(code))?.[1];
  const main = Object.entries(MAIN_REGION).find(([code]) => phone.startsWith(code))?.[1];
  const country = arab ?? main ?? inferPhoneCountry("+" + phone);
  const countryName = country && isBrandPhoneCountry(country) ? getBrandCountry(country).name : "غير معروفة";
  const speech = country && DIALECTS[country]
    ? DIALECTS[country]!
    : "رد بنفس لغة العميل، ولو كتب بالعربي استخدم عربية بيضاء سهلة";
  const servable = !(country && NOT_SERVED.has(country)) && (country === "PS" || !NOT_SERVED_CODES.some(code => phone.startsWith(code)));
  return { servable, phone, country, countryName, inSaudi: country === "SA", speech };
}

/** True when the country of a number has an Arabic way of speaking above: a first message to it is written in Arabic. */
export function hasArabicDialect(country: BrandPhoneCountry | null): boolean {
  return Boolean(country && DIALECTS[country]);
}
