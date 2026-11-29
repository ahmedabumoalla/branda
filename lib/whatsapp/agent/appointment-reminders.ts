import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { BRANDA_TEAM_CHAT_ID } from "@/lib/whatsapp/green-api";
import { sendFromPrimary } from "@/lib/whatsapp/agent/primary";
import { contactResultLabel } from "@/lib/team/follow-up-options";

const TWO_HOURS = 2 * 3_600_000;

function riyadhTime(value: string) {
  return new Intl.DateTimeFormat("ar-SA-u-ca-gregory-nu-latn", { timeZone: "Asia/Riyadh", weekday: "long", day: "numeric", month: "long", hour: "numeric", minute: "2-digit" }).format(new Date(value));
}

/**
 * Two hours before an appointment a team member set, one reminder goes to the team's own number from the primary.
 * The appointment is marked before the message leaves, so it is never reminded twice; an appointment already in the
 * past is skipped. It does not depend on the agent's switch: it is the team's own note, not a message to a customer.
 */
export async function sendAppointmentReminders(limit = 5) {
  const db = createAdminClient();
  const now = Date.now();
  const { data, error } = await db.from("brand_follow_up_contacts")
    .select("id,cafe_id,member_name,result,note,appointment_at")
    .is("reminder_sent_at", null).gt("appointment_at", new Date(now).toISOString()).lte("appointment_at", new Date(now + TWO_HOURS).toISOString())
    .order("appointment_at", { ascending: true }).limit(limit);
  if (error) return "unavailable";
  let sent = 0;
  for (const row of data ?? []) {
    const claimed = await db.from("brand_follow_up_contacts").update({ reminder_sent_at: new Date().toISOString() }).eq("id", row.id).is("reminder_sent_at", null).select("id");
    if (claimed.error || !claimed.data?.length) continue;
    const { data: cafe } = await db.from("cafes").select("name").eq("id", row.cafe_id).maybeSingle();
    const message = [
      "تذكير بموعد متابعة ⏰",
      `العلامة: ${String(cafe?.name ?? "علامة")}`,
      `الموعد: ${riyadhTime(String(row.appointment_at))} بتوقيت الرياض`,
      `العضو: ${String(row.member_name)}`,
      `نتيجة التواصل: ${contactResultLabel(String(row.result))}`,
      row.note ? `الملاحظة: ${String(row.note).slice(0, 600)}` : "",
    ].filter(Boolean).join("\n");
    const delivered = await sendFromPrimary(BRANDA_TEAM_CHAT_ID, message).catch(() => "failed" as const);
    // null means no request left this server at all, so the reminder is released for the next minute.
    // A request that failed on the way may still have been accepted: it stays marked and is not sent again
    if (delivered === null) await db.from("brand_follow_up_contacts").update({ reminder_sent_at: null }).eq("id", row.id);
    else if (delivered !== "failed") sent++;
  }
  return sent;
}
