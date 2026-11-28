import { BRAND_COUNTRIES, isBrandPhoneCountry, normalizeInternationalPhone, normalizeBrandPhone } from "@/lib/auth/brand-phone";

export { normalizeAuthPhone } from "@/lib/auth/brand-phone";

/** Accept a selected ISO region or a calling code supplied by an older login form. */
export type OwnerPhoneCountry = string;

export function normalizeOwnerPhone(input: string, localCountry: OwnerPhoneCountry = "966"): string | null {
  if (isBrandPhoneCountry(localCountry)) return normalizeInternationalPhone(input, localCountry);
  const regions = BRAND_COUNTRIES.filter(country => country.callingCode === localCountry);
  if (!regions.length) return null;
  const matches = new Set(regions.map(country => normalizeBrandPhone(input, country.code)).filter(Boolean));
  if (matches.size === 1) return matches.values().next().value ?? null;
  if (matches.size > 1) return null;
  return normalizeInternationalPhone(input, regions[0].code);
}
