import "server-only";
import { createCipheriv, createECDH, createPrivateKey, hkdfSync, randomBytes, sign } from "node:crypto";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * Lock-screen notices of new coupon requests (user's word of 2026-12-06, «ابنه الحين وانشره»): standard Web Push with
 * VAPID and aes128gcm (RFC 8291 and 8292), built on node:crypto so no package is added to the deployment. The keys are
 * deployment settings: COUPON_PUSH_PUBLIC_KEY is the raw P-256 public key and COUPON_PUSH_PRIVATE_KEY its private
 * scalar, both base64url. Without them the screens hide the switch and nothing is sent.
 */
const b64u = (value: Buffer) => value.toString("base64url");

export function couponPushPublicKey(): string | null {
  const key = process.env.COUPON_PUSH_PUBLIC_KEY?.trim();
  return key && process.env.COUPON_PUSH_PRIVATE_KEY?.trim() ? key : null;
}

function vapidHeader(endpoint: string) {
  const publicKey = Buffer.from(process.env.COUPON_PUSH_PUBLIC_KEY!.trim(), "base64url");
  const key = createPrivateKey({ key: { kty: "EC", crv: "P-256", d: process.env.COUPON_PUSH_PRIVATE_KEY!.trim(), x: b64u(publicKey.subarray(1, 33)), y: b64u(publicKey.subarray(33, 65)) }, format: "jwk" });
  const header = b64u(Buffer.from(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const claims = b64u(Buffer.from(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: "https://barndaksa.com" })));
  const signature = sign("sha256", Buffer.from(`${header}.${claims}`), { key, dsaEncoding: "ieee-p1363" });
  return `vapid t=${header}.${claims}.${b64u(signature)}, k=${b64u(publicKey)}`;
}

/** RFC 8291: the message is readable only by the browser that holds the subscription's keys */
function encrypt(payload: string, p256dh: string, auth: string) {
  const receiver = Buffer.from(p256dh, "base64url");
  const secret = Buffer.from(auth, "base64url");
  const local = createECDH("prime256v1");
  const sender = local.generateKeys();
  const shared = local.computeSecret(receiver);
  const ikm = Buffer.from(hkdfSync("sha256", shared, secret, Buffer.concat([Buffer.from("WebPush: info\0"), receiver, sender]), 32));
  const salt = randomBytes(16);
  const cek = Buffer.from(hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: aes128gcm\0"), 16));
  const nonce = Buffer.from(hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: nonce\0"), 12));
  const cipher = createCipheriv("aes-128-gcm", cek, nonce);
  const body = Buffer.concat([cipher.update(Buffer.concat([Buffer.from(payload), Buffer.from([2])])), cipher.final(), cipher.getAuthTag()]);
  const size = Buffer.alloc(4); size.writeUInt32BE(4096);
  return Buffer.concat([salt, size, Buffer.from([sender.length]), sender, body]);
}

type Target = { endpoint: string; p256dh: string; auth: string; kind: "owner" | "staff" | "admin" };

/** A new request reaches every device of the account that turned notices on; dead subscriptions are removed */
export async function notifyCouponRequest(cafeId: string, request: { itemName: string; customerName: string; cost: number }) {
  if (!couponPushPublicKey()) return;
  const db = createAdminClient();
  const { data } = await db.rpc("coupon_push_targets", { p_cafe: cafeId });
  const targets = (Array.isArray(data) ? data : []) as Target[];
  await Promise.allSettled(targets.map(async target => {
    const payload = JSON.stringify({
      title: "طلب كوبون جديد · New coupon order",
      body: `${request.customerName} يطلب «${request.itemName}» · ${request.cost === 1 ? "كوبون واحد" : `${request.cost} كوبونات`}`,
      url: target.kind === "staff" ? "/cashier" : "/dashboard/offers?view=coupons",
      tag: "coupon-request",
    });
    const response = await fetch(target.endpoint, {
      method: "POST", redirect: "error", cache: "no-store", signal: AbortSignal.timeout(8000),
      headers: { authorization: vapidHeader(target.endpoint), "content-encoding": "aes128gcm", "content-type": "application/octet-stream", ttl: "3600", urgency: "high" },
      body: new Uint8Array(encrypt(payload, target.p256dh, target.auth)),
    });
    if (response.status === 404 || response.status === 410) await db.rpc("coupon_push_remove", { p_cafe: null, p_endpoint: target.endpoint });
  }));
}

const ENDPOINT = /^https:\/\/[^\s]{10,990}$/;
const KEY = /^[A-Za-z0-9_-]{10,200}$/;

/** Saves this browser's subscription for the person signed in: the caller has checked the owner or staff session */
export async function saveCouponPushDevice(scope: { cafeId: string; actorKind: "owner" | "staff" | "admin"; actorId: string | null; actorName: string }, subscription: { endpoint: string; p256dh: string; auth: string }) {
  if (!ENDPOINT.test(subscription.endpoint) || !KEY.test(subscription.p256dh) || !KEY.test(subscription.auth)) throw new Error("تعذر تفعيل الإشعارات على هذا الجهاز");
  const { error } = await createAdminClient().rpc("coupon_push_save", {
    p_cafe: scope.cafeId, p_actor_kind: scope.actorKind, p_actor: scope.actorId, p_actor_name: scope.actorName,
    p_endpoint: subscription.endpoint, p_p256dh: subscription.p256dh, p_auth: subscription.auth,
  });
  if (error) throw new Error(/[؀-ۿ]/.test(error.message) ? error.message.replace(/^.*?:\s*/, "") : "تعذر تفعيل الإشعارات على هذا الجهاز");
}

export async function removeCouponPushDevice(cafeId: string, endpoint: string) {
  if (!ENDPOINT.test(endpoint)) return;
  await createAdminClient().rpc("coupon_push_remove", { p_cafe: cafeId, p_endpoint: endpoint });
}
