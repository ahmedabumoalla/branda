import "server-only";
import { after } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * US dollars per million tokens, read from Anthropic's model notes on 2026-11-29.
 * A cache write with the default five-minute life costs 1.25 times the input price, one that lasts an hour twice it.
 * A model that is not listed is recorded with its tokens and without a cost, and the report says so.
 */
const PRICES: Record<string, { input: number; output: number; cacheRead: number; cacheWrite: number; cacheWriteHour: number }> = {
  "claude-opus-5-5": { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5, cacheWriteHour: 8 },
  "claude-sonnet-5-5": { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5, cacheWriteHour: 4 },
};

type Usage = {
  input_tokens?: number | null; output_tokens?: number | null; cache_creation_input_tokens?: number | null; cache_read_input_tokens?: number | null;
  cache_creation?: { ephemeral_1h_input_tokens?: number | null; ephemeral_5m_input_tokens?: number | null } | null;
} | null | undefined;
const count = (value: number | null | undefined) => (typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.round(value) : 0);

export function agentCallCost(model: string, usage: Usage): number | null {
  const price = PRICES[model] ?? PRICES[Object.keys(PRICES).find(name => model.startsWith(name)) ?? ""];
  if (!price) return null;
  // Writes kept for an hour are priced as such; whatever the split does not explain is priced as five-minute writes
  const hourWrites = Math.min(count(usage?.cache_creation?.ephemeral_1h_input_tokens), count(usage?.cache_creation_input_tokens));
  const dollars = (count(usage?.input_tokens) * price.input + count(usage?.output_tokens) * price.output
    + hourWrites * price.cacheWriteHour + (count(usage?.cache_creation_input_tokens) - hourWrites) * price.cacheWrite
    + count(usage?.cache_read_input_tokens) * price.cacheRead) / 1_000_000;
  return Math.round(dollars * 1_000_000) / 1_000_000;
}

/**
 * One row per call. It runs after the reply is on its way and never raises: the agent answers the
 * same whether or not its cost could be written down.
 */
export function recordAgentUsage(kind: "reply" | "short", response: { model?: string | null; usage?: Usage } | null | undefined) {
  if (!response?.usage || typeof response.model !== "string" || !response.model) return;
  const row = {
    kind, model: response.model.slice(0, 80),
    input_tokens: count(response.usage.input_tokens), output_tokens: count(response.usage.output_tokens),
    cache_write_tokens: count(response.usage.cache_creation_input_tokens), cache_read_tokens: count(response.usage.cache_read_input_tokens),
    cost_usd: agentCallCost(response.model, response.usage),
  };
  const write = async () => { try { await createAdminClient().from("whatsapp_agent_usage").insert(row); } catch { /* the reply matters more than its record */ } };
  // Inside a request the write waits until the work is done; outside one it simply runs on its own
  try { after(write); } catch { void write(); }
}
