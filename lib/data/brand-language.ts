import "server-only";
import { cache } from "react";
import { createAdminClient } from "@/lib/supabase/admin";
import type { LoyaltyLanguage } from "@/lib/loyalty/customer-language";
import { isReadingLanguage, type ReadingLanguage } from "@/lib/i18n/reading-languages";
import { isBrandPhoneCountry } from "@/lib/auth/brand-phone";

/**
 * The language a brand's customers and staff see first (cafes.default_language): Arabic unless the team set
 * English for the brand. A visitor's own choice (the lang parameter, the cashier's saved language) always wins.
 * Any read problem answers Arabic, so a missing value never breaks a page.
 */
export type BrandLanguage = "ar" | "en" | ReadingLanguage;
const readBrandLanguage = cache(async (field: "id" | "slug", value: string): Promise<BrandLanguage> => {
  try {
    const { data } = await createAdminClient().from("cafes").select("default_language").eq(field, value).maybeSingle();
    const language = (data as { default_language?: unknown } | null)?.default_language;
    return language === "en" || isReadingLanguage(language) ? language : "ar";
  } catch { return "ar"; }
});
// A reading language (Norwegian, Dutch...) is read from the English pages, so such a brand renders English underneath
const readLanguage = async (field: "id" | "slug", value: string): Promise<LoyaltyLanguage> => (await readBrandLanguage(field, value)) === "ar" ? "ar" : "en";

export const getBrandLanguage = (cafeId: string) => readLanguage("id", cafeId);
export const getBrandLanguageBySlug = (slug: string) => readLanguage("slug", slug);
/** The language the brand's people see first, Norwegian included (user's word of 2026-12-06) */
export const getBrandDisplayLanguage = (cafeId: string) => readBrandLanguage("id", cafeId);
export const getBrandDisplayLanguageBySlug = (slug: string) => readBrandLanguage("slug", slug);

/** Public presentation for a branded staff login. Authentication still uses the employee's own account. */
export const getTurkishCashierEntry = cache(async (slug: string) => {
  if (!/^[a-z0-9][a-z0-9-]{0,99}$/.test(slug)) return null;
  try {
    const { data } = await createAdminClient().from("cafes").select("phone_country")
      .eq("slug", slug).eq("default_language", "tr").in("status", ["active", "published"]).is("deleted_at", null).maybeSingle();
    if (!data) return null;
    return { country: isBrandPhoneCountry(data.phone_country) ? data.phone_country : undefined };
  } catch { return null; }
});
