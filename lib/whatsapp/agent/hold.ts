import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * User's word of 2026-12-05: once the agent told someone it passed their question to the team and notified the team,
 * it stays silent in that chat, even when they write again, until the team answers: by quoting the notice or by
 * writing to them from the phone. The agent then carries on an hour after the team's answer.
 */
export const RESUME_AFTER_TEAM_MS = 3_600_000;

/** A chat is held while its last hand-off to the team has no team message after it */
export async function heldForTeam(chatId: string, escalatedAt: string | null | undefined) {
  if (!escalatedAt) return false;
  const { data, error } = await createAdminClient().from("whatsapp_agent_messages").select("id")
    .eq("chat_id", chatId).eq("role", "team").gt("created_at", escalatedAt).limit(1);
  // When the answer cannot be read the chat stays held: silence is the safe side
  if (error) return true;
  return !data?.length;
}

/** The team answered: the hand-off closes and the agent waits one hour before it speaks again */
export async function resumeAfterTeam(chatId: string) {
  const now = Date.now();
  await createAdminClient().from("whatsapp_agent_chats").update({
    escalated_at: null, paused_until: new Date(now + RESUME_AFTER_TEAM_MS).toISOString(), updated_at: new Date(now).toISOString(),
  }).eq("chat_id", chatId);
}
