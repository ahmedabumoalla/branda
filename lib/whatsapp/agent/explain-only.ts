import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { accountPhone } from "@/lib/whatsapp/agent/dialect";
import { HOLD_UNTIL_WORD_FROM } from "@/lib/whatsapp/agent/explain-only-text";

export * from "@/lib/whatsapp/agent/explain-only-text";

/** The user's «كمل مع …» order and the hold it ends: the rule itself is described in `explain-only-text.ts` */
const CONTINUE_HEAD = /^\s*(?:كم[ّ]?ل|[اأ]كمل)\s+(?:(?:الرد|رد|ردك|الشرح|شرح)\s+)?(?:مع|على|عل)\s+(?:(?:الرقم|رقم|العميل|العميله|العميلة|الزبون)\s*)?[:：]?\s*([\s\S]+?)\s*$/u;
// «كمل مع العميل» or «كمل معه» names nobody: the closing-order rule of `team-order.ts` reads those
const NOBODY = /^(?:العميل|العميله|العميلة|الزبون|الرقم|معه|معاه|معها|محادثتك|المحادثة|المحادثه)$/u;

export type ContinueTarget = { phones: string[]; name: string | null };

/** «كمل مع الرقم 05…» / «كمل رد على العميل فلان»: the customer the user lets the agent go on with. Null when it is not that order */
export function readContinueCommand(words: string): ContinueTarget | null {
  // User's word of 2026-12-12: the customer's number and «كمل», in either order, and nothing else
  const short = words.trim().match(/^(?:(?:كم[ّ]?ل|[اأ]كمل)\s*[:：]?\s*([+\d٠-٩][\d٠-٩\s-]{7,20})|([+\d٠-٩][\d٠-٩\s-]{7,20})\s*[:：،,-]?\s*(?:كم[ّ]?ل|[اأ]كمل))[\s.!]*$/u);
  const match = short ? [words, `${short[1] ?? short[2]}`] as unknown as RegExpMatchArray : words.match(CONTINUE_HEAD);
  if (!match) return null;
  const rest = match[1].replace(/[«»"'.،,!؟?]+/g, " ").trim();
  if (!rest) return null;
  const digits = rest.replace(/[٠-٩]/g, d => String("٠١٢٣٤٥٦٧٨٩".indexOf(d))).replace(/[^\d+]/g, "");
  if (digits.replace(/\D/g, "").length >= 8) {
    const raw = digits.replace(/\D/g, "").replace(/^00/, "");
    const forms = new Set<string>();
    const local = /^5\d{8}$/.test(raw) ? `966${raw}` : raw;
    forms.add(local);
    const account = accountPhone(local);
    if (account) forms.add(account);
    // A Palestinian mobile writes from +970 or +972
    for (const form of [...forms]) {
      if (/^97059|^97056/.test(form)) forms.add(`972${form.slice(3)}`);
      if (/^97259|^97256/.test(form)) forms.add(`970${form.slice(3)}`);
    }
    return { phones: [...forms], name: null };
  }
  // A name is a few words: anything longer is an answer for a customer, never this order
  if (NOBODY.test(rest) || rest.length < 2 || rest.length > 40 || rest.split(/\s+/).length > 4) return null;
  return { phones: [], name: rest };
}

type ChatRow = { chat_id: string; customer_name: string | null; escalated_at: string | null };

/** The chats the order may mean: by number, or by the WhatsApp name (handed-over chats first) */
export async function findContinueChats(target: ContinueTarget): Promise<ChatRow[]> {
  const db = createAdminClient();
  if (target.phones.length) {
    const { data } = await db.from("whatsapp_agent_chats").select("chat_id,customer_name,escalated_at").in("chat_id", target.phones.map(phone => `${phone}@c.us`)).limit(5);
    return (data ?? []) as ChatRow[];
  }
  const name = (target.name ?? "").replace(/[%_\\]/g, " ").trim();
  if (!name) return [];
  const { data } = await db.from("whatsapp_agent_chats").select("chat_id,customer_name,escalated_at").ilike("customer_name", `%${name}%`)
    .order("escalated_at", { ascending: false, nullsFirst: false }).order("updated_at", { ascending: false }).limit(10);
  const rows = (data ?? []) as ChatRow[];
  const held = rows.filter(row => row.escalated_at);
  return held.length ? held : rows;
}

/**
 * The user let the agent go on: the hand-off closes at once. The order is kept as a team row of kind «release», which
 * closes the notice like any team answer and is left out of the turns the model reads.
 */
export const RELEASE_KIND = "release";
export async function releaseChat(chatId: string, by: string) {
  const db = createAdminClient();
  const now = new Date().toISOString();
  await db.from("whatsapp_agent_chats").update({ escalated_at: null, paused_until: null, updated_at: now }).eq("chat_id", chatId);
  await db.from("whatsapp_agent_messages").insert({ chat_id: chatId, role: "team", kind: RELEASE_KIND, body: `[أمر صاحب المنصة: كمل الشرح] ${by}`.slice(0, 2000) });
}

/** The user said «كمل» about this chat after its last hand-off */
export async function releasedSinceHandoff(chatId: string) {
  const db = createAdminClient();
  const [released, handed] = await Promise.all([
    db.from("whatsapp_agent_messages").select("created_at").eq("chat_id", chatId).eq("role", "team").eq("kind", RELEASE_KIND).order("created_at", { ascending: false }).limit(1),
    db.from("whatsapp_agent_messages").select("created_at").eq("chat_id", chatId).eq("role", "notice").in("kind", ["escalate", "failure"]).order("created_at", { ascending: false }).limit(1),
  ]);
  const at = released.data?.[0]?.created_at;
  return Boolean(at) && (!handed.data?.[0]?.created_at || at > handed.data[0].created_at);
}

/**
 * Keeps a chat with the team after the user answered it without «كمل». A chat that was not held, or held under the older
 * one-hour rule, is held from a moment before his answer, so his answer counts as the team's and he is not reminded of a question he just answered.
 */
export async function keepHeld(chatId: string) {
  const now = Date.now();
  await createAdminClient().from("whatsapp_agent_chats").update({ escalated_at: new Date(now - 5 * 60_000).toISOString(), updated_at: new Date(now).toISOString() })
    .eq("chat_id", chatId).or(`escalated_at.is.null,escalated_at.lt.${HOLD_UNTIL_WORD_FROM}`);
}
