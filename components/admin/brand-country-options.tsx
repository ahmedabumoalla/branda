import { BRAND_COUNTRIES } from "@/lib/auth/brand-phone";

export function BrandCountryOptions() {
  return <><option value="">كل الدول</option>{BRAND_COUNTRIES.map(country => <option key={country.code} value={country.code}>{country.name}</option>)}</>;
}
