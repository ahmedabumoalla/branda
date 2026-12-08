import "server-only";

// Moyasar: card payment for Branda's own subscriptions.
//
// Three rules hold everything here together:
// 1. The card never touches Branda's servers. The browser sends it to Moyasar; the server only ever sees a payment id.
// 2. Nothing a browser reports is believed. A payment counts when the server has read it from Moyasar with the
//    secret key and found it paid, for the request's own amount, in riyals.
// 3. Test keys accept test cards, so with test keys card payment exists only for the accounts named for testing.

const API = "https://api.moyasar.com/v1";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const DESCRIPTION = /^Branda subscription request ([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/;
const CHECKOUT = /^Branda subscription checkout ([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/;

export type MoyasarMode = "live" | "test";

export type MoyasarPayment = {
  id: string;
  status: string;
  amount: number;
  currency: string;
  refunded: number;
  description: string | null;
  metadata: Record<string, string> | null;
  source: {
    type?: string;
    company?: string | null;
    number?: string | null;
    token?: string | null;
    message?: string | null;
    transaction_url?: string | null;
  } | null;
};

export type MoyasarToken = { id: string; status: string; brand: string | null; month: string | null; year: string | null; last_four: string | null };

export class MoyasarError extends Error {
  constructor(readonly status: number, readonly type: string, message: string) {
    super(message);
    this.name = "MoyasarError";
  }
  /** The gateway understood the request and refused it: repeating the same request cannot succeed */
  get refused() { return this.status >= 400 && this.status < 500 && this.status !== 408 && this.status !== 429; }
}

function modeOf(key: string | undefined, kind: "sk" | "pk"): MoyasarMode | null {
  const value = key?.trim() ?? "";
  if (value.startsWith(`${kind}_live_`)) return "live";
  if (value.startsWith(`${kind}_test_`)) return "test";
  return null;
}

/** Both keys present and of the same kind, or nothing works */
export function moyasarMode(): MoyasarMode | null {
  const secret = modeOf(process.env.MOYASAR_SECRET_KEY, "sk");
  const publishable = modeOf(process.env.NEXT_PUBLIC_MOYASAR_PUBLISHABLE_KEY, "pk");
  return secret && secret === publishable ? secret : null;
}

export function moyasarPublishableKey() {
  return process.env.NEXT_PUBLIC_MOYASAR_PUBLISHABLE_KEY?.trim() ?? "";
}

function namedAccounts() {
  return new Set((process.env.MOYASAR_PAYMENTS_CAFE_IDS ?? "").split(/[\s,]+/).map(value => value.trim().toLowerCase()).filter(value => UUID.test(value)));
}

/** The switch. Off unless MOYASAR_PAYMENTS is "on" and the two keys agree */
export function cardPaymentsEnabled() {
  return process.env.MOYASAR_PAYMENTS?.trim() === "on" && moyasarMode() !== null;
}

/**
 * Whether this account is offered card payment. With test keys only the accounts named in MOYASAR_PAYMENTS_CAFE_IDS
 * are, because a test card would otherwise activate a real subscription for nothing. With live keys the list is an
 * optional way to open the feature to a few accounts first.
 */
export function cardPaymentsOpenFor(cafeId: string) {
  if (!cardPaymentsEnabled()) return false;
  const named = namedAccounts();
  if (moyasarMode() === "test") return named.has(cafeId.toLowerCase());
  return named.size === 0 || named.has(cafeId.toLowerCase());
}

/** The line that ties a gateway payment to one subscription request. The server sets it; the form cannot change it */
export function requestDescription(requestId: string) {
  return `Branda subscription request ${requestId}`;
}

export function requestIdFromDescription(description: string | null | undefined) {
  return DESCRIPTION.exec(description ?? "")?.[1] ?? null;
}

/** The line that ties one gateway payment to a checkout of several plans (supabase/migrations/20261208070000) */
export function checkoutDescription(group: string) {
  return `Branda subscription checkout ${group}`;
}

export function checkoutGroupFromDescription(description: string | null | undefined) {
  return CHECKOUT.exec(description ?? "")?.[1] ?? null;
}

export function isPaymentId(value: string | null | undefined): value is string {
  return typeof value === "string" && UUID.test(value);
}

export function toHalalas(amountSar: number) {
  return Math.round(Number(amountSar) * 100);
}

/** "4111-11XX-XXXX-1111" → "1111" */
export function lastFourOf(payment: MoyasarPayment) {
  return /(\d{4})\s*$/.exec(payment.source?.number ?? "")?.[1] ?? "";
}

async function call<T>(method: "GET" | "POST" | "DELETE", path: string, body?: unknown): Promise<T> {
  const secret = process.env.MOYASAR_SECRET_KEY?.trim();
  if (!secret || !moyasarMode()) throw new MoyasarError(0, "not_configured", "Moyasar keys are missing");
  const response = await fetch(`${API}${path}`, {
    method,
    headers: { Authorization: `Basic ${Buffer.from(`${secret}:`).toString("base64")}`, "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
    cache: "no-store",
    signal: AbortSignal.timeout(25_000),
  });
  if (response.status === 204) return undefined as T;
  const text = await response.text();
  let parsed: unknown = null;
  try { parsed = text ? JSON.parse(text) : null; } catch { parsed = null; }
  if (!response.ok) {
    const failure = (parsed ?? {}) as { type?: string; message?: string };
    throw new MoyasarError(response.status, String(failure.type ?? "http_error"), String(failure.message ?? `Moyasar answered ${response.status}`).slice(0, 300));
  }
  return parsed as T;
}

export type MoyasarIntent = { id: string; client_secret: string; amount: number; currency: string; status: string };

/** The server approves the amount before any card is typed: the form can only complete this one payment */
export function createPaymentIntent(input: { amountHalalas: number; description: string; callbackUrl: string }) {
  return call<MoyasarIntent>("POST", "/payment_intents", {
    amount: input.amountHalalas, currency: "SAR", description: input.description, callback_url: input.callbackUrl,
  });
}

export async function fetchPayment(paymentId: string): Promise<MoyasarPayment | null> {
  if (!isPaymentId(paymentId)) return null;
  try { return await call<MoyasarPayment>("GET", `/payments/${paymentId}`); }
  catch (error) { if (error instanceof MoyasarError && error.status === 404) return null; throw error; }
}

/** Payments whose form said they were for this request. A lead to follow, never proof: each is verified on its own */
export async function listPaymentsNamingRequest(requestId: string): Promise<MoyasarPayment[]> {
  const result = await call<{ payments?: MoyasarPayment[] }>("GET", `/payments?metadata[request_id]=${encodeURIComponent(requestId)}`);
  return Array.isArray(result?.payments) ? result.payments : [];
}

/** Payments whose form said they were for this checkout of several plans. A lead to follow, never proof */
export async function listPaymentsNamingCheckout(group: string): Promise<MoyasarPayment[]> {
  const result = await call<{ payments?: MoyasarPayment[] }>("GET", `/payments?metadata[checkout_group]=${encodeURIComponent(group)}`);
  return Array.isArray(result?.payments) ? result.payments : [];
}

export async function fetchToken(token: string): Promise<MoyasarToken | null> {
  if (!/^token_[A-Za-z0-9]{8,80}$/.test(token)) return null;
  try { return await call<MoyasarToken>("GET", `/tokens/${token}`); }
  catch (error) { if (error instanceof MoyasarError && error.status === 404) return null; throw error; }
}

/**
 * Charge a saved card with nobody present. `givenId` becomes the payment's own id at the gateway, so the same call
 * repeated after a lost answer returns the first payment instead of charging again.
 */
export function chargeToken(input: { token: string; amountHalalas: number; description: string; givenId: string; callbackUrl: string; metadata: Record<string, string> }) {
  return call<MoyasarPayment>("POST", "/payments", {
    given_id: input.givenId, amount: input.amountHalalas, currency: "SAR", description: input.description,
    callback_url: input.callbackUrl, metadata: input.metadata,
    source: { type: "token", token: input.token, "3ds": false },
  });
}

export function refundPayment(paymentId: string) {
  return call<MoyasarPayment>("POST", `/payments/${paymentId}/refund`, {});
}

export async function deleteToken(token: string) {
  if (!/^token_[A-Za-z0-9]{8,80}$/.test(token)) return;
  try { await call<void>("DELETE", `/tokens/${token}`); }
  catch (error) { if (!(error instanceof MoyasarError && error.status === 404)) throw error; }
}
