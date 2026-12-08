import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod/v4";
import { AGENT_INSTRUCTIONS } from "@/lib/whatsapp/agent/knowledge";
import { AVAILABLE_BUSINESS_CATEGORY_IDS } from "@/lib/platform/business-categories";
import { recordAgentUsage } from "@/lib/whatsapp/agent/usage";

export const AGENT_MODEL = "claude-opus-5-5";

/**
 * What an owner asked the agent to set up in their own account. Every field has a value:
 * 0, an empty text, an empty list or "unchanged"/"none" all mean "leave this as it is".
 */
export const SetupSchema = z.object({
  brand: z.string(),
  stamps_required: z.number(),
  reward_name: z.string(),
  /** 0 leaves the reward's kind as it is. 1 to 100 makes the reward a percentage discount on the invoice. */
  reward_discount_percent: z.number(),
  /** The reward's details and terms. Empty leaves them as they are. */
  reward_terms: z.string(),
  reward_validity_days: z.number(),
  stamp_interval_minutes: z.number(),
  /** «أيام الختم»: set saves stamp_days (0 Sunday to 6 Saturday), all allows every day again. */
  stamp_days_mode: z.enum(["unchanged", "set", "all"]),
  stamp_days: z.array(z.number()),
  stamp_shape: z.enum(["unchanged", "ceramic", "paper", "meal", "cutlery", "star", "check", "brand", "scissors", "comb", "phone", "sim", "headphones"]),
  enable_loyalty: z.boolean(),
  branches: z.array(z.object({ name: z.string(), location: z.string(), address: z.string(), nearby_message: z.string() })),
  nearby_periods_mode: z.enum(["unchanged", "set", "off"]),
  nearby_periods: z.array(z.object({ start: z.string(), end: z.string(), message: z.string() })),
  front_offer_mode: z.enum(["unchanged", "set", "remove"]),
  front_offer: z.string(),
  menu_mode: z.enum(["none", "draft", "commit"]),
  menu_items: z.array(z.object({ category: z.string(), name: z.string(), price: z.number(), description: z.string() })),
  /** 0 leaves the logo as it is. 1 saves the last image the customer sent as the brand's logo, 2 the one before it. */
  logo_image: z.number(),
  /** Activates a self-registered account that waits for activation. */
  activate_account: z.boolean(),
  /** «نظام بطاقة الولاء»: moves the card between stamps and points. */
  card_system: z.enum(["unchanged", "stamps", "points"]),
  /** The points rate: this amount of money in the account's currency earns that many points. 0 leaves each as it is. */
  points_rate_amount: z.number(),
  points_rate_points: z.number(),
  /** How points are redeemed: fixed rewards in stages, or a discount on the invoice. */
  points_redemption: z.enum(["unchanged", "stages", "invoice_credit"]),
  points_stages: z.array(z.object({ points: z.number(), reward: z.string() })),
  /** Invoice credit: what one point is worth, and the fewest and most points in one redemption. 0 leaves each as it is. */
  points_credit_value: z.number(),
  points_credit_min: z.number(),
  points_credit_max: z.number(),
  /** «خصم أثناء جمع الأختام»: a percentage at one stamp before the final reward. */
  cycle_discount_mode: z.enum(["unchanged", "set", "off"]),
  cycle_discount_stamp: z.number(),
  cycle_discount_percent: z.number(),
  /**
   * User's word of 2026-12-08: what used to reach the team, done by the agent. Plain texts, because the schema is at
   * the provider's grammar size limit: card colours «#RRGGBB,#RRGGBB,#RRGGBB» (background, accent, text), the first
   * language (ar, en, nb, nl), a branch name to remove, «login» for a new password, a service switch
   * (menu_off, menu_on, loyalty_on). Empty leaves each as it is.
   */
  card_colors: z.string(),
  language: z.string(),
  remove_branch: z.string(),
  account_action: z.string(),
});
export type AgentSetup = z.infer<typeof SetupSchema>;

const Decision = z.object({
  reply: z.string(),
  action: z.enum(["none", "escalate", "lead", "setup"]),
  setup: SetupSchema,
  team_note: z.string(),
  brand_name: z.string(),
  location: z.string(),
  location_country: z.string(),
  brand_name_en: z.string(),
  category: z.enum([...AVAILABLE_BUSINESS_CATEGORY_IDS, "none"]),
  category_hint: z.string(),
  owner_name: z.string(),
  brand_phone: z.string(),
  opt_out: z.boolean(),
  renewal: z.enum(["none", "renew", "cancel"]),
});
export type AgentDecision = z.infer<typeof Decision>;

export type HistoryItem = {
  role: "customer" | "agent" | "team";
  kind: string;
  body: string | null;
  mediaUrl: string | null;
  mediaMime: string | null;
  /** Images and PDFs are shown to the model only for the messages it is answering now. */
  fresh: boolean;
  /** Base64 of a fresh image or PDF, downloaded from Green API before the call. */
  mediaData?: string;
};

type Block = Anthropic.Beta.BetaContentBlockParam;
const IMAGE_TYPES = ["image/jpeg", "image/png", "image/gif", "image/webp"] as const;

function blocksFor(item: HistoryItem): Block[] {
  const blocks: Block[] = [];
  const data = item.mediaData;
  const mime = (item.mediaMime ?? "").split(";")[0].trim() as typeof IMAGE_TYPES[number];
  if (item.fresh && data && item.role === "customer") {
    if (item.kind === "image" && IMAGE_TYPES.includes(mime)) {
      blocks.push({ type: "image", source: { type: "base64", media_type: mime, data } });
    } else if (item.kind === "document" && mime === ("application/pdf" as string)) {
      blocks.push({ type: "document", source: { type: "base64", media_type: "application/pdf", data } });
    }
  }
  const text = (item.body ?? "").trim();
  if (text) blocks.push({ type: "text", text });
  if (!blocks.length) blocks.push({ type: "text", text: "[رسالة بدون نص]" });
  return blocks;
}

function conversation(history: HistoryItem[]): Anthropic.Beta.BetaMessageParam[] {
  const messages: Anthropic.Beta.BetaMessageParam[] = [];
  for (const item of history) {
    const role = item.role === "customer" ? "user" : "assistant";
    const blocks = blocksFor(item);
    const last = messages[messages.length - 1];
    if (last && last.role === role && Array.isArray(last.content)) last.content.push(...blocks);
    else messages.push({ role, content: blocks });
  }
  while (messages.length && messages[0].role !== "user") messages.shift();
  return messages;
}

/**
 * The request for one reply, kept apart so its caching can be checked. Cost work of 2026-12-05 (the user keeps Opus):
 * the instructions and the conversation so far are both cached for an hour. The chat context changes on every call
 * (the time, the account state), so it travels at the head of the newest customer turn, after the cached prefix,
 * instead of in the system prompt where it broke the cache for everything after it.
 */
export function replyRequest(history: HistoryItem[], chatContext: string) {
  const messages = conversation(history);
  if (!messages.length || messages[messages.length - 1].role !== "user") return null;
  const newest = messages[messages.length - 1];
  const context: Block = { type: "text", text: ["[سياق من نظام برندة للوكيل]", chatContext, "[نهاية السياق]"].join("\n") };
  newest.content = [context, ...(Array.isArray(newest.content) ? newest.content : [{ type: "text", text: String(newest.content) } as Block])];
  // The earlier turns are identical from one reply to the next: the cache point sits at their end
  const earlier = messages.length >= 2 ? messages[messages.length - 2] : null;
  if (earlier && Array.isArray(earlier.content) && earlier.content.length) {
    const last = earlier.content[earlier.content.length - 1] as Block & { cache_control?: unknown };
    earlier.content[earlier.content.length - 1] = { ...last, cache_control: { type: "ephemeral", ttl: "1h" } } as Block;
  }
  return {
    system: [
      // Kept for an hour (2026-12-05): with five minutes, 175 of 833 replies rewrote the 22,800-token instructions
      // after a pause of 5 to 60 minutes, which was 47 percent of the agent's cost
      { type: "text" as const, text: AGENT_INSTRUCTIONS, cache_control: { type: "ephemeral" as const, ttl: "1h" as const } },
    ],
    messages,
  };
}

/** One reply for the customer's latest messages, with the decision whether the team must step in. */
export async function decideReply(history: HistoryItem[], chatContext: string): Promise<AgentDecision | null> {
  if (!process.env.ANTHROPIC_API_KEY?.trim()) throw new Error("ANTHROPIC_API_KEY_MISSING");
  const request = replyRequest(history, chatContext);
  if (!request) return null;
  const client = new Anthropic({ timeout: 100_000, maxRetries: 1 });
  const response = await client.beta.messages.parse({
    model: AGENT_MODEL,
    max_tokens: 16000,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    system: request.system,
    output_config: { effort: "low", format: betaZodOutputFormat(Decision) },
    messages: request.messages,
  });
  // A refused or cut-off answer was still paid for
  recordAgentUsage("reply", response);
  if (response.stop_reason === "refusal" || response.stop_reason === "max_tokens") return null;
  return response.parsed_output ?? null;
}

/** A short structured request outside a customer conversation (follow-ups, team commands). */
export async function structuredCall<S extends z.ZodType>(schema: S, system: string, prompt: string): Promise<z.infer<S> | null> {
  if (!process.env.ANTHROPIC_API_KEY?.trim()) return null;
  const client = new Anthropic({ timeout: 40_000, maxRetries: 1 });
  const response = await client.beta.messages.parse({
    model: AGENT_MODEL,
    max_tokens: 2000,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    system,
    output_config: { effort: "low", format: betaZodOutputFormat(schema) },
    messages: [{ role: "user", content: prompt }],
  });
  recordAgentUsage("short", response);
  if (response.stop_reason === "refusal" || response.stop_reason === "max_tokens") return null;
  return (response.parsed_output as z.infer<S> | null) ?? null;
}
