/**
 * Brands whose subscription a platform administrator may price, create and pay from inside the brand's maintenance
 * workspace, as its owner does (user's word of 2026-12-10, لاونج مكناس only). The database holds the same list in
 * public.subscription_maintenance_payer and checks the administrator's open maintenance session itself
 */
const MAINTENANCE_SUBSCRIPTION_PAYERS = new Set(["e426ea06-d2cb-4a64-9537-5575f52196ba"]);

export function maintenancePaysSubscription(cafeId: string | null | undefined, role: string | null | undefined) {
  return role === "platform_admin" && !!cafeId && MAINTENANCE_SUBSCRIPTION_PAYERS.has(cafeId);
}

/** The owner, or an administrator allowed to pay for this brand in maintenance */
export function maySubscribeAndPay(cafeId: string | null | undefined, role: string | null | undefined) {
  return role === "owner" || maintenancePaysSubscription(cafeId, role);
}
