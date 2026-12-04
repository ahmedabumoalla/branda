import { notFound, redirect } from "next/navigation";
import { getSessionUser } from "@/lib/supabase/server";
import { getBrandFinanceSnapshot } from "@/lib/data/brand-finance";
import { FinancePOS } from "@/components/finance/finance-pos";
import { FinanceAccessDenied } from "@/components/finance/finance-access-denied";
import { getOwnerCafeContext } from "@/lib/data/cafes";
import { readEmployeeSelf } from "@/lib/data/aldeem-people";
import { AldeemCashierEntry } from "@/components/aldeem/cashier-entry";
export default async function StandaloneFinancePOS({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  if (!/^[a-z0-9][a-z0-9-]{0,79}$/.test(slug)) notFound();
  // Aldeem sells only from its own points of sale, with each employee's ticks and point assignment; the generic POS is closed.
  // A cashier lands here and works without the dashboard (user's word of 2026-12-05); everyone else goes to their dashboard
  if (slug === "khayal-aldeem") {
    if (!await getSessionUser()) redirect("/finance/khayal-aldeem/login?access=employee");
    const self = await readEmployeeSelf();
    if (self?.role === "cashier") return <AldeemCashierEntry employee={self} />;
    redirect("/finance/khayal-aldeem/team");
  }
  if (!await getSessionUser()) redirect(`/finance/${slug}/login`);
  const snapshot = await getBrandFinanceSnapshot(slug).catch(() => null);
  if (!snapshot) return <FinanceAccessDenied slug={slug} />;
  // Financial membership alone never grants entry to the brand dashboard.
  // Resolve the current dashboard tenant on the server, including maintenance mode.
  const dashboardCafe = snapshot.canManage ? await getOwnerCafeContext() : null;
  const dashboardHref = dashboardCafe?.id === snapshot.cafe.id ? "/dashboard/finance" : undefined;
  return <FinancePOS initialSnapshot={snapshot} slug={slug} dashboardHref={dashboardHref} />;
}
