export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";

import { OperationalCashierPageClient } from "@/components/dashboard/pages/operational-cashier-page";
import { DashboardFeatureBlockedState } from "@/components/dashboard/feature-blocked-state";
import { isSupabaseConfigured } from "@/lib/barndaksa/env";
import { getOwnerFeatureCodes } from "@/lib/data/feature-entitlements";
import { getTurkishCashierEntry } from "@/lib/data/brand-language";
import {
  getOwnerCashierOperations,
  type CashierOperationsDashboard,
} from "@/lib/data/loyalty-cards";
import { featureCodesAllow } from "@/lib/platform/feature-gates";

const emptyDashboard: CashierOperationsDashboard = {
  cafeId: "",
  cafeSlug: "",
  cafeName: "",
  businessCategory: "cafes_coffee",
  cashiers: [],
  activities: [],
};

export default async function DashboardCashierPage() {
  if (!isSupabaseConfigured()) {
    return (
      <OperationalCashierPageClient
        initialDashboard={emptyDashboard}
        configError="قم بإعداد Supabase في ملف البيئة"
      />
    );
  }

  try {
    const features = await getOwnerFeatureCodes();
    if (!featureCodesAllow(features, "cashier")) {
      return <DashboardFeatureBlockedState title="إدارة الموظفين" />;
    }

    const dashboard = await getOwnerCashierOperations();
    const entry = await getTurkishCashierEntry(dashboard.cafeSlug);
    // Only the services in the brand's plan are offered as employee permissions
    return <OperationalCashierPageClient initialDashboard={dashboard} loginPath={entry ? `/cashier/login?type=loyalty&brand=${encodeURIComponent(dashboard.cafeSlug)}` : undefined} services={{ loyalty: featureCodesAllow(features, "loyalty"), pager: featureCodesAllow(features, "pager") }} />;
  } catch (error) {
    console.error("[DashboardCashierPage]", error);
    return (
      <OperationalCashierPageClient
        initialDashboard={emptyDashboard}
        configError="تعذر تحميل خدمات التشغيل"
      />
    );
  }
}
