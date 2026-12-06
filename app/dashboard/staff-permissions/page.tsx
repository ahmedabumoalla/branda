import { notFound } from "next/navigation";
import { getOwnerCafeContext } from "@/lib/data/cafes";
import { canManageStaffPermissions } from "@/lib/staff/brand-staff-access";
import { listBrandStaff } from "@/lib/staff/brand-staff-server";
import { StaffPermissionsPage } from "@/components/dashboard/pages/staff-permissions-page";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";

export default async function StaffPermissionsRoute() {
  const cafe = await getOwnerCafeContext();
  if (!cafe || !canManageStaffPermissions(cafe)) notFound();
  const staff = await listBrandStaff().catch(() => null);
  return <StaffPermissionsPage brandName={cafe.name} initial={staff} />;
}
