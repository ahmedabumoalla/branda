import "server-only";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/admin";
import { requirePlatformAdmin } from "@/lib/data/cafes";
import { getTeamAccessSettings, type TeamLoginMember } from "@/lib/team/access-server";

const number = z.coerce.number().catch(0);
const time = z.string().nullable().catch(null);
const traffic = z.object({ daysLive: number, incoming: number, replies: number, followUps: number, escalations: number, teamMessages: number, conversations: number });
const spend = z.object({ daysRecorded: number, calls: number, costUsd: number, callsWithoutPrice: number, tokensIn: number, tokensOut: number });
const reportSchema = z.object({
  generatedAt: z.string(), firstMessageAt: time, firstUsageAt: time,
  traffic: z.object({ today: traffic, week: traffic, month: traffic }),
  spend: z.object({ today: spend, week: spend, month: spend }),
  credit: z.object({ creditUsd: z.coerce.number().nullable().catch(null), creditFrom: time, usedUsd: number, callsWithoutPrice: number }),
  drafts: z.object({ total: number, created: number, waiting: number, rejected: number, failed: number, expired: number, createdThisWeek: number }),
  followUp: z.object({ brands: number, messages: number, replied: number, becameActive: number, optedOut: number }),
  followed: z.array(z.object({ cafeId: z.string(), attempts: number, firstFollowUpAt: time, lastSentAt: time, repliedAt: time, activeAt: time, optedOut: z.boolean().catch(false), holdUntil: time })),
});
export type AgentReport = z.infer<typeof reportSchema>;

export type TeamContact = {
  id: string; cafeId: string; brandName: string; memberName: string; channel: string; result: string; note: string;
  appointmentAt: string | null; reminderSentAt: string | null; createdAt: string;
};
export type TeamSettings = {
  members: TeamLoginMember[];
  hiddenCafeIds: string[];
  linkUrl: string | null;
  linkCreatedAt: string | null;
};

export function teamLinkUrl(path: string) {
  return new URL(path, process.env.NEXT_PUBLIC_APP_URL || "https://barndaksa.com").href;
}

/** Every number of the agent's report, from the platform's own records. null until the database carries the report. */
export async function readAgentReport(): Promise<AgentReport | null> {
  try {
    const { data, error } = await createAdminClient().rpc("whatsapp_agent_report");
    if (error) return null;
    const parsed = reportSchema.safeParse(data);
    return parsed.success ? parsed.data : null;
  } catch { return null; }
}

type Row = Record<string, unknown>;
const text = (value: unknown) => (typeof value === "string" ? value : value == null ? "" : String(value));

export function contactView(row: Row, names: Map<string, string>): TeamContact {
  return {
    id: text(row.id), cafeId: text(row.cafe_id), brandName: names.get(text(row.cafe_id)) ?? "علامة",
    memberName: text(row.member_name), channel: text(row.channel), result: text(row.result), note: text(row.note),
    appointmentAt: row.appointment_at ? text(row.appointment_at) : null, reminderSentAt: row.reminder_sent_at ? text(row.reminder_sent_at) : null,
    createdAt: text(row.created_at),
  };
}

/** The team's latest contacts and the appointments still ahead, for the administrator's page. */
export async function readTeamActivity(names: Map<string, string>): Promise<{ settings: TeamSettings; contacts: TeamContact[]; appointments: TeamContact[] } | null> {
  await requirePlatformAdmin();
  try {
    const db = createAdminClient();
    const [settings, contacts, appointments] = await Promise.all([
      getTeamAccessSettings(),
      db.from("brand_follow_up_contacts").select("*").order("created_at", { ascending: false }).limit(40),
      db.from("brand_follow_up_contacts").select("*").gt("appointment_at", new Date().toISOString()).order("appointment_at", { ascending: true }).limit(40),
    ]);
    if (contacts.error || appointments.error) return null;
    return {
      settings: { members: settings.members, hiddenCafeIds: settings.hiddenCafeIds, linkCreatedAt: settings.linkCreatedAt,
        linkUrl: settings.linkPath ? teamLinkUrl(settings.linkPath) : null },
      contacts: ((contacts.data ?? []) as Row[]).map(item => contactView(item, names)),
      appointments: ((appointments.data ?? []) as Row[]).map(item => contactView(item, names)),
    };
  } catch { return null; }
}
