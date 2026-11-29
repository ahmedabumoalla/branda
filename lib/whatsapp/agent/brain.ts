import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod/v4";
import { AGENT_INSTRUCTIONS } from "@/lib/whatsapp/agent/knowledge";

export const AGENT_MODEL = "claude-opus-5-5";

const Decision = z.object({
  reply: z.string(),
  action: z.enum(["none", "escalate", "lead"]),
  team_note: z.string(),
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
};

type Block = Anthropic.Beta.BetaContentBlockParam;

function blocksFor(item: HistoryItem): Block[] {
  const blocks: Block[] = [];
  const url = item.mediaUrl;
  if (item.fresh && url && item.role === "customer") {
    if (item.kind === "image" && /^image\/(jpeg|png|gif|webp)/.test(item.mediaMime ?? "")) {
      blocks.push({ type: "image", source: { type: "url", url } });
    } else if (item.kind === "document" && /pdf/.test(item.mediaMime ?? "")) {
      blocks.push({ type: "document", source: { type: "url", url } });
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

/** One reply for the customer's latest messages, with the decision whether the team must step in. */
export async function decideReply(history: HistoryItem[], chatContext: string): Promise<AgentDecision | null> {
  if (!process.env.ANTHROPIC_API_KEY?.trim()) throw new Error("ANTHROPIC_API_KEY_MISSING");
  const messages = conversation(history);
  if (!messages.length || messages[messages.length - 1].role !== "user") return null;
  const client = new Anthropic({ timeout: 50_000, maxRetries: 1 });
  const response = await client.beta.messages.parse({
    model: AGENT_MODEL,
    max_tokens: 4000,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    system: [
      { type: "text", text: AGENT_INSTRUCTIONS, cache_control: { type: "ephemeral" } },
      { type: "text", text: chatContext },
    ],
    output_config: { effort: "low", format: betaZodOutputFormat(Decision) },
    messages,
  });
  if (response.stop_reason === "refusal" || response.stop_reason === "max_tokens") return null;
  return response.parsed_output ?? null;
}
