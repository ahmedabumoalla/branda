import { redirect } from "next/navigation";
import { StaffWorkspace } from "@/components/cashier/staff-workspace";
import { cashierWorkspaceKey } from "@/lib/cashier/workspace-session";
import { getPagerPage, getStaffPagerContext } from "@/lib/data/pager";
import { cashierBrandSubscriptionEnded, getCashierToken } from "@/lib/data/cashier";
import { StaffSubscriptionEnded } from "@/components/cashier/staff-subscription-ended";
import { CashierServiceUnavailable } from "@/components/cashier/cashier-unavailable";
import { getDegreesBookingStaff, getSalonBookings, isSalonCafe, getSalonDisplayIdentity } from "@/lib/data/salon";
import { hasManagedSalonBookings } from "@/lib/salon/degrees";
import { SalonCashier } from "@/components/salon/salon-cashier";
import { getBrandDisplayLanguage } from "@/lib/data/brand-language";
import { NorwegianStaffLayer } from "@/components/i18n/norwegian-layer";
import { CashierBrandLanguage } from "@/components/cashier/cashier-language";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";
export const metadata = { title: "نداء برندة", robots: { index: false, follow: false } };

export default async function PagerPage() {
  const token = await getCashierToken();
  if (!token) redirect("/cashier/login?next=pager");
  const degrees = await getDegreesBookingStaff().catch(() => null);
  if (degrees) return <SalonCashier showRequests initial={await getSalonBookings({ status: "active" }, "staff", true)} identity={await getSalonDisplayIdentity(degrees.cafeId)} canUseLoyalty={degrees.canUseLoyalty} />;
  const context = await getStaffPagerContext().catch(() => null);
  if (!context) return await cashierBrandSubscriptionEnded() ? <StaffSubscriptionEnded /> : <CashierServiceUnavailable />;
  if (await isSalonCafe(context.cafeId)) return <SalonCashier showRequests={hasManagedSalonBookings(context.cafeId)} initial={await getSalonBookings({ status: "active" }, "staff", true)} identity={await getSalonDisplayIdentity(context.cafeId)} canUseLoyalty={context.canUseLoyalty} />;
  const [initialPage, language] = await Promise.all([getPagerPage({ status: "active" }, "staff"), getBrandDisplayLanguage(context.cafeId)]);
  const workspace = <StaffWorkspace key={cashierWorkspaceKey(token)} sessionKey={cashierWorkspaceKey(token)} initial={{ screen: "pager", context, page: initialPage }} />;
  return language === "tr" ? <NorwegianStaffLayer language="tr"><CashierBrandLanguage locale="en" fixed>{workspace}</CashierBrandLanguage></NorwegianStaffLayer> : workspace;
}
