import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { readCustomerPortal } from "@/lib/data/aldeem-customers";
import { AldeemCustomerLogin } from "@/components/aldeem/customer/customer-login";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "دخول عملاء الديم", robots: { index: false, follow: false } };

export default async function AldeemCustomerLoginPage() {
  if (await readCustomerPortal()) redirect("/aldeem/account");
  return <AldeemCustomerLogin />;
}
