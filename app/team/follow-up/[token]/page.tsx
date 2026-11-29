import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { TeamFollowUpPage } from "@/components/team/team-follow-up-page";
import { loadTeamFollowUp } from "@/lib/data/team-follow-up";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";

// The link itself is the key, so the page is kept out of search engines and never passes its address on
export const metadata: Metadata = {
  title: "متابعة العلامات | برندة",
  robots: { index: false, follow: false, nocache: true, googleBot: { index: false, follow: false } },
  referrer: "no-referrer",
};

export default async function TeamFollowUpRoute({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const data = await loadTeamFollowUp(token);
  // A wrong or replaced link shows nothing that tells it apart from a page that never existed
  if (!data) notFound();
  return <TeamFollowUpPage token={token} initial={data} />;
}
