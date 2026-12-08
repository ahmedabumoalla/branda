import { getBrandFinanceContext } from "@/lib/data/brand-finance";
import { canFinance } from "@/lib/finance/permissions";
import { FinancePeriodSales } from "@/components/finance/finance-period-sales";
import { AldeemLoadState } from "@/components/aldeem/load-state";

export const dynamic = "force-dynamic";

export default async function ShiftReportsPage() {
  const cafe = await getBrandFinanceContext().then(context => context.cafe).catch(() => null);
  if (!cafe || !canFinance(cafe.role, "shifts_read")) return <AldeemLoadState title="تقارير الورديات" message="لا تملك صلاحية عرض تقارير الورديات" />;
  return <FinancePeriodSales />;
}
