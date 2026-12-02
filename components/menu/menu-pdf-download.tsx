"use client";

import { useRef, useState } from "react";
import { Download } from "lucide-react";
import { menuLoadingBrand } from "@/lib/menu/loading-brands";
import { signatureAsset, type SignatureBrand } from "@/lib/menu/signature-brands";
import type { StandaloneMenu } from "@/lib/menu/standalone-menu";
import { AWJ_ASSETS, AWJ_SLUG } from "@/lib/menu/awj";
import { getContrastText } from "@/lib/cafe/color-contrast";
import { isCommerceBusinessCategory } from "@/lib/commerce/business-category";
import styles from "./menu-pdf-download.module.css";

export function MenuPdfDownload({ menu, brand }: { menu: StandaloneMenu; brand?: SignatureBrand | null }) {
  const busy = useRef(false);
  const [progress, setProgress] = useState("");
  const [notice, setNotice] = useState("");
  if (!menu.products.length || (!isCommerceBusinessCategory(menu.businessCategory) && !menu.products.some(product => product.available))) return null;
  const identity = menuLoadingBrand(menu.slug);
  const paper = brand?.cssVariables?.["--surface"] || menu.appearance?.palette.background || identity?.background || "#faf9f6";

  async function download() {
    if (busy.current) return;
    busy.current = true;
    setProgress("جارٍ تجهيز المنيو");
    setNotice("");
    try {
      const { downloadMenuPdf } = await import("@/lib/export/menu-pdf");
      const surface = document.querySelector("[data-signature]") || document.querySelector("main[dir=rtl]") || document.querySelector("main");
      const css = surface && getComputedStyle(surface);
      const color = (...keys: string[]) => keys.map(key => css?.getPropertyValue(key).trim()).find(value => value && /^#[\da-f]{3,8}$/i.test(value));
      const custom = menu.appearance?.palette;
      const awj = menu.slug === AWJ_SLUG;
      const savedLogo = menu.logoUrl?.includes("/brand/barndaksa-logo-") ? null : menu.logoUrl;
      const displayedMark = Array.from(surface?.querySelectorAll<HTMLImageElement>("header img, section:first-of-type img") || [])
        .find(img => img.alt === menu.name || /(?:logo|wordmark|transparent)/i.test(img.getAttribute("src")?.split("?")[0] || ""));
      const logo = (brand?.variant === "hospital" && signatureAsset(brand.logo)) || savedLogo || (brand?.logo && signatureAsset(brand.logo)) || identity?.logo || displayedMark?.currentSrc;
      const hero = brand?.hero ? (brand.key === "default" ? brand.hero : signatureAsset(brand.hero)) : awj ? AWJ_ASSETS + "/hero.webp" : menu.appearance?.heroUrl;
      const missing = await downloadMenuPdf(menu, {
        logo, hero,
        accent: color("--brand", "--red", "--purple", "--aw-blue", "--accent", "--gold") || custom?.primary || identity?.accent || css?.color || "#354438",
        paper: color("--surface", "--paper") || custom?.background || identity?.background || "#f7f4ee",
      }, setProgress);
      setNotice(missing ? `تم تجهيز الملف وتعذّر تضمين صور ${missing} من الأصناف` : "ملف المنيو جاهز");
    } catch {
      setNotice("تعذّر تجهيز الملف، أعد المحاولة");
    } finally {
      busy.current = false;
      setProgress("");
    }
  }

  return <aside className={styles.bar} dir="rtl" aria-label="تنزيل المنيو" style={{ backgroundColor: paper, color: getContrastText(paper) }}>
    <button type="button" onClick={download} disabled={Boolean(progress)}>
      <Download size={17} aria-hidden="true" />{progress || "تحميل المنيو PDF"}
    </button>
    <span role="status" aria-live="polite">{notice}</span>
  </aside>;
}
