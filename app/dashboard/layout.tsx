import type { Metadata } from "next";
import { AldeemCleanDashboard } from "@/components/dashboard/aldeem-clean-dashboard";
import { aldeemCostCenters } from "@/lib/aldeem/cost-center-directory";
import { loadPackDirectory } from "@/app/actions/aldeem-packaging";
import { DashboardAppLayout } from "@/components/dashboard/dashboard-app-layout";
import { recordCurrentBrandDashboardEntry } from "@/lib/data/operation-events";
import { getCurrentMaintenanceSession } from "@/lib/platform/maintenance";
import { IBM_Plex_Sans_Arabic } from "next/font/google";
import { after } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getDashboardCafeContext, requirePlatformAdmin } from "@/lib/data/cafes";
import { redirect } from "next/navigation";
import { headers } from "next/headers";
import { fetchOwnerDashboardShellAction } from "@/app/actions/dashboard-shell";
import { brandStaffLandingPath, brandStaffPathAllowed } from "@/lib/staff/brand-staff-access";
import { getCafeFeatureCodes } from "@/lib/data/feature-entitlements";
import { featureCodesAllow } from "@/lib/platform/feature-gates";
import { ManagedBrandBoundary } from "@/components/brands/managed-brand-boundary";
import { BrandCurrencyProvider } from "@/components/currency/brand-currency";
import { currencyForCountry } from "@/lib/currency/account-currency";
import { InterfaceLanguageArea } from "@/components/i18n/interface-language";
import { getInterfaceLanguageChoice } from "@/lib/i18n/server-language";

// Installable web app for the owner: home screen icon and lock-screen notices of coupon orders (user's word of 2026-12-06)
export const metadata: Metadata = { manifest: "/apps/owner.webmanifest", appleWebApp: { capable: true, title: "برندة", statusBarStyle: "default" } };

const dashboardFont = IBM_Plex_Sans_Arabic({
  subsets: ["arabic", "latin"],
  weight: ["400", "500", "600", "700"],
  display: "swap",
  fallback: ["Tahoma", "Arial", "sans-serif"],
});

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  // Finance staff membership never grants access to the brand dashboard.
  const cafe = await getDashboardCafeContext();
  if (!cafe) {
    const admin = await requirePlatformAdmin().catch(() => null);
    redirect(admin ? "/admin/cafes" : "/login");
  }
  // Loco employees open only the sections their owner granted
  if (cafe.staff) {
    const pathname = (await headers()).get("x-branda-pathname") ?? "";
    if (!brandStaffPathAllowed(cafe.staff, pathname)) redirect(brandStaffLandingPath(cafe.staff));
  }
  if (!cafe.staff && cafe.slug === "khayal-aldeem") {
    // The warehouse directory starts reading with the page and streams into the dashboard
    const warehouseDirectory = loadPackDirectory();
    const [maintenance, features] = await Promise.all([getCurrentMaintenanceSession(), getCafeFeatureCodes(cafe.id).catch(() => [])]);
    return <div className={dashboardFont.className}><AldeemCleanDashboard warehouseDirectory={warehouseDirectory} costCenters={aldeemCostCenters} maintenance={!!maintenance} enabledFeatures={features}>{children}</AldeemCleanDashboard></div>;
  }
  const [maintenanceSession, entryClient, initialSnapshot] = await Promise.all([
    getCurrentMaintenanceSession(),
    createClient().catch(() => null),
    fetchOwnerDashboardShellAction().catch(() => null),
  ]);
  // Amounts across the dashboard read in the currency of the brand's registered country. It is read with the
  // signed-in user's own access: the dashboard never uses the service role. Any doubt keeps the riyal wording
  let currency = currencyForCountry(null), firstLanguage: "ar" | "en" | "nb" = "ar";
  try {
    const brand = entryClient ? await entryClient.from("cafes").select("phone_country,default_language").eq("id", cafe.id).maybeSingle() : null;
    const row = brand?.data as { phone_country?: string | null; default_language?: string | null } | null;
    currency = currencyForCountry(row?.phone_country ?? null);
    // The English reading of the dashboard is new: it opens in Arabic for every brand and switches by the
    // sidebar button. Opening it in an English-first brand's language waits until it has been seen on real pages
    void row?.default_language;
    // User's word of 2026-12-06: a Norwegian brand opens its dashboard in Norwegian, with English as the second language
    if (row?.default_language === "nb") firstLanguage = "nb";
  } catch { /* riyal wording, Arabic first */ }
  const languageChoice = await getInterfaceLanguageChoice();
  // Capture request cookies before after(); analytics must not delay page navigation.
  if (entryClient && !cafe.staff) after(() => recordCurrentBrandDashboardEntry("/dashboard", entryClient));

  return (
    <main dir="rtl" className={`${dashboardFont.className} min-h-screen overflow-x-hidden bg-[#FCF8F3] text-[#311912]`}>
      {cafe.managementUserId && <ManagedBrandBoundary userId={cafe.managementUserId} brandId={cafe.id} />}
      {cafe.managementName && <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E7DBD1] bg-white px-5 py-3 text-sm"><span>{cafe.managementName} <span className="mx-2" aria-hidden="true">/</span><strong>{cafe.name}</strong></span><a href="/brands" className="rounded-lg bg-[#713B26] px-4 py-3 font-semibold text-white focus-visible:outline-2 focus-visible:outline-offset-2">تبديل العلامة</a></div>}
      <InterfaceLanguageArea initialChoice={languageChoice} firstLanguage={firstLanguage}>
      <DashboardAppLayout
        initialSnapshot={initialSnapshot}
        maintenanceSession={
          maintenanceSession
            ? {
                cafeName: maintenanceSession.cafeName,
                maintenanceAccountNumber: maintenanceSession.maintenanceAccountNumber,
                expiresAt: maintenanceSession.expiresAt,
              }
            : null
        }
      >
        <BrandCurrencyProvider currency={currency}>{children}</BrandCurrencyProvider>
      </DashboardAppLayout>
      </InterfaceLanguageArea>
    </main>
  );
}
