import { after } from "next/server";
import { isPrimaryWebhookAuthorized, primaryInstanceId } from "@/lib/whatsapp/agent/primary";
import { agentSettings, answerChat, ingestPrimaryEvent, type GreenWebhook } from "@/lib/whatsapp/agent/run";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

const headers = { "cache-control": "no-store" };

/**
 * Webhook of Branda's primary WhatsApp number. Events the earlier webhook received are
 * passed on unchanged to its address, then incoming chats reach the agent.
 */
export async function POST(request: Request) {
  const authorization = request.headers.get("authorization");
  if (!await isPrimaryWebhookAuthorized(authorization).catch(() => false)) return new Response(null, { status: 401, headers });
  const raw = await request.text();
  if (raw.length > 256_000) return new Response(null, { status: 413, headers });
  let event: GreenWebhook & { instanceData?: { idInstance?: number | string } };
  try { event = JSON.parse(raw); } catch { return new Response(null, { status: 400, headers }); }
  if (String(event.instanceData?.idInstance ?? "") !== primaryInstanceId()) return new Response(null, { status: 400, headers });

  const settings = await agentSettings().catch(() => null);
  const type = typeof event.typeWebhook === "string" ? event.typeWebhook : "";
  if (settings?.forward_url && settings.forward_types.includes(type)) {
    const forwardUrl = settings.forward_url;
    after(() => fetch(forwardUrl, {
      method: "POST", body: raw, redirect: "error", cache: "no-store", signal: AbortSignal.timeout(10_000),
      headers: { "content-type": "application/json", ...(authorization ? { authorization } : {}) },
    }).then(() => undefined, () => undefined));
  }
  if (!settings) return new Response(null, { status: 200, headers });

  try {
    const chatId = await ingestPrimaryEvent(event, settings);
    if (chatId) after(() => answerChat(chatId).then(() => undefined, () => undefined));
  } catch {
    // The backstop job answers chats whose processing did not finish.
  }
  return new Response(null, { status: 200, headers });
}
