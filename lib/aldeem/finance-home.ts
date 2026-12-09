import "server-only";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getSessionUser } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { maintenanceHeader, maintenanceParam } from "@/lib/platform/maintenance-workspace";
import { ALDEEM_SLUG } from "@/lib/platform/aldeem";

/** Khayal Aldeem works from its own dashboard: the generic finance pages under /finance/khayal-aldeem would let a user act
 *  outside the page ticks, so each of them opens the Aldeem dashboard instead. The owner and a platform administrator in
 *  maintenance open the owner dashboard (maintenance keeps its workspace), an employee opens his own page, which sends a
 *  cashier to the cashier and anyone else to the employee sign-in */
export async function aldeemHomeHref() {
  const user = await getSessionUser();
  if (!user) return `/finance/${ALDEEM_SLUG}/login?access=employee`;
  const scope = (await headers()).get(maintenanceHeader);
  if (scope) return `/dashboard?${new URLSearchParams({ [maintenanceParam]: scope })}`;
  const { data: owned } = await createAdminClient().from("cafes").select("id").eq("slug", ALDEEM_SLUG).eq("owner_user_id", user.id).maybeSingle();
  return owned ? "/dashboard" : `/finance/${ALDEEM_SLUG}/team`;
}

export async function redirectAldeemHome(slug: string) {
  if (slug === ALDEEM_SLUG) redirect(await aldeemHomeHref());
}
