export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";

import { SalonAnnouncementsEditor } from "@/components/salon/announcements-editor";
import { getSalonAnnouncements } from "@/lib/data/salon";
import { OffersPageClient } from "@/components/dashboard/pages/offers-page";
import { RastOffersPage } from "@/components/dashboard/pages/rast-offers-page";
import { isSupabaseConfigured } from "@/lib/barndaksa/env";
import { getOwnerMenu } from "@/lib/data/menu";
import { getOwnerOffers } from "@/lib/data/offers";
import { getOwnerFeatureCodes } from "@/lib/data/feature-entitlements";
import { featureCodesAllow } from "@/lib/platform/feature-gates";
import { DashboardFeatureBlockedState } from "@/components/dashboard/feature-blocked-state";
import { createClient } from "@/lib/supabase/server";
import { isOwnedMenuAsset } from "@/lib/menu/standalone-menu";
import { requireOwnerCafeContext } from "@/lib/data/cafes";
import { CouponPackagesPage } from "@/components/dashboard/coupons/coupon-packages-page";
import { CouponsPage } from "@/components/dashboard/coupons/coupons-page";
import { readCouponAdmin, readCouponWhatsApp } from "@/lib/data/coupons";
import { couponPushPublicKey } from "@/lib/coupons/push";
import { couponsOpenFor } from "@/lib/coupons/access";

type Props = { searchParams?: Promise<{ view?: string | string[] }> };

/**
 * The offers page. Prepaid packages and coupons (2026-12-06) open here by ?view= for the brands that sell them: the
 * deployment sits near its size limit, so they ride on a page that already reads the brand's data.
 */
export default async function OffersPage({ searchParams }: Props = {}) {
  const view = (await searchParams)?.view;
  if (view === "coupons" || view === "coupon-packages") {
    const cafe = await requireOwnerCafeContext().catch(() => null);
    if (cafe && await couponsOpenFor(cafe.id)) {
      const initial = await readCouponAdmin().catch(() => null);
      if (!initial) return <p className="p-6 text-center font-bold text-red-800" role="alert">تعذر تحميل الكوبونات حدّث الصفحة</p>;
      return view === "coupons" ? <CouponsPage initial={initial} brandName={cafe.name} pushKey={couponPushPublicKey()} whatsapp={await readCouponWhatsApp().catch(() => ({ on: false, linked: false }))} /> : <CouponPackagesPage initial={initial} />;
    }
  }
  if (!isSupabaseConfigured()) {
    return <OffersPageClient initialOffers={[]} initialProducts={[]} configError="قم بإعداد Supabase في ملف البيئة" />;
  }
  const features = await getOwnerFeatureCodes().catch(() => []);
  if (!featureCodesAllow(features, "offers")) return <DashboardFeatureBlockedState title="العروض" />;
  const result = await Promise.all([getOwnerOffers(), featureCodesAllow(features, "menu") ? getOwnerMenu() : Promise.resolve(null), requireOwnerCafeContext()]).catch(() => null);
  if (!result) {
    return <OffersPageClient initialOffers={[]} initialProducts={[]} configError="تعذر تحميل العروض" />;
  }
  const [offers, menu, cafe] = result;
  if (!menu) return <RastOffersPage initialOffers={offers} products={[]} brandName={cafe.name} slug={cafe.slug} />;
  {
    const paths = menu.products.map((product) => product.imageAssetId).filter((path): path is string => Boolean(path && isOwnedMenuAsset(path, menu.cafe.id)));
    const supabase = await createClient();
    const { data: images } = paths.length ? await supabase.storage.from("menu-products").createSignedUrls([...new Set(paths)], 3600) : { data: [] };
    const signed = new Map((images ?? []).filter((image) => !image.error).map((image) => [image.path, image.signedUrl]));
    const products = menu.products.map((product) => ({ ...product, imageDataUrl: signed.get(product.imageAssetId ?? "") || product.imageDataUrl }));
    return <>{cafe.businessCategory === "hair_salons" && <SalonAnnouncementsEditor initial={await getSalonAnnouncements()} services={products.filter(p => p.catalogKind === "service")} />}<RastOffersPage salon={cafe.businessCategory === "hair_salons"} initialOffers={offers} products={products} brandName={cafe.name} slug={cafe.slug} /></>;
  }
}
