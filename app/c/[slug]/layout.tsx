import { requireStorefrontEnabled } from "@/lib/platform/storefront-availability";
import { headers } from "next/headers";
import { hospitalAccountRouteHeader } from "@/lib/commerce/hospital-account-routing";

import type { Metadata } from "next";
import type { ReactNode } from "react";
import { CafeFaviconController } from "@/components/cafe/cafe-favicon-controller";
import { PublicCafeVisitTracker } from "@/components/cafe/public-cafe-visit-tracker";
import { getPreferredCafeDisplayLogoUrl } from "@/lib/cafe/cafe-display-logo";
import { getCafeBySlug } from "@/lib/data/cafes";
import { getPublicCafeSettings } from "@/lib/data/settings";
import { getPublicCustomIdentity } from "@/lib/data/theme";
import { cachedServerValue } from "@/lib/performance/server-memory-cache";
import { CafeThemePageProvider } from "@/lib/cafe/use-cafe-theme-page";
import { BrandCurrencyProvider } from "@/components/currency/brand-currency";
import { getBrandCurrency } from "@/lib/data/brand-currency";
import { ARAB_ACCOUNT_CURRENCIES } from "@/lib/currency/account-currency";

type Props = {
  children: ReactNode;
  params: Promise<{ slug: string }>;
};

const META_TTL_MS = 10 * 60 * 1000;

function getCafeIconRoute(slug: string) {
  return `/api/public/cafe/${encodeURIComponent(slug)}/favicon`;
}

async function loadCafeMeta(slug: string) {
  const [cafe, settings, identity] = await Promise.all([
    getCafeBySlug(slug).catch(() => null),
    getPublicCafeSettings(slug).catch(() => null),
    getPublicCustomIdentity(slug).catch(() => null),
  ]);

  return { cafe, settings, identity };
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  if (slug === "mind-hospital" && (await headers()).get(hospitalAccountRouteHeader) === "1") {
    return { title: "حسابك لدى MND | MND", robots: { index: false, follow: false }, referrer: "same-origin" };
  }
  requireStorefrontEnabled();
  const normalizedSlug = slug.trim().toLowerCase();
  const { cafe, settings, identity } = await cachedServerValue(
    `public-cafe-layout-meta:${normalizedSlug}`,
    META_TTL_MS,
    () => loadCafeMeta(normalizedSlug),
  );

  const name = settings?.cafeName || cafe?.name || "برندة";
  const iconRoute = getCafeIconRoute(normalizedSlug);
  const displayLogoUrl = getPreferredCafeDisplayLogoUrl(
    settings?.logoDataUrl,
    identity?.legacyLogoDataUrl,
  );

  return {
    title: `${name} | برندة`,
    description: `الفرع الإلكتروني لـ ${name} على منصة برندة`,
    manifest: `/api/pwa/${encodeURIComponent(normalizedSlug)}/manifest.json`,
    icons: {
      icon: [{ url: iconRoute }],
      shortcut: [{ url: `${iconRoute}?shortcut=1` }],
      apple: [{ url: `${iconRoute}?apple=1` }],
    },
    openGraph: {
      title: `${name} | برندة`,
      description: `الفرع الإلكتروني لـ ${name} على منصة برندة`,
      images: [{ url: displayLogoUrl }],
    },
  };
}

export default async function CafeSlugLayout({ children, params }: Props) {
  const { slug } = await params;
  if (slug === "mind-hospital" && (await headers()).get(hospitalAccountRouteHeader) === "1") return children;
  requireStorefrontEnabled();
  // Prices across the storefront read in the currency of the brand's registered country
  const cafe = await getCafeBySlug(slug).catch(() => null);
  const currency = cafe ? await getBrandCurrency(cafe.id).catch(() => ARAB_ACCOUNT_CURRENCIES.SA) : ARAB_ACCOUNT_CURRENCIES.SA;

  return (
    <CafeThemePageProvider slug={slug}>
      <CafeFaviconController slug={slug} />
      <PublicCafeVisitTracker slug={slug} />
      <BrandCurrencyProvider currency={currency}>{children}</BrandCurrencyProvider>
    </CafeThemePageProvider>
  );
}
