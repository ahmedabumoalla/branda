import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { EXPLAIN_ONLY, HOLD_UNTIL_WORD_FROM } from "@/lib/whatsapp/agent/explain-only-text";

/**
 * User's word of 2026-12-05 was that the agent stayed silent after a hand-off until the team answered. On 2026-12-07
 * he replaced it («تأكد ان الوكيل قاعد يرد على الناس حتى الاستفسارات المعلقة خله يرجع يرسل لي ايش يبغى»): after a
 * hand-off the agent is silent for one hour only, then answers again, knowing the request is still with the team,
 * and the team is reminded of hand-offs it has not answered (see `remindOpenHandoffs`).
 */
export const RESUME_AFTER_TEAM_MS = 3_600_000;
export const HANDOFF_SILENCE_MS = 3_600_000;

/** The team answered the hand-off: a team message after it. Null when it cannot be read */
async function teamAnswered(chatId: string, escalatedAt: string) {
  const { data, error } = await createAdminClient().from("whatsapp_agent_messages").select("id")
    .eq("chat_id", chatId).eq("role", "team").gt("created_at", escalatedAt).limit(1);
  if (error) return null;
  return Boolean(data?.length);
}

/**
 * User's word of 2026-12-09: a chat handed to the team from `HOLD_UNTIL_WORD_FROM` on stays silent until the user lets
 * the agent go on («كمل مع الرقم …», or «كمل» at the end of his answer), however long that takes and whoever writes.
 * Hand-offs from before it keep the rule they were made under: silent one hour unless the team answered.
 */
/** Held: handed to the team and not released by the user, or under the older rule handed less than an hour ago and not answered */
export async function heldForTeam(chatId: string, escalatedAt: string | null | undefined) {
  if (!escalatedAt) return false;
  if (EXPLAIN_ONLY && Date.parse(escalatedAt) >= Date.parse(HOLD_UNTIL_WORD_FROM)) return true;
  if (Date.now() - Date.parse(escalatedAt) >= HANDOFF_SILENCE_MS) return false;
  // When the answer cannot be read the chat stays held for that hour: silence is the safe side
  return (await teamAnswered(chatId, escalatedAt)) !== true;
}

/** The hand-off is still open: the team has not answered it, however long ago it was */
export async function openHandoff(chatId: string, escalatedAt: string | null | undefined) {
  if (!escalatedAt) return false;
  return (await teamAnswered(chatId, escalatedAt)) === false;
}

/**
 * User's word of 2026-12-12 («اذا رديت على اي احد لا عاد يرد الا لما اروح ل رقمي وارسل ل رقم برندة الاساسي رقم العميل
 * واقوله كمل»): once the team answers a customer, by hand or through a notice, the agent stays silent in that chat until
 * the team says «كمل مع الرقم …» (`releaseChat`). The pause runs to this far date, so every path that respects a pause
 * stays silent, and the hand-off closes so the team is not reminded of a question it answered
 */
export const HELD_UNTIL_WORD = "2999-12-31T00:00:00.000Z";
export async function holdUntilWord(chatId: string) {
  await createAdminClient().from("whatsapp_agent_chats").update({
    escalated_at: null, paused_until: HELD_UNTIL_WORD, updated_at: new Date().toISOString(),
  }).eq("chat_id", chatId);
}

/** The team answered: the hand-off closes and the agent waits one hour before it speaks again */
export async function resumeAfterTeam(chatId: string) {
  const now = Date.now();
  await createAdminClient().from("whatsapp_agent_chats").update({
    escalated_at: null, paused_until: new Date(now + RESUME_AFTER_TEAM_MS).toISOString(), updated_at: new Date(now).toISOString(),
  }).eq("chat_id", chatId);
}
