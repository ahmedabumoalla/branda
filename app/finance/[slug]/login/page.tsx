import { getBrandPhoneCountryBySlug } from "@/lib/data/brand-phone-country";
import { notFound } from "next/navigation";
import { FinanceLogin } from "@/components/finance/finance-login";
import { SalesCashierLogin } from "@/components/finance/sales-cashier-login";
import { HospitalLogin } from "@/components/finance/hospital-login";
import { isHospitalStore } from "@/lib/commerce/hospital-profile";
import { AldeemEmployeeLogin } from "@/components/aldeem/people/employee-login";
export default async function FinanceLoginPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ access?: string }> }) {
  const { slug } = await params;
  if (!/^[a-z0-9][a-z0-9-]{0,79}$/.test(slug)) notFound();
  if (isHospitalStore(slug)) return <HospitalLogin slug={slug} />;
  const { access } = await searchParams;
  if (access === "management") return <FinanceLogin slug={slug} />;
  if (access === "employee" && slug === "khayal-aldeem") return <AldeemEmployeeLogin />;
  return <SalesCashierLogin slug={slug} phoneCountry={await getBrandPhoneCountryBySlug(slug)} />;
}
