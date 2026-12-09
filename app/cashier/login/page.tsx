import { redirect } from "next/navigation";
import { CashierLoginForm } from "@/components/cashier/cashier-login-form";
import { getCashierLandingPath } from "@/lib/data/cashier";
import { CashierAccessPicker } from "@/components/cashier/cashier-access-picker";
import { SalesCashierLogin } from "@/components/finance/sales-cashier-login";
import { getTurkishCashierEntry } from "@/lib/data/brand-language";
import { NorwegianStaffLayer } from "@/components/i18n/norwegian-layer";
import { CashierBrandLanguage } from "@/components/cashier/cashier-language";
import turkishLoginLabels from "@/lib/cashier/turkish-login.json";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export default async function CashierLoginPage({
  searchParams,
}: {
  searchParams: Promise<{ reason?: string; type?: string; brand?: string }>;
}) {
  const { reason, type, brand } = await searchParams;
  if (type === "sales") return <SalesCashierLogin />;
  if (type !== "loyalty" && reason !== "session") return <CashierAccessPicker />;
  const landing = await getCashierLandingPath().catch(() => null);
  if (landing) redirect(landing);
  const entry = typeof brand === "string" ? await getTurkishCashierEntry(brand) : null;
  const form = (
    <CashierLoginForm
      initialCountry={entry?.country}
      loyaltyHref={entry && brand ? `/cashier/login?type=loyalty&brand=${encodeURIComponent(brand)}` : undefined}
      initialMessage={
        reason === "session"
          ? "انتهت الجلسة أو تم تعطيل الحساب سجّل الدخول بحساب نشط"
          : ""
      }
    />
  );
  return entry ? <NorwegianStaffLayer language="tr"><CashierBrandLanguage fixed locale="en" initialTurkishLabels={turkishLoginLabels}>{form}</CashierBrandLanguage></NorwegianStaffLayer> : form;
}
