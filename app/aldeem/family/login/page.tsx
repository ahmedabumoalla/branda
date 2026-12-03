import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { readFamilyPortal } from "@/lib/data/aldeem-families";
import { AldeemFamilyLogin } from "@/components/aldeem/families/family-login";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "دخول الأسر المنتجة", robots: { index: false, follow: false } };

export default async function AldeemFamilyLoginPage() {
  if (await readFamilyPortal()) redirect("/aldeem/family");
  return <AldeemFamilyLogin />;
}
