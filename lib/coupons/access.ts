import "server-only";
import { couponsEnabled } from "@/lib/coupons/config";
import { getCafeFeatureCodes } from "@/lib/data/feature-entitlements";
import { featureCodesAllow } from "@/lib/platform/feature-gates";

/**
 * Prepaid packages and coupons belong to the loyalty plan (user's word of 2026-12-08): every brand whose loyalty
 * service is active gets them, and they close with it. Aldeem stays out while its account changes are local
 */
export async function couponsOpenFor(cafeId: string | null | undefined): Promise<boolean> {
  if (!cafeId || !couponsEnabled(cafeId)) return false;
  try { return featureCodesAllow(await getCafeFeatureCodes(cafeId), "loyalty"); } catch { return false; }
}
