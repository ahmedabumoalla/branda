import arabRules from "@/lib/auth/arab-phone-rules";
import plans from "@/lib/auth/world-phone-plans";
import { worldMobileRules } from "@/lib/loyalty/world-mobile-rules";
import { normalizeInputDigits } from "@/lib/auth/input-digits";

export type BrandPhoneCountry = keyof typeof plans;
export const ARAB_COUNTRY_CODES = ["SA", "AE", "BH", "KW", "OM", "QA", "YE", "JO", "PS", "LB", "SY", "IQ", "EG", "SD", "LY", "TN", "DZ", "MA", "MR", "SO", "DJ", "KM"] as const;
export const ARAB_CALLING_CODES = ["966", "971", "973", "965", "968", "974", "967", "962", "970", "961", "963", "964", "20", "249", "218", "216", "213", "212", "222", "252", "253", "269"] as const;
export type ArabCallingCode = typeof ARAB_CALLING_CODES[number];

const arabMetadata = new Map(arabRules.map(rule => [rule.code, rule]));
const arabNames = new Intl.DisplayNames(["ar"], { type: "region" });
const arabOrder = new Map<string, number>(ARAB_COUNTRY_CODES.map((country, index) => [country, index]));

export const BRAND_COUNTRIES = worldMobileRules.map(([callingCode, region, , mobile]) => {
  const code = region as BrandPhoneCountry;
  const legacy = arabMetadata.get(code);
  const plan = plans[code];
  return {
    code, callingCode, name: legacy?.name ?? arabNames.of(code) ?? code,
    prefix: legacy ? legacy.prefix : plan.prefix,
    pattern: legacy?.pattern ?? mobile,
    example: legacy?.example ?? plan.example,
    placeholder: legacy?.placeholder ?? plan.placeholder,
  };
}).sort((a, b) => (arabOrder.get(a.code) ?? 1000) - (arabOrder.get(b.code) ?? 1000) || a.name.localeCompare(b.name, "ar"));
export const BRAND_COUNTRY_CODES = BRAND_COUNTRIES.map(country => country.code);
export const ARAB_COUNTRIES = BRAND_COUNTRIES.filter(country => arabOrder.has(country.code));

type Country = typeof BRAND_COUNTRIES[number];
type Rule = { country: Country; mobile: RegExp; domesticPrefix: RegExp | null; transform: string | null };
const byCountry = new Map<BrandPhoneCountry, Rule>();
const byCallingCode = new Map<string, Rule[]>();
for (const country of BRAND_COUNTRIES) {
  const legacy = arabMetadata.has(country.code);
  const plan = plans[country.code];
  const prefix = (!legacy && plan.parse) || country.prefix;
  const rule = {
    country, mobile: new RegExp(`^(?:${country.pattern})$`),
    domesticPrefix: prefix ? new RegExp(`^(?:${prefix})`) : null,
    transform: legacy ? null : plan.transform,
  };
  byCountry.set(country.code, rule);
  const group = byCallingCode.get(country.callingCode) ?? [];
  group.push(rule);
  byCallingCode.set(country.callingCode, group);
}

export function isBrandPhoneCountry(value: unknown): value is BrandPhoneCountry {
  return typeof value === "string" && byCountry.has(value as BrandPhoneCountry);
}

export function getBrandCountry(country: BrandPhoneCountry) {
  const rule = byCountry.get(country);
  if (!rule) throw new Error("Unsupported brand country");
  return rule.country;
}

function cleanPhone(input: string): string | null {
  if (typeof input !== "string" || input.length > 64) return null;
  const value = normalizeInputDigits(input).trim().replace(/[\s()-]/g, "");
  return /^\+?\d+$/.test(value) ? value : null;
}

function canonicalNational(digits: string, rule: Rule): string | null {
  const length = rule.country.callingCode.length + digits.length;
  return length <= 15 && rule.mobile.test(digits) ? rule.country.callingCode + digits : null;
}

function nationalPhone(digits: string, rule: Rule): string | null {
  const direct = canonicalNational(digits, rule);
  if (direct || !rule.domesticPrefix) return direct;
  const match = rule.domesticPrefix.exec(digits);
  if (!match?.[0]) return null;
  const transform = rule.transform && match[match.length - 1] ? rule.transform : "";
  return canonicalNational(digits.replace(rule.domesticPrefix, transform), rule);
}

function internationalNational(digits: string, rule: Rule): string | null {
  const direct = canonicalNational(digits, rule);
  const prefix = rule.country.prefix;
  return direct ?? (prefix && digits.startsWith(prefix) ? canonicalNational(digits.slice(prefix.length), rule) : null);
}

function internationalMatches(input: string) {
  const digits = input.replace(/^(?:\+|00)/, "");
  const matches: { code: BrandPhoneCountry; phone: string }[] = [];
  for (let length = 1; length <= 3; length++) {
    const rules = byCallingCode.get(digits.slice(0, length));
    if (!rules) continue;
    const national = digits.slice(length);
    for (const rule of rules) {
      const phone = internationalNational(national, rule);
      if (phone) matches.push({ code: rule.country.code, phone });
    }
    break;
  }
  return matches;
}

/** A shared calling code can identify several regions. Preserve an explicit matching choice. */
export function inferPhoneCountry(input: string, selectedCountry?: BrandPhoneCountry): BrandPhoneCountry | null {
  const value = cleanPhone(input);
  if (!value) return null;
  const matches = internationalMatches(value);
  if (selectedCountry && matches.some(match => match.code === selectedCountry)) return selectedCountry;
  return matches.length === 1 ? matches[0].code : null;
}

/** An unprefixed local number typed into a form should not silently change the country selector. */
export function inferEnteredPhoneCountry(input: string, selectedCountry?: BrandPhoneCountry): BrandPhoneCountry | null {
  const value = cleanPhone(input);
  if (!value) return null;
  const rule = selectedCountry && byCountry.get(selectedCountry);
  if (rule && !/^(?:\+|00)/.test(value) && nationalPhone(value, rule)) return null;
  return inferPhoneCountry(value, selectedCountry);
}

export function normalizeBrandPhone(input: string, country: BrandPhoneCountry): string | null {
  const rule = byCountry.get(country);
  const value = cleanPhone(input);
  if (!rule || !value) return null;
  const digits = value.replace(/^(?:\+|00)/, "");
  if (digits.startsWith(rule.country.callingCode)) {
    const number = internationalNational(digits.slice(rule.country.callingCode.length), rule);
    if (number) return number;
  }
  return value === digits ? nationalPhone(digits, rule) : null;
}

/** A Palestinian brand’s customers also carry +972 numbers. The two Palestinian operators (59 and 56) answer under
 * both codes and stay one identity in the +970 form; Israeli-operator lines, common in the West Bank, keep +972.
 * Mirrors brand_phone_private.normalize_country for PS when other countries are not allowed. */
function palestinianCustomerPhone(value: string): string | null {
  const palestine = byCountry.get("PS" as BrandPhoneCountry), israel = byCountry.get("IL" as BrandPhoneCountry);
  if (!palestine || !israel) return null;
  const digits = value.replace(/^(?:\+|00)/, "");
  const code = israel.country.callingCode;
  let phone = digits.startsWith(code) ? internationalNational(digits.slice(code.length), israel) : null;
  if (!phone && value === digits) phone = nationalPhone(digits, israel);
  if (!phone) return null;
  const national = phone.slice(code.length);
  return palestine.mobile.test(national) ? palestine.country.callingCode + national : phone;
}

/** A customer’s mobile at a brand: the brand’s own country, and for a Palestinian brand the +972 forms too.
 * Staff and owner numbers keep normalizeBrandPhone and normalizeInternationalPhone. */
export function normalizeCustomerPhone(input: string, country: BrandPhoneCountry): string | null {
  const own = normalizeBrandPhone(input, country);
  if (own || country !== "PS") return own;
  const value = cleanPhone(input);
  return value ? palestinianCustomerPhone(value) : null;
}

/** Local staff/owner logins use the account region. An international number keeps its own calling code. */
export function normalizeInternationalPhone(input: string, fallbackCountry: BrandPhoneCountry = "SA"): string | null {
  if (!isBrandPhoneCountry(fallbackCountry)) return null;
  const local = normalizeBrandPhone(input, fallbackCountry);
  if (local) return local;
  const value = cleanPhone(input);
  if (!value) return null;
  const matches = internationalMatches(value);
  const phones = new Set(matches.map(match => match.phone));
  return phones.size === 1 ? matches[0].phone : null;
}

const canonicalPatterns = new Set(BRAND_COUNTRIES.map(country => `${country.callingCode}(?:${country.pattern})`));
export const canonicalBrandMobile = new RegExp(`^(?=[1-9]\\d{3,14}$)(?:${[...canonicalPatterns].join("|")})$`);

/** Auth and provider records already contain an international identity. Never reinterpret it as local. */
export function normalizeAuthPhone(input: string): string | null {
  const digits = cleanPhone(input)?.replace(/^\+/, "");
  return digits && canonicalBrandMobile.test(digits) ? digits : null;
}
