import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { readSupplierPortal } from "@/lib/data/aldeem-supplier-portal";
import { AldeemSupplierPortal } from "@/components/aldeem/suppliers/supplier-portal";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "صفحة المورد في الديم", robots: { index: false, follow: false } };

export default async function AldeemSupplierPage() {
  const portal = await readSupplierPortal();
  if (!portal) redirect("/aldeem/supplier/login");
  return <AldeemSupplierPortal portal={portal} />;
}
