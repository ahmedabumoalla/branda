import { OwnerLoyaltyPage } from "@/components/loyalty/owner-loyalty-page";
import { CouponPackagesPage } from "@/components/dashboard/coupons/coupon-packages-page";
import { CouponsPage } from "@/components/dashboard/coupons/coupons-page";
import { requireOwnerCafeContext } from "@/lib/data/cafes";
import { readCouponAdmin } from "@/lib/data/coupons";
import { couponsEnabled } from "@/lib/coupons/config";

type Props = { searchParams?: Promise<{ view?: string | string[] }> };

/**
 * The rewards page. Prepaid packages and coupons (2026-12-06) open here by ?view= for the brands that sell them:
 * the deployment sits near its size limit, so they ride on this page instead of adding routes.
 */
export default async function LoyaltyCardsPage({ searchParams }: Props) {
  const view = (await searchParams)?.view;
  if (view === "coupons" || view === "coupon-packages") {
    const cafe = await requireOwnerCafeContext().catch(() => null);
    if (cafe && couponsEnabled(cafe.id)) {
      const initial = await readCouponAdmin().catch(() => null);
      if (!initial) return <p className="p-6 text-center font-bold text-red-800" role="alert">تعذر تحميل الكوبونات حدّث الصفحة</p>;
      return view === "coupons" ? <CouponsPage initial={initial} brandName={cafe.name} /> : <CouponPackagesPage initial={initial} />;
    }
  }
  return <OwnerLoyaltyPage />;
}
