import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { readFamilyPortal } from "@/lib/data/aldeem-families";
import { AldeemFamilyPortal } from "@/components/aldeem/families/family-portal";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "صفحة الأسرة في الديم", robots: { index: false, follow: false } };

export default async function AldeemFamilyPage() {
  const portal = await readFamilyPortal();
  if (!portal) redirect("/aldeem/family/login");
  return <AldeemFamilyPortal portal={portal} />;
}
