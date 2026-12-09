import { readingTextReader } from "@/lib/i18n/norwegian-server";
import { translateCode, type ReadingLanguage } from "@/lib/i18n/reading-languages";
import "server-only";
import { englishLoyaltyCopy } from "@/lib/loyalty/localize-public-copy";
import { sign } from "node:crypto";
import { googleConfig } from "./config";
import { buildGoogleClass, buildGoogleObject, googleClassId, googleObjectId } from "./payload";
import type { WalletMember } from "./types";
import { walletArtUrl } from "./art";
import { walletArtifactKey } from "./artifact-cache";
import { POINTS_MAP_VERSION } from "@/lib/loyalty/reward-path";

let cachedToken: { key: string; email: string; token: string; expires: number } | undefined;
let pendingToken: { identity: string; request: Promise<string> } | undefined;
type ClassWrite = { fingerprint?: string; expires: number; pending?: Promise<void> };
const confirmedClasses = new Map<string, ClassWrite>();

function jwt(payload: Record<string, unknown>, key: string) {
  const input = `${Buffer.from(JSON.stringify({ alg: "RS256", typ: "JWT" })).toString("base64url")}.${Buffer.from(JSON.stringify(payload)).toString("base64url")}`;
  return `${input}.${sign("RSA-SHA256", Buffer.from(input), key).toString("base64url")}`;
}

async function accessToken() {
  const config = googleConfig();
  if (cachedToken?.email === config.email && cachedToken.key === config.key && cachedToken.expires > Date.now() + 60000) return cachedToken.token;
  const identity = walletArtifactKey(`${config.email}:${config.key}`);
  if (pendingToken?.identity === identity) return pendingToken.request;
  const request = requestAccessToken(config).finally(() => {
    if (pendingToken?.request === request) pendingToken = undefined;
  });
  pendingToken = { identity, request };
  return request;
}

async function requestAccessToken(config: ReturnType<typeof googleConfig>) {
  const now = Math.floor(Date.now() / 1000);
  const assertion = jwt({ iss: config.email, scope: "https://www.googleapis.com/auth/wallet_object.issuer", aud: "https://oauth2.googleapis.com/token", iat: now, exp: now + 3600 }, config.key);
  const response = await fetch("https://oauth2.googleapis.com/token", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion }), cache: "no-store", signal: AbortSignal.timeout(15000) });
  if (!response.ok) throw new Error(`google_wallet_auth_${response.status}`);
  const result = await response.json();
  if (typeof result.access_token !== "string") throw new Error("google_wallet_invalid_token");
  cachedToken = { key: config.key, email: config.email, token: result.access_token, expires: Date.now() + Number(result.expires_in ?? 3600) * 1000 };
  return cachedToken.token;
}

async function request(path: string, method: string, body?: unknown) {
  return fetch(`https://walletobjects.googleapis.com/walletobjects/v1/${path}`, { method, headers: { authorization: `Bearer ${await accessToken()}`, "content-type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}), cache: "no-store", signal: AbortSignal.timeout(15000) });
}

// Creating a save URL is not evidence that a customer added the pass.
// Only Google's platform-owned hasUsers field confirms a saved object.
export async function getGoogleWalletSaveState(identity: { cafeId: string; cardId: string }): Promise<boolean> {
  if (![identity.cafeId, identity.cardId].every(id => /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i.test(id))) throw new Error("wallet_invalid_card_scope");
  const config = googleConfig();
  if (process.env.GOOGLE_WALLET_PUBLISHING_APPROVED !== "true") throw new Error("wallet_not_configured");
  const objectId = googleObjectId(config.issuerId, { card: { cafeId: identity.cafeId.toLowerCase(), id: identity.cardId.toLowerCase() } });
  const response = await request(`loyaltyObject/${encodeURIComponent(objectId)}`, "GET");
  if (response.status === 404) return false;
  if (!response.ok) throw new Error(`google_wallet_read_${response.status}`);
  const value: unknown = await response.json();
  if (!value || typeof value !== "object" || !("hasUsers" in value) || typeof value.hasUsers !== "boolean") throw new Error("google_wallet_save_state_unknown");
  return value.hasUsers;
}

async function upsert(resource: "loyaltyClass" | "loyaltyObject", body: { id: string } & Record<string, unknown>, patchFields: Record<string, unknown> = {}) {
  const path = `${resource}/${encodeURIComponent(body.id)}`;
  // Google requires UNDER_REVIEW on every class write, including approved classes.
  // Omitting it preserves APPROVED in the merged resource and makes PATCH fail.
  const updated = { ...body, ...patchFields };
  let response = await request(path, "PATCH", updated);
  if (response.status === 404) {
    const inserted = await request(resource, "POST", body);
    if (inserted.ok) return;
    if (inserted.status !== 409) throw new Error(`google_wallet_insert_${inserted.status}`);
    // Another issuer request can create the resource after our PATCH returned 404.
    response = await request(path, "PATCH", updated);
  }
  // Quotas restrict notifications, not the customer's right to see their latest balance.
  if (response.status === 429 && updated.notifyPreference) {
    delete updated.notifyPreference;
    response = await request(path, "PATCH", updated);
  }
  if (!response.ok) throw new Error(`google_wallet_update_${response.status}`);
}

async function ensureClass(member: WalletMember, config: ReturnType<typeof googleConfig>) {
  const body = buildGoogleClass(member, config.issuerId, config.baseUrl, member.norwegian ? await readingTextReader(member.reading ?? "nb") : undefined);
  const key = `${config.email}:${body.id}`;
  const fingerprint = walletArtifactKey(JSON.stringify([config.key, body]));
  let entry = confirmedClasses.get(key);
  if (!entry) {
    // Evict only idle entries; concurrent work remains serialized per class.
    for (const [id, item] of confirmedClasses) {
      if (confirmedClasses.size < 128) break;
      if (!item.pending) confirmedClasses.delete(id);
    }
    if (confirmedClasses.size >= 128) return upsert("loyaltyClass", body);
    entry = { expires: 0 };
    confirmedClasses.set(key, entry);
  }
  const state = entry;
  const write = async () => {
    if (state.fingerprint === fingerprint && state.expires > Date.now()) return;
    // Only the latest successful shape for this class is reusable. An A -> B -> A
    // change must write A again, rather than find an obsolete content-keyed hit.
    state.fingerprint = undefined;
    await upsert("loyaltyClass", body);
    state.fingerprint = fingerprint;
    state.expires = Date.now() + 60_000;
  };
  const work = (state.pending ?? Promise.resolve()).catch(() => {}).then(write);
  state.pending = work;
  try { await work; }
  finally { if (state.pending === work) state.pending = undefined; }
}

export async function updateGooglePass(member: WalletMember, notify = false) {
  if (!member.program.enabled || !member.program.googleWalletEnabled) throw new Error("wallet_disabled");
  const config = googleConfig();
  await ensureClass(member, config);
  const object = buildGoogleObject(member, config.issuerId, walletArtUrl(member), member.norwegian ? await readingTextReader(member.reading ?? "nb") : undefined);
  // Google recursively merges PATCH fields. Clear the previous balance type or
  // an existing stamp string and the new points integer would coexist.
  const patchFields = member.program.pointsProgram ? {
    loyaltyPoints: withBalanceDeletes(object.loyaltyPoints),
    secondaryLoyaltyPoints: withBalanceDeletes(object.secondaryLoyaltyPoints),
  } : {};
  await upsert("loyaltyObject", { ...object, ...(notify ? { notifyPreference: "NOTIFY_ON_UPDATE" } : {}) }, patchFields);
}

function withBalanceDeletes(field: { label: string; balance: Record<string, unknown> }) {
  return { ...field, balance: { int: null, string: null, double: null, money: null, ...field.balance } };
}

export async function issueGoogleSaveUrl(member: WalletMember) {
  if (!member.program.enabled || !member.program.googleWalletEnabled) throw new Error("wallet_disabled");
  if (process.env.GOOGLE_WALLET_PUBLISHING_APPROVED !== "true") throw new Error("wallet_not_configured");
  await updateGooglePass(member);
  const config = googleConfig();
  const now = Math.floor(Date.now() / 1000);
  const token = jwt({ iss: config.email, aud: "google", typ: "savetowallet", iat: now, exp: now + 3600, origins: [new URL(config.baseUrl).host], payload: { loyaltyObjects: [{ id: buildGoogleObject(member, config.issuerId).id }] } }, config.key);
  return `https://pay.google.com/gp/v/save/${token}`;
}

// Google creates this sample only when its recipient saves it. Never patch the
// shared class or a member object when someone opens a demonstration link.
export function googleCoffeeSampleSaveUrl(member: WalletMember) {
  const config = googleConfig();
  if (!member.program.googleWalletEnabled || process.env.GOOGLE_WALLET_PUBLISHING_APPROVED !== "true") throw new Error("wallet_disabled");
  const sample = buildGoogleObject(member, config.issuerId);
  const version = walletArtifactKey(JSON.stringify([sample, POINTS_MAP_VERSION, member.program.pointsProgram, member.program.purchasesRequired])).slice(0, 24);
  const object = { ...sample, id: `${config.issuerId}.coffee_sample_${version}`, heroImage: {
    sourceUri: { uri: `${config.baseUrl}/api/wallet/demo/coffee/path.png?v=${version}` },
    contentDescription: { defaultValue: { language: "ar", value: member.program.pointsProgram?.mode === "points" ? "مسار مكافآت النقاط" : member.program.stampLabel } },
  } };
  const now = Math.floor(Date.now() / 1000);
  const token = jwt({ iss: config.email, aud: "google", typ: "savetowallet", iat: now, exp: now + 3600,
    origins: [new URL(config.baseUrl).host], payload: { loyaltyObjects: [object] } }, config.key);
  return `https://pay.google.com/gp/v/save/${token}`;
}

export async function notifyGoogleBrand(cafeId: string, title: string, body: string, messageId: string, branchId?: string, language: boolean | ReadingLanguage = false) {
  const config = googleConfig();
  const classPath = `loyaltyClass/${encodeURIComponent(googleClassId(config.issuerId, cafeId, branchId, language))}`;
  return sendWalletMessage(classPath, title, body, messageId, language);
}

export async function notifyGoogleCard(member: WalletMember, title: string, body: string, messageId: string) {
  const objectId = googleObjectId(googleConfig().issuerId, member);
  return sendWalletMessage("loyaltyObject/" + encodeURIComponent(objectId), title, body, messageId, false);
}

async function sendWalletMessage(targetPath: string, title: string, body: string, messageId: string, language: boolean | ReadingLanguage) {
  const current = await request(targetPath, "GET");
  if (!current.ok) throw new Error(`google_wallet_read_${current.status}`);
  const existing = await current.json();
  const messages = Array.isArray(existing.messages) ? existing.messages as Array<{ id?: string }> : [];
  // Google explicitly permits duplicate message IDs. Read before retry, rather than treating the ID as API idempotency.
  if (messages.some(message => message.id === messageId)) return;
  if (messages.length >= 10) {
    const trimmed = await request(targetPath, "PATCH", { messages: messages.slice(-9) });
    if (!trimmed.ok) throw new Error(`google_wallet_update_${trimmed.status}`);
  }
  const translate = language ? await englishLoyaltyCopy([title, body], language === true ? "en" : translateCode(language)) : (value: string) => value;
  const response = await request(`${targetPath}/addMessage`, "POST", { message: { id: messageId, header: translate(title), body: translate(body), messageType: "TEXT_AND_NOTIFY" } });
  if (!response.ok) throw new Error(`google_wallet_message_${response.status}`);
}
