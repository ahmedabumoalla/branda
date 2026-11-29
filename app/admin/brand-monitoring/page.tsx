import { AdminBrandMonitoringPage } from "@/components/admin/pages/admin-brand-monitoring-page";
import { getBrandMonitor } from "@/lib/data/admin-brand-monitor";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";

export default async function AdminBrandMonitoringRoute() {
  try {
    const data = await getBrandMonitor();
    return <AdminBrandMonitoringPage {...data} />;
  } catch {
    return <div dir="rtl" style={{ padding: 40, color: "#f5f1e9" }}>هذه الصفحة متاحة فقط لمدير المنصة</div>;
  }
}
