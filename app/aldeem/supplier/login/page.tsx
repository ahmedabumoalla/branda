import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { readSupplierPortal } from "@/lib/data/aldeem-supplier-portal";
import { AldeemSupplierLogin } from "@/components/aldeem/suppliers/supplier-login";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "دخول الموردين", robots: { index: false, follow: false } };

export default async function AldeemSupplierLoginPage() {
  if (await readSupplierPortal()) redirect("/aldeem/supplier");
  return <AldeemSupplierLogin />;
}
