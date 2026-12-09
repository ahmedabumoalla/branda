"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import type { PublicLoyaltyLanguage } from "@/lib/loyalty/public-language";
import { useNorwegianBrand } from "@/components/i18n/norwegian-layer";
import s from "./rast-loyalty.module.css";

export function LoyaltyLanguageLink({ language }: { language: PublicLoyaltyLanguage }) {
  const path = usePathname();
  const query = new URLSearchParams(useSearchParams().toString());
  // A Norwegian brand switches between Norwegian and English (user's word of 2026-12-06)
  const norwegian = useNorwegianBrand();
  const next = norwegian.brand && norwegian.language === "tr"
    ? (language === "tr" ? "en" : language === "en" ? "ar" : "tr")
    : norwegian.brand ? (norwegian.active ? "en" : norwegian.language) : language === "en" ? "ar" : "en";
  query.set("lang", next);
  return <Link href={path + "?" + query} scroll={false} prefetch={false} lang={next} hrefLang={next} data-no-translate className={s.menuLink}>{next === "en" ? "English" : next === "ar" ? "العربية" : norwegian.name}</Link>;
}
