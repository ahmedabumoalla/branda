import { notFound, redirect } from "next/navigation";
import { z } from "zod";
import { getSessionUser } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { readEmployeeSelf } from "@/lib/data/aldeem-people";
import { AldeemCleanDashboard } from "@/components/dashboard/aldeem-clean-dashboard";

export const dynamic = "force-dynamic";

/** An Aldeem employee's own page: the Aldeem dashboard limited to the pages the owner opened for them.
 *  The owner's preview of an employee lives in the owner's dashboard (?preview=<employee>) */
export default async function AldeemEmployeeTeamPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ as?: string; pages?: string }> }) {
  const [{ slug }, query] = await Promise.all([params, searchParams]);
  if (slug !== "khayal-aldeem") notFound();
  const as = z.uuid().safeParse(query.as);
  if (as.success) redirect(`/dashboard?preview=${as.data}`);
  const user = await getSessionUser();
  if (!user) redirect(`/finance/${slug}/login?access=employee`);
  // The owner whose login is also linked to an employee file opens the full owner dashboard, never the employee's limited view
  const { data: owned } = await createAdminClient().from("cafes").select("id").eq("slug", slug).eq("owner_user_id", user.id).maybeSingle();
  if (owned) redirect("/dashboard");
  const self = await readEmployeeSelf();
  if (!self) redirect(`/finance/${slug}/login?access=employee`);
  // A cashier never enters the dashboard: their page is the cashier (user's word of 2026-12-05)
  // A cashier given pages outside his sections opens them here from «صفحاتي الأخرى» (pages=1), with the same ticks
  if (self.role === "cashier" && query.pages !== "1") redirect(`/finance/${slug}/pos`);
  return <AldeemCleanDashboard employee={self} maintenance={false} />;
}
