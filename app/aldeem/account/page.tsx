import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { readCustomerPortal } from "@/lib/data/aldeem-customers";
import { AldeemCustomerAccount } from "@/components/aldeem/customer/customer-account";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "صفحتي في الديم", robots: { index: false, follow: false } };

export default async function AldeemCustomerAccountPage() {
  const portal = await readCustomerPortal();
  if (!portal) redirect("/aldeem/account/login");
  return <AldeemCustomerAccount portal={portal} />;
}
