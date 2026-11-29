import "server-only";
import { createHash, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/admin";
import { assessBrand, isTestBrand, type BrandHealth, type BrandMonitorRow } from "@/lib/admin/brand-health";
import { BUSINESS_CATEGORIES } from "@/lib/platform/business-categories";
import { CONTACT_CHANNELS, CONTACT_RESULTS } from "@/lib/team/follow-up-options";
import { contactView, readAgentReport, type TeamContact } from "@/lib/data/agent-report";
import { regionName } from "@/lib/whatsapp/agent/dialect";

/** What a team member sees for one brand. The owner's number is here because the member has to call it. */
export type TeamBrand = {
  id: string; name: string; category: string; country: string; health: BrandHealth; label: string; reasons: string[];
  idleDays: number | null; ownerName: string; ownerPhone: string;
  agent: { attempts: number; lastSentAt: string | null; replied: boolean; holdUntil: string | null; optedOut: boolean; switchedOn: boolean };
  contacts: TeamContact[];
};
export type TeamFollowUpData = { members: string[]; brands: TeamBrand[]; appointments: TeamContact[]; generatedAt: string };

type Row = Record<string, unknown>;
const text = (value: unknown) => (typeof value === "string" ? value : value == null ? "" : String(value));
export const hashTeamToken = (token: string) => createHash("sha256").update(`branda-team-link:v1:${token}`).digest("hex");

/** The link is the only key: its token must match the hash the administrator's latest link left. */
async function linkIsValid(token: unknown): Promise<boolean> {
  if (typeof token !== "string" || !/^[A-Za-z0-9_-]{40,64}$/.test(token)) return false;
  const { data, error } = await createAdminClient().from("whatsapp_agent_settings").select("team_link_hash").eq("id", true).maybeSingle();
  const stored = text((data as Row | null)?.team_link_hash);
  if (error || !/^[0-9a-f]{64}$/.test(stored)) return false;
  const given = Buffer.from(hashTeamToken(token), "hex"), kept = Buffer.from(stored, "hex");
  return given.length === kept.length && timingSafeEqual(given, kept);
}

/** null for a wrong or replaced link: the page then shows nothing at all. */
export async function loadTeamFollowUp(token: unknown): Promise<TeamFollowUpData | null> {
  if (!await linkIsValid(token)) return null;
  const db = createAdminClient();
  const since = new Date(Date.now() - 90 * 24 * 3_600_000).toISOString();
  const [monitor, contacts, settings, outreach, report] = await Promise.all([
    db.rpc("agent_brand_monitor_rows"),
    db.from("brand_follow_up_contacts").select("*").gte("created_at", since).order("created_at", { ascending: false }).limit(600),
    db.from("whatsapp_agent_settings").select("team_members,outreach_enabled").eq("id", true).maybeSingle(),
    db.from("whatsapp_agent_outreach").select("cafe_id,follow").not("follow", "is", null),
    readAgentReport(),
  ]);
  if (monitor.error || !Array.isArray(monitor.data) || contacts.error) return null;
  const rows = monitor.data as BrandMonitorRow[];
  const names = new Map(rows.map(row => [row.id, row.name]));
  const byBrand = new Map<string, TeamContact[]>();
  for (const item of (contacts.data ?? []) as Row[]) {
    const view = contactView(item, names);
    byBrand.set(view.cafeId, [...(byBrand.get(view.cafeId) ?? []), view]);
  }
  const followed = new Map((report?.followed ?? []).map(item => [item.cafeId, item]));
  const chosen = new Map(((outreach.data ?? []) as Row[]).map(item => [text(item.cafe_id), item.follow === true]));
  const forAll = (settings.data as Row | null)?.outreach_enabled === true;
  const now = Date.now();
  const brands: TeamBrand[] = [];
  for (const row of rows) {
    if (isTestBrand(row)) continue;
    const assessment = assessBrand(row, now);
    const mine = byBrand.get(row.id) ?? [];
    const choice = chosen.get(row.id);
    const switchedOn = choice === true || (forAll && choice !== false);
    // On the page: every idle brand, every brand a member already contacted, and every brand the agent has messaged
    if (assessment.health !== "idle" && !mine.length && row.outreachAttempts === 0) continue;
    const quietSince = row.lastUsage ?? row.createdAt;
    brands.push({
      id: row.id, name: row.name, category: BUSINESS_CATEGORIES.find(category => category.id === row.category)?.label ?? "بدون تصنيف",
      country: regionName(row.country) ?? "", health: assessment.health, label: assessment.label, reasons: assessment.reasons.slice(0, 4),
      idleDays: quietSince ? Math.max(0, Math.floor((now - Date.parse(quietSince)) / 86_400_000)) : null,
      ownerName: row.ownerName ?? "", ownerPhone: row.ownerPhone ?? "",
      agent: {
        attempts: row.outreachAttempts, lastSentAt: row.outreachLast, replied: Boolean(followed.get(row.id)?.repliedAt),
        holdUntil: row.outreachHold && Date.parse(row.outreachHold) > now ? row.outreachHold : null, optedOut: row.outreachOptedOut, switchedOn,
      },
      contacts: mine.slice(0, 12),
    });
  }
  // Longest idle first among those nobody has contacted yet
  brands.sort((a, b) => Number(a.contacts.length > 0) - Number(b.contacts.length > 0) || (b.idleDays ?? 0) - (a.idleDays ?? 0));
  const members = Array.isArray((settings.data as Row | null)?.team_members) ? ((settings.data as Row).team_members as unknown[]).map(text).filter(Boolean) : [];
  const appointments = [...byBrand.values()].flat().filter(item => item.appointmentAt && Date.parse(item.appointmentAt) > now)
    .sort((a, b) => Date.parse(a.appointmentAt!) - Date.parse(b.appointmentAt!)).slice(0, 30);
  return { members, brands, appointments, generatedAt: new Date(now).toISOString() };
}

const contactSchema = z.object({
  cafeId: z.string().uuid(),
  memberName: z.string().trim().min(2).max(60),
  channel: z.enum(CONTACT_CHANNELS.map(([id]) => id) as [string, ...string[]]),
  result: z.enum(CONTACT_RESULTS.map(([id]) => id) as [string, ...string[]]),
  note: z.string().trim().max(1000).default(""),
  appointmentAt: z.string().datetime().nullable().default(null),
});

export type TeamContactOutcome = { ok: true; contact: TeamContact } | { ok: false; message: string };

/** One contact by one member. The link is checked again on every write. */
export async function recordTeamContact(token: unknown, input: unknown): Promise<TeamContactOutcome> {
  if (!await linkIsValid(token)) return { ok: false, message: "الرابط غير صالح اطلب الرابط الجديد من الإدارة" };
  const parsed = contactSchema.safeParse(input);
  if (!parsed.success) return { ok: false, message: "راجع الاسم والنتيجة والموعد" };
  const value = parsed.data;
  const now = Date.now();
  if (value.appointmentAt) {
    const at = Date.parse(value.appointmentAt);
    if (at < now - 5 * 60_000) return { ok: false, message: "الموعد لازم يكون في وقت قادم" };
    if (at > now + 366 * 24 * 3_600_000) return { ok: false, message: "الموعد بعيد جداً اختر تاريخاً خلال سنة" };
  }
  const db = createAdminClient();
  // A shared link has no accounts behind it, so writes are paced for everyone together
  const [minute, day, cafe] = await Promise.all([
    db.from("brand_follow_up_contacts").select("id", { count: "exact", head: true }).gte("created_at", new Date(now - 60_000).toISOString()),
    db.from("brand_follow_up_contacts").select("id", { count: "exact", head: true }).gte("created_at", new Date(now - 24 * 3_600_000).toISOString()),
    db.from("cafes").select("id,name").eq("id", value.cafeId).is("deleted_at", null).maybeSingle(),
  ]);
  if (minute.error || day.error || cafe.error) return { ok: false, message: "تعذر الحفظ حاول مجدداً" };
  if ((minute.count ?? 0) >= 12 || (day.count ?? 0) >= 500) return { ok: false, message: "محاولات كثيرة انتظر دقيقة ثم حاول" };
  if (!cafe.data) return { ok: false, message: "العلامة غير موجودة" };
  const saved = await db.from("brand_follow_up_contacts").insert({
    cafe_id: value.cafeId, member_name: value.memberName.replace(/\s+/g, " "), channel: value.channel, result: value.result,
    note: value.note || null, appointment_at: value.appointmentAt,
  }).select("*").single();
  if (saved.error || !saved.data) return { ok: false, message: "تعذر الحفظ حاول مجدداً" };
  return { ok: true, contact: contactView(saved.data as Row, new Map([[value.cafeId, text((cafe.data as Row).name)]])) };
}
