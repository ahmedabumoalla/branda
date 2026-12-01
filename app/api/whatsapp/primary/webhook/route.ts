import { after } from "next/server";
import { onLine, webhookLine } from "@/lib/whatsapp/agent/primary";
import { agentSettings, answerChat, ingestPrimaryEvent, type GreenWebhook } from "@/lib/whatsapp/agent/run";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

const headers = { "cache-control": "no-store" };

/**
 * Webhook of the numbers the agent answers on: Branda's primary WhatsApp number and, since the user's word of
 * 2026-12-01, the notifications number. Each event is proven by its instance and that instance's own webhook
 * token. Events the earlier webhook of the primary number received are passed on unchanged to its address,
 * then incoming chats reach the agent, which answers on the number the message arrived on.
 */
export async function POST(request: Request) {
  const authorization = request.headers.get("authorization");
  // A webhook always carries a token: anything else is refused before its body is read.
  if (!/^Bearer .{16,512}$/.test(authorization ?? "")) return new Response(null, { status: 401, headers });
  if (Number(request.headers.get("content-length") ?? 0) > 256_000) return new Response(null, { status: 413, headers });
  const raw = await request.text();
  if (raw.length > 256_000) return new Response(null, { status: 413, headers });
  let event: GreenWebhook & { instanceData?: { idInstance?: number | string } };
  try { event = JSON.parse(raw); } catch { return new Response(null, { status: 400, headers }); }

  const settings = await agentSettings().catch(() => null);
  const line = await webhookLine(authorization, String(event.instanceData?.idInstance ?? ""), {
    instance: settings?.notifications_instance ?? null, token: settings?.notifications_webhook_token ?? null,
  }).catch(() => null);
  if (!line) return new Response(null, { status: 401, headers });

  const type = typeof event.typeWebhook === "string" ? event.typeWebhook : "";
  // Only the primary number had a webhook before the agent: its events alone are passed on.
  if (line === "primary" && settings?.forward_url && settings.forward_types.includes(type)) {
    const forwardUrl = settings.forward_url;
    after(() => fetch(forwardUrl, {
      method: "POST", body: raw, redirect: "error", cache: "no-store", signal: AbortSignal.timeout(10_000),
      headers: { "content-type": "application/json", ...(authorization ? { authorization } : {}) },
    }).then(() => undefined, () => undefined));
  }
  if (!settings) return new Response(null, { status: 200, headers });

  try {
    const chatId = await onLine(line, () => ingestPrimaryEvent(event, settings, line));
    if (chatId) after(() => answerChat(chatId).then(() => undefined, () => undefined));
  } catch {
    // The backstop job answers chats whose processing did not finish.
  }
  return new Response(null, { status: 200, headers });
}
