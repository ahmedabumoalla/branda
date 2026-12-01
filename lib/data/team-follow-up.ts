import "server-only";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/admin";
import { assessBrand, isTestBrand, type BrandHealth, type BrandMonitorRow } from "@/lib/admin/brand-health";
import { isBrandPhoneCountry, normalizeInternationalPhone } from "@/lib/auth/brand-phone";
import { BUSINESS_CATEGORIES } from "@/lib/platform/business-categories";
import { getTeamAccess, saveTeamContact } from "@/lib/team/access-server";
import { CONTACT_CHANNELS, CONTACT_RESULTS } from "@/lib/team/follow-up-options";
import { compareTeamPriority, contactPriority, daysSince, remainingTrialDays } from "@/lib/team/follow-up-priority";
import { contactView, type TeamContact } from "@/lib/data/agent-report";
import { regionName } from "@/lib/whatsapp/agent/dialect";

export type TeamBrand = {
  id: string; name: string; category: string; country: string; health: BrandHealth; label: string; reasons: string[];
  idleDays: number | null; ownerName: string; ownerPhone: string;
  cards: number | null; createdAt: string | null; activatedAt: string | null; lastActivityAt: string | null;
  ageDays: number | null; trialDaysRemaining: number | null; priorityLabel: string; priorityReason: string;
  agent: { attempts: number; lastSentAt: string | null; replied: boolean; holdUntil: string | null; optedOut: boolean; switchedOn: boolean };
  contacts: TeamContact[];
};
export type TeamFollowUpData = { memberName: string; brands: TeamBrand[]; appointments: TeamContact[]; generatedAt: string };

type TeamMonitorRow = BrandMonitorRow & {
  customCategory: string | null; activatedAt: string | null; lastActivityAt: string | null; trialEndsAt: string | null;
  followEnabled: boolean; hasReply: boolean;
  contacts: Record<string, unknown>[]; appointments: Record<string, unknown>[];
};

export async function loadTeamFollowUp(token: string): Promise<TeamFollowUpData | null> {
  if (!await getTeamAccess(token)) return null;
  const { data, error } = await createAdminClient().rpc("team_follow_up_brand_rows");
  if (error || !Array.isArray(data)) throw new Error("Team follow-up data unavailable");
  // A hide, member removal or link replacement during the report read must take effect on this response too.
  const access = await getTeamAccess(token);
  if (!access) return null;
  const hidden = new Set(access.hiddenCafeIds);
  const now = Date.now(), brands: TeamBrand[] = [], appointments: TeamContact[] = [];
  for (const row of data as TeamMonitorRow[]) {
    if (hidden.has(row.id) || isTestBrand(row)) continue;
    const names = new Map([[row.id, row.name]]);
    for (const item of row.appointments) appointments.push(contactView(item, names));
    const assessment = assessBrand(row, now);
    const signals = {
      cards: Number.isSafeInteger(row.cards) && row.cards >= 0 ? row.cards : null,
      ageDays: daysSince(row.createdAt, now), idleDays: daysSince(row.lastActivityAt, now),
      trialDaysRemaining: remainingTrialDays(row.trialEndsAt, now),
    };
    brands.push({
      id: row.id, name: row.name, category: row.customCategory || BUSINESS_CATEGORIES.find(category => category.id === row.category)?.label || "بدون تصنيف",
      country: regionName(row.country) ?? "", health: assessment.health, label: assessment.label, reasons: assessment.reasons.slice(0, 4),
      ...signals, ...contactPriority(signals), createdAt: row.createdAt, activatedAt: row.activatedAt, lastActivityAt: row.lastActivityAt,
      ownerName: row.ownerName ?? "", ownerPhone: row.ownerPhone ? normalizeInternationalPhone(row.ownerPhone, isBrandPhoneCountry(row.country) ? row.country : "SA") ?? "" : "",
      agent: {
        attempts: row.outreachAttempts, lastSentAt: row.outreachLast, replied: row.hasReply,
        holdUntil: row.outreachHold && Date.parse(row.outreachHold) > now ? row.outreachHold : null,
        optedOut: row.outreachOptedOut, switchedOn: row.followEnabled,
      },
      contacts: row.contacts.map(item => contactView(item, names)),
    });
  }
  brands.sort(compareTeamPriority);
  appointments.sort((a,b) => Date.parse(a.appointmentAt!) - Date.parse(b.appointmentAt!) || a.id.localeCompare(b.id));
  return { memberName: access.memberName, brands, appointments: appointments.slice(0, 30), generatedAt: new Date(now).toISOString() };
}

const contactSchema = z.object({
  cafeId: z.uuid(),
  channel: z.enum(CONTACT_CHANNELS.map(([id]) => id) as [string, ...string[]]),
  result: z.enum(CONTACT_RESULTS.map(([id]) => id) as [string, ...string[]]),
  note: z.string().trim().max(1000).default(""),
  appointmentAt: z.string().datetime().nullable().default(null),
});

export type TeamContactOutcome = { ok: true; contact: TeamContact } | { ok: false; message: string };

export async function recordTeamContact(token: string, input: unknown): Promise<TeamContactOutcome> {
  const parsed = contactSchema.safeParse(input);
  if (!parsed.success) return { ok: false, message: "راجع بيانات التواصل والموعد" };
  const value = parsed.data;
  if (value.appointmentAt) {
    const at = Date.parse(value.appointmentAt), now = Date.now();
    if (at < now - 5 * 60_000) return { ok: false, message: "اختر موعدًا قادمًا" };
    if (at > now + 366 * 86_400_000) return { ok: false, message: "اختر موعدًا خلال سنة" };
  }
  const saved = await saveTeamContact(token, value);
  if (!saved) return { ok: false, message: "تعذر تسجيل التواصل حدّث الصفحة وتحقق من صلاحية الدخول" };
  return { ok: true, contact: contactView(saved.row, new Map([[value.cafeId, saved.cafeName]])) };
}
