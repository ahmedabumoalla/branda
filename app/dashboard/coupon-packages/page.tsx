export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";

import { notFound } from "next/navigation";
import { CouponPackagesPage } from "@/components/dashboard/coupons/coupon-packages-page";
import { requireOwnerCafeContext } from "@/lib/data/cafes";
import { readCouponAdmin } from "@/lib/data/coupons";
import { couponsEnabled } from "@/lib/coupons/config";

/** «الباقات والاشتراكات»: prepaid meal packages, opened for the brands in lib/coupons/config.ts (2026-12-06) */
export default async function CouponPackagesRoute() {
  const cafe = await requireOwnerCafeContext().catch(() => null);
  if (!cafe || !couponsEnabled(cafe.id)) notFound();
  const initial = await readCouponAdmin().catch(() => null);
  if (!initial) return <p className="p-6 text-center font-bold text-red-800" role="alert">تعذر تحميل الباقات حدّث الصفحة</p>;
  return <CouponPackagesPage initial={initial} />;
}
