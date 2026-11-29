import { timingSafeEqual } from "node:crypto";
import { deliverSignupTeamNotice } from "@/lib/whatsapp/signup-team-notice";
import { deliverBrandLinkTeamNotice } from "@/lib/whatsapp/brand-link-team-notice";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  const expected = Buffer.from("Bearer " + secret);
  const supplied = Buffer.from(request.headers.get("authorization") ?? "");
  const headers = { "cache-control": "no-store" };
  if (!secret || secret.length < 32 || supplied.length !== expected.length || !timingSafeEqual(supplied, expected))
    return new Response(null, { status: 401, headers });
  const until = Date.now() + 60_000;
  async function drain(deliver: () => Promise<boolean>) {
    let processed = 0;
    while (processed < 10 && Date.now() < until && await deliver()) processed++;
    return processed;
  }
  const [signup, links] = await Promise.allSettled([drain(deliverSignupTeamNotice), drain(deliverBrandLinkTeamNotice)]);
  if (signup.status === "rejected" || links.status === "rejected") {
    const error = signup.status === "rejected" ? "signup_notice_queue_unavailable" : "brand_link_notice_queue_unavailable";
    return Response.json({ error }, { status: 503, headers });
  }
  return Response.json({ processed: signup.value, linkNotices: links.value }, { headers });
}
