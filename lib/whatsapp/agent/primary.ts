import "server-only";
import { timingSafeEqual } from "node:crypto";
import { isGreenApiBackupOnly } from "@/lib/whatsapp/green-api";

/** The agent talks only through Branda's primary number, never the standby or notifications numbers. */
function primaryConfig() {
  const apiUrl = process.env.GREEN_API_API_URL?.trim().replace(/\/+$/, "");
  const idInstance = process.env.GREEN_API_ID_INSTANCE?.trim();
  const token = process.env.GREEN_API_API_TOKEN_INSTANCE?.trim();
  if (!apiUrl || !/^https:\/\//.test(apiUrl) || !idInstance || !/^\d+$/.test(idInstance) || !token) throw new Error("PRIMARY_NOT_CONFIGURED");
  return { apiUrl, idInstance, token };
}

function endpoint(method: string) {
  const { apiUrl, idInstance, token } = primaryConfig();
  return `${apiUrl}/waInstance${idInstance}/${method}/${token}`;
}

export function primaryInstanceId() {
  return primaryConfig().idInstance;
}

let tokenCache: { value: string; at: number } | null = null;

/** Green API signs webhooks with the instance's own webhook token. Read it from the instance, cached briefly. */
async function primaryWebhookToken(force = false) {
  if (!force && tokenCache && Date.now() - tokenCache.at < 5 * 60_000) return tokenCache.value;
  const response = await fetch(endpoint("getSettings"), { cache: "no-store", redirect: "error", signal: AbortSignal.timeout(8_000) });
  if (!response.ok) throw new Error("PRIMARY_SETTINGS_UNAVAILABLE");
  const settings = await response.json() as { webhookUrlToken?: unknown };
  const value = typeof settings.webhookUrlToken === "string" ? settings.webhookUrlToken : "";
  tokenCache = { value, at: Date.now() };
  return value;
}

export async function isPrimaryWebhookAuthorized(header: string | null) {
  const supplied = header?.match(/^Bearer (.{16,512})$/)?.[1];
  if (!supplied) return false;
  for (const force of [false, true]) {
    const expected = await primaryWebhookToken(force);
    if (expected.length >= 16 && expected.length === supplied.length && timingSafeEqual(Buffer.from(expected), Buffer.from(supplied))) return true;
  }
  return false;
}

/** Sends one text from the primary number and returns the provider id, or null when nothing left. */
export async function sendFromPrimary(chatId: string, message: string): Promise<string | null> {
  if (isGreenApiBackupOnly()) return null;
  const text = message.trim().slice(0, 3500);
  if (!text) return null;
  const response = await fetch(endpoint("sendMessage"), {
    method: "POST", headers: { "content-type": "application/json" }, redirect: "error", cache: "no-store",
    signal: AbortSignal.timeout(15_000), body: JSON.stringify({ chatId, message: text, linkPreview: false }),
  });
  if (!response.ok) throw new Error(`PRIMARY_SEND_${response.status}`);
  const data = await response.json().catch(() => null) as { idMessage?: unknown } | null;
  return typeof data?.idMessage === "string" ? data.idMessage : "unknown";
}

/** Uploads a file we generated (the printable loyalty sheet) and sends it from the primary number. */
export async function sendUploadFromPrimary(chatId: string, bytes: Uint8Array, fileName: string, mime: string, caption = ""): Promise<string | null> {
  if (isGreenApiBackupOnly()) return null;
  const { idInstance, token } = primaryConfig();
  // The instance's own media host, as the finance receipts use: a generic host can time out for dedicated instances.
  let media: string;
  try {
    const url = new URL(process.env.GREEN_API_MEDIA_URL?.trim() ?? "");
    if (url.protocol !== "https:" || url.username || url.password || url.pathname !== "/" || !/(^|\.)(green-api\.com|greenapi\.com)$/.test(url.hostname)) throw new Error("host");
    media = url.origin;
  } catch { throw new Error("PRIMARY_MEDIA_NOT_CONFIGURED"); }
  const form = new FormData();
  form.append("chatId", chatId);
  form.append("file", new Blob([new Uint8Array(bytes)], { type: mime }), fileName);
  form.append("fileName", fileName);
  if (caption) form.append("caption", caption.slice(0, 3500));
  const response = await fetch(`${media}/waInstance${idInstance}/sendFileByUpload/${token}`, {
    method: "POST", body: form, redirect: "error", cache: "no-store", signal: AbortSignal.timeout(45_000),
  });
  if (!response.ok) throw new Error(`PRIMARY_UPLOAD_${response.status}`);
  const data = await response.json().catch(() => null) as { idMessage?: unknown } | null;
  return typeof data?.idMessage === "string" ? data.idMessage : "unknown";
}

/** Marks the customer's messages as read before answering, as a person would. */
export async function markPrimaryChatRead(chatId: string) {
  await fetch(endpoint("readChat"), {
    method: "POST", headers: { "content-type": "application/json" }, redirect: "error", cache: "no-store",
    signal: AbortSignal.timeout(5_000), body: JSON.stringify({ chatId }),
  });
}

/** Sends a file that Green API already hosts (such as a customer's logo) with a caption. */
export async function sendFileFromPrimary(chatId: string, urlFile: string, fileName: string, caption: string): Promise<string | null> {
  if (isGreenApiBackupOnly() || !/^https:\/\//.test(urlFile)) return null;
  const response = await fetch(endpoint("sendFileByUrl"), {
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
