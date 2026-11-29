import "server-only";
import { requirePlatformAdmin } from "@/lib/data/cafes";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { assessBrand, isTestBrand, type BrandAssessment, type BrandMonitorRow } from "@/lib/admin/brand-health";
import { countriesDiffer, customerOrigin, regionName } from "@/lib/whatsapp/agent/dialect";
import { readAgentReport, readTeamActivity } from "@/lib/data/agent-report";

/** outreachFollow: null follows the switch for all brands, true is on for this brand alone, false keeps it out. */
export type MonitoredBrand = BrandMonitorRow & BrandAssessment & { test: boolean; outreachFollow: boolean | null };
export type AgentDraftView = {
  id: string; status: string; brandName: string; brandNameEn: string; category: string; categoryHint: string;
  phone: string; location: string; ownerName: string; logoUrl: string | null; logoNeedsWork: boolean; error: string;
  createdAt: string; cafeId: string | null;
  /** Arabic names: the brand's country is confirmed from the number and the location together. */
  phoneCountry: string; locationCountry: string; countryMismatch: boolean;
};
export type AgentSummary = { outreachEnabled: boolean; chatsToday: number; repliesToday: number; escalationsToday: number; outreachWeek: number; agentEnabled: boolean };

export async function getBrandMonitor() {
  await requirePlatformAdmin();
  const supabase = await createClient();
  const admin = createAdminClient();
  const dayAgo = new Date(Date.now() - 24 * 3_600_000).toISOString();
  const weekAgo = new Date(Date.now() - 7 * 24 * 3_600_000).toISOString();
  const [monitor, drafts, settings, chats, replies, escalations, outreach, choices, report] = await Promise.all([
    supabase.rpc("admin_brand_monitor"),
    admin.from("whatsapp_agent_drafts").select("*").or(`status.in.(pending,approved,creating),updated_at.gte.${weekAgo}`).order("created_at", { ascending: false }).limit(40),
    admin.from("whatsapp_agent_settings").select("enabled,outreach_enabled").eq("id", true).maybeSingle(),
    admin.from("whatsapp_agent_chats").select("chat_id", { count: "exact", head: true }).gte("last_in_at", dayAgo),
    admin.from("whatsapp_agent_messages").select("id", { count: "exact", head: true }).eq("role", "agent").gte("created_at", dayAgo),
    admin.from("whatsapp_agent_messages").select("id", { count: "exact", head: true }).eq("role", "notice").gte("created_at", dayAgo),
    admin.from("whatsapp_agent_outreach").select("cafe_id", { count: "exact", head: true }).gte("last_sent_at", weekAgo),
    admin.from("whatsapp_agent_outreach").select("cafe_id,follow").not("follow", "is", null),
    readAgentReport(),
  ]);
  if (monitor.error || !Array.isArray(monitor.data)) throw new Error("BRAND_MONITOR_UNAVAILABLE");
  const now = Date.now();
  const follow = new Map(((choices.data ?? []) as { cafe_id: string; follow: boolean | null }[]).map(row => [String(row.cafe_id), row.follow === true]));
  const brands: MonitoredBrand[] = (monitor.data as BrandMonitorRow[]).map(row => ({ ...row, ...assessBrand(row, now), test: isTestBrand(row), outreachFollow: follow.get(row.id) ?? null }));

  const draftRows = (drafts.data ?? []) as Record<string, unknown>[];
  const draftViews: AgentDraftView[] = await Promise.all(draftRows.map(async row => {
    const path = typeof row.logo_path === "string" ? row.logo_path : null;
    const signed = path ? (await admin.storage.from("cafe-logos").createSignedUrl(path, 3600)).data?.signedUrl ?? null : null;
    const origin = customerOrigin(`${String(row.phone ?? "")}@c.us`);
    const locationCountry = typeof row.location_country === "string" ? row.location_country : null;
    return {
      phoneCountry: origin.countryName, locationCountry: regionName(locationCountry) ?? "", countryMismatch: countriesDiffer(origin.country, locationCountry),
      id: String(row.id), status: String(row.status), brandName: String(row.brand_name ?? ""), brandNameEn: String(row.brand_name_en ?? ""),
      category: String(row.category ?? ""), categoryHint: String(row.category_hint ?? ""), phone: String(row.phone ?? ""),
      location: String(row.location ?? ""), ownerName: String(row.owner_name ?? ""), logoUrl: signed,
      logoNeedsWork: !path && Boolean(row.logo_source_url), error: String(row.error ?? ""), createdAt: String(row.created_at), cafeId: row.cafe_id ? String(row.cafe_id) : null,
    };
  }));
  const summary: AgentSummary = {
    agentEnabled: settings.data?.enabled === true, outreachEnabled: settings.data?.outreach_enabled === true,
    chatsToday: chats.count ?? 0, repliesToday: replies.count ?? 0, escalationsToday: escalations.count ?? 0, outreachWeek: outreach.count ?? 0,
  };
  // The team's contacts carry brand names, so they are read once the brands are known
  const team = await readTeamActivity(new Map(brands.map(brand => [brand.id, brand.name])));
  return { brands, drafts: draftViews, summary, report, team, generatedAt: new Date(now).toISOString() };
}
