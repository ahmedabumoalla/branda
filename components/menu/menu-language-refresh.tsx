"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { InterfaceLanguageToggle, useInterfaceLanguage } from "@/components/i18n/interface-language";

/**
 * The language switch of a bilingual menu: the interface wording switches at once, and the page is read again
 * so the brand's own product names arrive in the chosen language too.
 */
export function MenuLanguageSwitch({ rendered }: { rendered: "ar" | "en" }) {
  const language = useInterfaceLanguage();
  const router = useRouter();
  useEffect(() => { if ((language === "en" ? "en" : "ar") !== rendered) router.refresh(); }, [language, rendered, router]);
  return <div style={{ position: "fixed", insetBlockEnd: "1rem", insetInlineStart: "1rem", zIndex: 60 }}><InterfaceLanguageToggle /></div>;
}
