import "server-only";
import { AsyncLocalStorage } from "node:async_hooks";
import { timingSafeEqual } from "node:crypto";
import { createAdminClient } from "@/lib/supabase/admin";
import { BRANDA_TEAM_CHAT_ID, isGreenApiBackupOnly } from "@/lib/whatsapp/green-api";
import { selectNotificationSender } from "@/lib/whatsapp/notification-sender";

/**
 * The numbers the agent talks through. It was built on Branda's primary number alone. User's word of
 * 2026-12-01, after the primary number was restricted and the agent stopped with it: the agent also answers
 * on the notifications number, the same as on the primary. A chat is answered on the number it wrote to
 * (`whatsapp_agent_chats.line`). A message the agent starts on its own leaves from the primary number only,
 * never from the notifications number, which carries verification codes. The first standby is never used.
 * The function names keep "Primary" from the first design: they mean "the agent's number for this chat".
 */
export type AgentLine = "primary" | "notifications";
type LineConfig = { apiUrl: string; idInstance: string; token: string };

function primaryConfig(): LineConfig {
  const apiUrl = process.env.GREEN_API_API_URL?.trim().replace(/\/+$/, "");
  const idInstance = process.env.GREEN_API_ID_INSTANCE?.trim();
  const token = process.env.GREEN_API_API_TOKEN_INSTANCE?.trim();
  if (!apiUrl || !/^https:\/\//.test(apiUrl) || !idInstance || !/^\d+$/.test(idInstance) || !token) throw new Error("PRIMARY_NOT_CONFIGURED");
  return { apiUrl, idInstance, token };
}

let notificationsKnown: { config: LineConfig; at: number } | null = null;

/** The notifications number's instance, found by its phone on the partner account. A lookup that fails once keeps the last one found. */
async function notificationsConfig(): Promise<LineConfig | null> {
  if (notificationsKnown && Date.now() - notificationsKnown.at < 30 * 60_000) return notificationsKnown.config;
  const sender = await selectNotificationSender().catch(() => null);
  if (sender && /^https:\/\//.test(sender.apiUrl)) {
    notificationsKnown = { config: { apiUrl: sender.apiUrl.replace(/\/+$/, ""), idInstance: sender.idInstance, token: sender.apiTokenInstance }, at: Date.now() };
  }
  return notificationsKnown?.config ?? null;
}

async function lineConfig(line: AgentLine): Promise<LineConfig | null> {
  if (line === "notifications") return notificationsConfig();
  try { return primaryConfig(); } catch { return null; }
}

async function endpoint(line: AgentLine, method: string) {
  const config = await lineConfig(line);
  if (!config) throw new Error("AGENT_LINE_NOT_CONFIGURED");
  return `${config.apiUrl}/waInstance${config.idInstance}/${method}/${config.token}`;
}

export function primaryInstanceId() {
  return primaryConfig().idInstance;
}

const lineStates = new Map<AgentLine, { state: string; at: number }>();
const lineAsks = new Map<AgentLine, Promise<string>>();

async function askLineState(line: AgentLine): Promise<string> {
  // Asked twice at most: on 2026-12-06 a failed read kept a waiting customer unanswered for a whole minute at a time
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const response = await fetch(await endpoint(line, "getStateInstance"), { cache: "no-store", redirect: "error", signal: AbortSignal.timeout(6_000) });
      const data = response.ok ? await response.json().catch(() => null) as { stateInstance?: unknown } | null : null;
      if (typeof data?.stateInstance === "string") return data.stateInstance;
    } catch { /* asked again below */ }
  }
  return "unknown";
}

/** The provider's state of a number: one read shared by the answers running together, kept a minute when it is known. */
async function lineState(line: AgentLine): Promise<string> {
  const known = lineStates.get(line);
  if (known && Date.now() - known.at < (known.state === "unknown" ? 5_000 : 60_000)) return known.state;
  let ask = lineAsks.get(line);
  if (!ask) {
    ask = askLineState(line).then(state => { lineStates.set(line, { state, at: Date.now() }); return state; }).finally(() => lineAsks.delete(line));
    lineAsks.set(line, ask);
  }
  return ask;
}

/** True while the number is linked and may send anything, chats it starts included. */
export async function lineReady(line: AgentLine): Promise<boolean> {
  return await lineState(line) === "authorized";
}

/**
 * True while the number may answer people who wrote to it. The provider can mark a linked number «suspended»
 * (WhatsApp's temporary limit on new chats) while it still sends and receives; the user saw it working on
 * 2026-12-06 and asked for the agent back on it. Chats the agent starts still need «authorized».
 */
export async function lineCanReply(line: AgentLine): Promise<boolean> {
  const state = await lineState(line);
  return state === "authorized" || state === "suspended";
}

/**
 * Whether the agent may start a chat now: the primary number is linked and no pause is set. A restricted or
 * unlinked primary number starts nothing, and nothing is counted as tried.
 */
export async function canStartChats(): Promise<boolean> {
  return !isGreenApiBackupOnly() && await lineReady("primary");
}

const eventLine = new AsyncLocalStorage<AgentLine>();

/** Runs the handling of one webhook event with the number it arrived on, so the team is answered where it wrote. */
export function onLine<T>(line: AgentLine, work: () => Promise<T>): Promise<T> {
  return eventLine.run(line, work);
}

const chatLines = new Map<string, { line: AgentLine; at: number }>();

/** Called when a message arrives, so the answer that follows needs no read. */
export function rememberChatLine(chatId: string, line: AgentLine) {
  if (chatLines.size > 2000) chatLines.clear();
  chatLines.set(chatId, { line, at: Date.now() });
}

/**
 * The number a chat is answered on: the one its last message arrived on. The team is answered where it is
 * writing; a notice the agent sends the team on its own goes from the primary number, or from the
 * notifications number while the primary is not linked.
 */
export async function lineOfChat(chatId: string): Promise<AgentLine> {
  if (chatId === BRANDA_TEAM_CHAT_ID) return eventLine.getStore() ?? (await lineReady("primary") ? "primary" : "notifications");
  const known = chatLines.get(chatId);
  if (known && Date.now() - known.at < 20_000) return known.line;
  let line: AgentLine = "primary";
  try {
    // Before migration 20261201010000 the column does not exist and every chat is on the primary number, as it was.
    const { data } = await createAdminClient().from("whatsapp_agent_chats").select("line").eq("chat_id", chatId).maybeSingle();
    if ((data as { line?: unknown } | null)?.line === "notifications") line = "notifications";
  } catch { line = "primary"; }
  rememberChatLine(chatId, line);
  return line;
}

const webhookTokens = new Map<AgentLine, { value: string; at: number }>();

/** Green API signs webhooks with the instance's own webhook token. Read it from the instance, cached briefly. */
async function webhookToken(line: AgentLine, force = false) {
  const known = webhookTokens.get(line);
  if (!force && known && Date.now() - known.at < 5 * 60_000) return known.value;
  const response = await fetch(await endpoint(line, "getSettings"), { cache: "no-store", redirect: "error", signal: AbortSignal.timeout(8_000) });
  if (!response.ok) throw new Error("AGENT_LINE_SETTINGS_UNAVAILABLE");
  const settings = await response.json() as { webhookUrlToken?: unknown };
  const value = typeof settings.webhookUrlToken === "string" ? settings.webhookUrlToken : "";
  webhookTokens.set(line, { value, at: Date.now() });
  return value;
}

/**
 * Which of the agent's numbers sent a webhook, or null for anything else. The primary number is known by its
 * instance and by its own webhook token, read from the instance. The notifications number is known by the
 * instance and the token kept in the agent's settings when its webhook was set: nothing is asked from the
 * provider for a request that is not yet proven, so a stranger cannot make this server call it.
 */
export async function webhookLine(header: string | null, instanceId: string, notifications: { instance: string | null; token: string | null }): Promise<AgentLine | null> {
  const supplied = header?.match(/^Bearer (.{16,512})$/)?.[1];
  if (!supplied || !/^\d+$/.test(instanceId)) return null;
  const same = (expected: string) => expected.length >= 16 && expected.length === supplied.length && timingSafeEqual(Buffer.from(expected), Buffer.from(supplied));
  let primaryId = "";
  try { primaryId = primaryInstanceId(); } catch { primaryId = ""; }
  if (instanceId === primaryId) {
    for (const force of [false, true]) if (same(await webhookToken("primary", force).catch(() => ""))) return "primary";
    return null;
  }
  if (notifications.instance && instanceId === notifications.instance && notifications.token && notifications.token.length >= 32 && same(notifications.token)) return "notifications";
  return null;
}

/**
 * Sends one text on the chat's number and returns the provider id, or null when nothing left. `line` forces
 * a number: a message the agent starts on its own passes "primary" and is not sent while that number is not linked.
 */
export async function sendFromPrimary(chatId: string, message: string, line?: AgentLine): Promise<string | null> {
  if (isGreenApiBackupOnly()) return null;
  const text = message.trim().slice(0, 3500);
  if (!text) return null;
  if (line === "primary" && !await lineReady("primary")) return null;
  const response = await fetch(await endpoint(line ?? await lineOfChat(chatId), "sendMessage"), {
    method: "POST", headers: { "content-type": "application/json" }, redirect: "error", cache: "no-store",
    signal: AbortSignal.timeout(15_000), body: JSON.stringify({ chatId, message: text, linkPreview: false }),
  });
  if (!response.ok) throw new Error(`PRIMARY_SEND_${response.status}`);
  const data = await response.json().catch(() => null) as { idMessage?: unknown } | null;
  return typeof data?.idMessage === "string" ? data.idMessage : "unknown";
}

/** The host a number uploads files through: the instance's own, as the finance receipts use, because a generic host can time out. */
function mediaOrigin(line: AgentLine, config: LineConfig): string {
  if (line === "primary") {
    try {
      const url = new URL(process.env.GREEN_API_MEDIA_URL?.trim() ?? "");
      if (url.protocol !== "https:" || url.username || url.password || url.pathname !== "/" || !/(^|\.)(green-api\.com|greenapi\.com)$/.test(url.hostname)) throw new Error("host");
      return url.origin;
    } catch { throw new Error("PRIMARY_MEDIA_NOT_CONFIGURED"); }
  }
  const host = new URL(config.apiUrl).hostname.match(/^(\d+)\.api\.(greenapi\.com|green-api\.com)$/);
  return host ? `https://${host[1]}.media.${host[2]}` : "https://media.greenapi.com";
}

/** Uploads a file we generated (the printable loyalty sheet) and sends it on the chat's number. */
export async function sendUploadFromPrimary(chatId: string, bytes: Uint8Array, fileName: string, mime: string, caption = ""): Promise<string | null> {
  if (isGreenApiBackupOnly()) return null;
  const line = await lineOfChat(chatId);
  const config = await lineConfig(line);
  if (!config) throw new Error("AGENT_LINE_NOT_CONFIGURED");
  const form = new FormData();
  form.append("chatId", chatId);
  form.append("file", new Blob([new Uint8Array(bytes)], { type: mime }), fileName);
  form.append("fileName", fileName);
  if (caption) form.append("caption", caption.slice(0, 3500));
  const response = await fetch(`${mediaOrigin(line, config)}/waInstance${config.idInstance}/sendFileByUpload/${config.token}`, {
    method: "POST", body: form, redirect: "error", cache: "no-store", signal: AbortSignal.timeout(45_000),
  });
  if (!response.ok) throw new Error(`PRIMARY_UPLOAD_${response.status}`);
  const data = await response.json().catch(() => null) as { idMessage?: unknown } | null;
  return typeof data?.idMessage === "string" ? data.idMessage : "unknown";
}

/** Marks the customer's messages as read before answering, as a person would. */
export async function markPrimaryChatRead(chatId: string) {
  await fetch(await endpoint(await lineOfChat(chatId), "readChat"), {
    method: "POST", headers: { "content-type": "application/json" }, redirect: "error", cache: "no-store",
    signal: AbortSignal.timeout(5_000), body: JSON.stringify({ chatId }),
  });
}

/** Sends a file that Green API already hosts (such as a customer's logo) with a caption. */
export async function sendFileFromPrimary(chatId: string, urlFile: string, fileName: string, caption: string): Promise<string | null> {
  if (isGreenApiBackupOnly() || !/^https:\/\//.test(urlFile)) return null;
  const response = await fetch(await endpoint(await lineOfChat(chatId), "sendFileByUrl"), {
    method: "POST", headers: { "content-type": "application/json" }, redirect: "error", cache: "no-store",
    signal: AbortSignal.timeout(20_000), body: JSON.stringify({ chatId, urlFile, fileName, caption: caption.slice(0, 3500) }),
  });
  if (!response.ok) throw new Error(`PRIMARY_FILE_${response.status}`);
  const data = await response.json().catch(() => null) as { idMessage?: unknown } | null;
  return typeof data?.idMessage === "string" ? data.idMessage : "unknown";
}

/** Downloads a media file Green API stored for an incoming message. */
export async function downloadPrimaryMedia(url: string, maxBytes: number) {
  if (!/^https:\/\//.test(url)) throw new Error("MEDIA_URL_INVALID");
  const response = await fetch(url, { cache: "no-store", redirect: "follow", signal: AbortSignal.timeout(20_000) });
  if (!response.ok) throw new Error("MEDIA_DOWNLOAD_FAILED");
  const length = Number(response.headers.get("content-length") ?? 0);
  if (length > maxBytes) throw new Error("MEDIA_TOO_LARGE");
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.byteLength > maxBytes) throw new Error("MEDIA_TOO_LARGE");
  return bytes;
}

/** The text of a message the chat's number sent or received, by its id. Null when it cannot be read. */
export async function primaryMessageText(chatId: string, idMessage: string): Promise<string | null> {
  if (idMessage.length < 16 || idMessage.length > 200) return null;
  const response = await fetch(await endpoint(await lineOfChat(chatId), "getMessage"), {
    method: "POST", headers: { "content-type": "application/json" }, redirect: "error", cache: "no-store",
    signal: AbortSignal.timeout(8_000), body: JSON.stringify({ chatId, idMessage }),
  });
  if (!response.ok) return null;
  const data = await response.json().catch(() => null) as { textMessage?: unknown; caption?: unknown; extendedTextMessage?: { text?: unknown } } | null;
  const text = [data?.textMessage, data?.extendedTextMessage?.text, data?.caption].find(value => typeof value === "string" && value.trim());
  return typeof text === "string" ? text.slice(0, 8000) : null;
}

export type PrimaryHistoryLine = { mine: boolean; text: string; quoted: string | null; at: number; id: string };

/**
 * The last messages of one chat on its number, oldest first: what the number sent (`mine`) and what the
 * other side wrote, with the text a message quoted. An empty list when it cannot be read.
 */
export async function primaryChatHistory(chatId: string, count = 12): Promise<PrimaryHistoryLine[]> {
  try {
    const response = await fetch(await endpoint(await lineOfChat(chatId), "getChatHistory"), {
      method: "POST", headers: { "content-type": "application/json" }, redirect: "error", cache: "no-store",
      signal: AbortSignal.timeout(8_000), body: JSON.stringify({ chatId, count: Math.min(Math.max(count, 1), 40) }),
    });
    if (!response.ok) return [];
    const rows = await response.json().catch(() => null);
    if (!Array.isArray(rows)) return [];
    type Row = { type?: unknown; idMessage?: unknown; timestamp?: unknown; textMessage?: unknown; caption?: unknown; extendedTextMessage?: { text?: unknown }; quotedMessage?: { textMessage?: unknown; caption?: unknown } };
    const words = (...values: unknown[]) => { const found = values.find(value => typeof value === "string" && value.trim()); return typeof found === "string" ? found.slice(0, 4000) : ""; };
    return (rows as Row[]).map(row => ({
      mine: row.type === "outgoing", id: typeof row.idMessage === "string" ? row.idMessage : "", at: Number(row.timestamp) || 0,
      text: words(row.textMessage, row.extendedTextMessage?.text, row.caption), quoted: words(row.quotedMessage?.textMessage, row.quotedMessage?.caption) || null,
    })).filter(line => line.text).sort((a, b) => a.at - b.at);
  } catch {
    return [];
  }
}

/**
 * The chat a first message goes to. A Palestinian mobile may be registered on WhatsApp under +970 or
 * +972: the account's own +970 form is kept unless WhatsApp says it has no account there and has one
 * under +972. Every other number, and any doubt, uses the number as it is. Asked through the primary
 * number, the only one that starts chats.
 */
export async function primaryChatFor(phone: string): Promise<string> {
  const palestinian = phone.match(/^970(5[69]\d{7})$/);
  if (!palestinian) return `${phone}@c.us`;
  const hasAccount = async (digits: string): Promise<boolean | null> => {
    try {
      const response = await fetch(await endpoint("primary", "checkWhatsapp"), {
        method: "POST", headers: { "content-type": "application/json" }, redirect: "error", cache: "no-store",
        signal: AbortSignal.timeout(6_000), body: JSON.stringify({ phoneNumber: Number(digits) }),
      });
      if (!response.ok) return null;
      const exists = (await response.json().catch(() => null) as { existsWhatsapp?: unknown } | null)?.existsWhatsapp;
      return typeof exists === "boolean" ? exists : null;
    } catch { return null; }
  };
  if (await hasAccount(phone) !== false) return `${phone}@c.us`;
  return await hasAccount(`972${palestinian[1]}`) === true ? `972${palestinian[1]}@c.us` : `${phone}@c.us`;
}
