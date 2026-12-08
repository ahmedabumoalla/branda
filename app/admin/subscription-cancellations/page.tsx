export const dynamic = "force-dynamic";
export const revalidate = 0;

import { AdminSubscriptionCancellationsPage } from "@/components/admin/pages/admin-subscription-cancellations-page";
import { getAdminCancellations } from "@/lib/data/admin-cancellations";
import { requirePlatformAdmin } from "@/lib/data/cafes";

export default async function SubscriptionCancellationsRoute() {
  await requirePlatformAdmin();
  try {
    return <AdminSubscriptionCancellationsPage initialData={await getAdminCancellations()} />;
  } catch (error) {
    console.error("[SubscriptionCancellationsRoute]", error);
    return <AdminSubscriptionCancellationsPage initialData={{ filter: "open", openCount: 0, requests: [] }} configError="تعذر تحميل طلبات الإلغاء حاول تحديث القائمة" />;
  }
}
