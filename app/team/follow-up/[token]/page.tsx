import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { TeamFollowUpPage, TeamFollowUpLogin } from "@/components/team/team-follow-up-page";
import { loadTeamFollowUp } from "@/lib/data/team-follow-up";
import { validateTeamLink } from "@/lib/team/access-server";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";

// The address contains a private team link and should never be indexed or sent as a referrer.
export const metadata: Metadata = {
  title: "متابعة العلامات | برندة",
  robots: { index: false, follow: false, nocache: true, googleBot: { index: false, follow: false } },
  referrer: "no-referrer",
};

export default async function TeamFollowUpRoute({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const data = await loadTeamFollowUp(token);
  if (data) return <TeamFollowUpPage token={token} initial={data} />;
  if (!await validateTeamLink(token)) notFound();
  return <TeamFollowUpLogin token={token} />;
}
