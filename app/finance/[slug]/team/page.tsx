import { notFound, redirect } from "next/navigation";
import { z } from "zod";
import { getSessionUser } from "@/lib/supabase/server";
import { readEmployeeSelf } from "@/lib/data/aldeem-people";
import { AldeemCleanDashboard } from "@/components/dashboard/aldeem-clean-dashboard";

export const dynamic = "force-dynamic";

/** An Aldeem employee's own page: the Aldeem dashboard limited to the pages the owner opened for them.
 *  The owner's preview of an employee lives in the owner's dashboard (?preview=<employee>) */
export default async function AldeemEmployeeTeamPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ as?: string }> }) {
  const [{ slug }, query] = await Promise.all([params, searchParams]);
  if (slug !== "khayal-aldeem") notFound();
  const as = z.uuid().safeParse(query.as);
  if (as.success) redirect(`/dashboard?preview=${as.data}`);
  if (!await getSessionUser()) redirect(`/finance/${slug}/login?access=employee`);
  const self = await readEmployeeSelf();
  if (!self) redirect(`/finance/${slug}/login?access=employee`);
  // A cashier never enters the dashboard: their page is the cashier (user's word of 2026-12-05)
  if (self.role === "cashier") redirect(`/finance/${slug}/pos`);
  return <AldeemCleanDashboard employee={self} maintenance={false} />;
}
