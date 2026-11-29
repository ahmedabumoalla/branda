import "server-only";
import { cache } from "react";
import { createAdminClient } from "@/lib/supabase/admin";
import type { LoyaltyLanguage } from "@/lib/loyalty/customer-language";

/**
 * The language a brand's customers and staff see first (cafes.default_language): Arabic unless the team set
 * English for the brand. A visitor's own choice (the lang parameter, the cashier's saved language) always wins.
 * Any read problem answers Arabic, so a missing value never breaks a page.
 */
const readLanguage = cache(async (field: "id" | "slug", value: string): Promise<LoyaltyLanguage> => {
  try {
    const { data } = await createAdminClient().from("cafes").select("default_language").eq(field, value).maybeSingle();
    return (data as { default_language?: unknown } | null)?.default_language === "en" ? "en" : "ar";
  } catch { return "ar"; }
});

export const getBrandLanguage = (cafeId: string) => readLanguage("id", cafeId);
export const getBrandLanguageBySlug = (slug: string) => readLanguage("slug", slug);
