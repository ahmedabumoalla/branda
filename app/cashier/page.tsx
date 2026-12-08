import { couponsInUse } from "@/lib/data/coupons";
import { CashierCouponPanel } from "@/components/cashier/coupon-panel";
import { couponPushPublicKey } from "@/lib/coupons/push";
import { redirect } from "next/navigation";
import { getLoyaltyBrand, getBranchLoyaltyBrand } from "@/lib/data/loyalty-experience";
import { cashierBrandSubscriptionEnded, getCashierConsole, getCashierToken, getCashierLandingPath, requireCashierSessionContext } from "@/lib/data/cashier";
import { StaffSubscriptionEnded } from "@/components/cashier/staff-subscription-ended";
import { hasManagedSalonBookings } from "@/lib/salon/degrees";
import { getDegreesBookingStaff } from "@/lib/data/salon";
import { RastCashier } from "@/components/rast-loyalty/rast-cashier";
import { PublicServiceUnavailable } from "@/components/public-service-unavailable";
import { StaffWorkspace } from "@/components/cashier/staff-workspace";
import { CashierSessionGuard } from "@/components/cashier/cashier-session-guard";
import { cashierWorkspaceKey } from "@/lib/cashier/workspace-session";
import { BrandCurrencyProvider } from "@/components/currency/brand-currency";
import { getBrandCurrency } from "@/lib/data/brand-currency";
import { getBrandDisplayLanguage, getBrandLanguage } from "@/lib/data/brand-language";
import { NorwegianStaffLayer } from "@/components/i18n/norwegian-layer";
import { isReadingLanguage } from "@/lib/i18n/reading-languages";
import { CashierBrandLanguage } from "@/components/cashier/cashier-language";

export const dynamic = "force-dynamic";
export const maxDuration = 300;
export const revalidate = 0;
export const fetchCache = "force-no-store";

export default async function CashierPage() {
  const landing = await getCashierLandingPath().catch(() => null);
  if (landing === "/pager") redirect(landing);
  const data = await getCashierConsole();

  if (!data) {
    // A valid employee session without service access is not an expired login.
    const session = await requireCashierSessionContext().catch(() => null);
    if (session) return await cashierBrandSubscriptionEnded() ? <StaffSubscriptionEnded /> : <PublicServiceUnavailable />;
    if (await getCashierToken()) {
      redirect("/cashier/session/clear?reason=invalid");
    }
    redirect("/cashier/login");
  }

  const brand = data.cashier.loyaltyBranchId ? await getBranchLoyaltyBrand(data.cafe.slug, data.cashier.loyaltyBranchId) : await getLoyaltyBrand(data.cafe.slug);
  const initialData = { ...data, pointsProgram: brand?.program.pointsProgram };
  const salonBookings = hasManagedSalonBookings(data.cafe.id) && Boolean(await getDegreesBookingStaff().catch(() => null));
  const [currency, firstLanguage, displayLanguage] = await Promise.all([getBrandCurrency(data.cafe.id), getBrandLanguage(data.cafe.id), getBrandDisplayLanguage(data.cafe.id)]);
  // A Norwegian brand's staff work in Norwegian, English underneath (user's word of 2026-12-06)
  // Prepaid coupons: only this page hands the coupon panel to the staff screen (2026-12-06), for a brand that uses them
  const couponPanel = await couponsInUse(data.cafe.id) ? <CashierCouponPanel pushKey={couponPushPublicKey()} /> : undefined;
  const reading = isReadingLanguage(displayLanguage) ? displayLanguage : null;
  const norwegian = (content: React.ReactNode) => reading ? <NorwegianStaffLayer language={reading}>{content}</NorwegianStaffLayer> : content;
  if (data.cafe.businessCategory === "hair_salons") return norwegian(<BrandCurrencyProvider currency={currency}><CashierBrandLanguage locale={firstLanguage} fixed={Boolean(reading)}><CashierSessionGuard /><RastCashier salonBookings={salonBookings} initialData={initialData} identity={brand?.identity} couponPanel={couponPanel} /></CashierBrandLanguage></BrandCurrencyProvider>);
  const token = await getCashierToken();
  if (!token) redirect("/cashier/login");
  return norwegian(<BrandCurrencyProvider currency={currency}><CashierBrandLanguage locale={firstLanguage} fixed={Boolean(reading)}><StaffWorkspace key={cashierWorkspaceKey(token)} sessionKey={cashierWorkspaceKey(token)} initial={{ screen: "loyalty", data: initialData, identity: brand?.identity }} couponPanel={couponPanel} /></CashierBrandLanguage></BrandCurrencyProvider>);
}
