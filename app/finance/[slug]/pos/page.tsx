import { notFound, redirect } from "next/navigation";
import { getSessionUser } from "@/lib/supabase/server";
import { getBrandFinanceSnapshot } from "@/lib/data/brand-finance";
import { FinancePOS } from "@/components/finance/finance-pos";
import { FinanceAccessDenied } from "@/components/finance/finance-access-denied";
import { getOwnerCafeContext } from "@/lib/data/cafes";
import { readEmployeeSelf } from "@/lib/data/aldeem-people";
import { AldeemCashierEntryLazy as AldeemCashierEntry, AldeemSectionEntryLazy as AldeemSectionEntry } from "@/components/aldeem/entry/section-entry-lazy";
import { aldeemEntryPlan } from "@/lib/aldeem/entry-sections";
import { normalizeActions, type PageActions } from "@/lib/aldeem/page-permissions";
export default async function StandaloneFinancePOS({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ section?: string | string[]; page?: string | string[] }> }) {
  const { slug } = await params;
  if (!/^[a-z0-9][a-z0-9-]{0,79}$/.test(slug)) notFound();
  // Aldeem sells only from its own points of sale, with each employee's ticks and point assignment; the generic POS is closed.
  // A cashier lands here and works without the dashboard (user's word of 2026-12-05); everyone else goes to their dashboard
  if (slug === "khayal-aldeem") {
    if (!await getSessionUser()) redirect("/finance/khayal-aldeem/login?access=employee");
    const self = await readEmployeeSelf();
    // A cashier who also holds workshop or showroom pages chooses his section and switches between them (user's word of 2026-12-09);
    // a cashier with only the point of sale lands in it as before
    if (self?.role === "cashier") {
      const plan = aldeemEntryPlan(normalizeActions((self.actions ?? self.employee.pageActions) as PageActions | null, self.employee.sidebarSections) ?? {});
      if (plan.direct) return <AldeemCashierEntry employee={self} />;
      // The section and page in the address reopen where the employee was after a refresh; the entry checks both against his plan
      const query = await searchParams;
      const one = (value?: string | string[]) => (typeof value === "string" ? value : null);
      return <AldeemSectionEntry employee={self} place={{ section: one(query.section), page: one(query.page) }} />;
    }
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
