import "server-only";

/** Only Google's own map hosts are ever fetched: a customer's link never makes the server visit another site. */
const MAP_HOSTS = new Set(["maps.app.goo.gl", "goo.gl", "g.co", "google.com", "www.google.com", "maps.google.com"]);
const MAP_LINK = /https?:\/\/(?:maps\.app\.goo\.gl|goo\.gl|g\.co|(?:www\.|maps\.)?google\.com)\/[^\s<>"']+/i;

export type ResolvedMapLink = { finalUrl: string; lat: number | null; lng: number | null };

/** The first Google Maps link in a text, or null. */
export function findMapLink(text: string | null | undefined): string | null {
  const match = typeof text === "string" ? text.match(MAP_LINK) : null;
  if (!match) return null;
  const url = match[0].replace(/[)\]،,.؛;]+$/u, "");
  try {
    const parsed = new URL(url);
    if (!MAP_HOSTS.has(parsed.hostname.toLowerCase())) return null;
    // goo.gl, g.co and google.com serve other things too: keep only map paths.
    const host = parsed.hostname.toLowerCase();
    if ((host === "goo.gl" || host === "g.co") && !/^\/(maps|kgs)\//i.test(parsed.pathname)) return null;
    if ((host === "google.com" || host === "www.google.com") && !/^\/maps(\/|$|\?)/i.test(parsed.pathname + parsed.search)) return null;
    return url;
  } catch {
    return null;
  }
}

const POS_TO_IJ = [[0, 1, 3, 2], [0, 2, 3, 1], [3, 2, 0, 1], [3, 1, 0, 2]];
const POS_TO_ORIENTATION = [1, 0, 0, 3];

/**
 * A link shared from the Google Maps app often names the place and carries no coordinates at all, only the
 * place's id: `ftid=0x3e5f59e3226631db:0xce4bcae653bdc520` (found on 2026-12-02, when the agent could not save a
 * branch from such a link and handed the customer to the team). The first half of that id is the S2 cell the
 * place sits in, at the finest level, so it decodes to the place's own position within some tens of metres.
 * Checked against known places before use.
 */
export function placeIdCoordinates(url: string): { lat: number; lng: number } | null {
  let text = url;
  try { text = decodeURIComponent(url); } catch { /* keep the encoded form */ }
  const match = text.match(/(?:[?&]ftid=|!1s)0x([0-9a-f]{12,16}):0x[0-9a-f]{1,16}/i);
  if (!match) return null;
  // The 64-bit id is read as two 32-bit halves, so no big integers are needed.
  const hex = match[1].padStart(16, "0");
  const high = parseInt(hex.slice(0, 8), 16), low = parseInt(hex.slice(8), 16);
  const bit = (n: number) => (n >= 32 ? (high >>> (n - 32)) & 1 : (low >>> n) & 1);
  const face = high >>> 29;
  if ((high === 0 && low === 0) || face > 5) return null;
  let i = 0, j = 0, orientation = face & 1;
  for (let level = 1; level <= 30; level++) {
    const at = 2 * (30 - level) + 1;
    const position = bit(at + 1) * 2 + bit(at);
    const ij = POS_TO_IJ[orientation][position];
    i = i * 2 + (ij >> 1); j = j * 2 + (ij & 1);
    orientation ^= POS_TO_ORIENTATION[position];
  }
  const project = (s: number) => (s >= 0.5 ? (4 * s * s - 1) / 3 : (1 - 4 * (1 - s) * (1 - s)) / 3);
  const u = project((i + 0.5) / 2 ** 30), v = project((j + 0.5) / 2 ** 30);
  const [x, y, z] = [[1, u, v], [-u, 1, v], [-u, -v, 1], [-1, -v, -u], [v, -1, -u], [v, u, -1]][face];
  const lat = Math.atan2(z, Math.hypot(x, y)) * 180 / Math.PI, lng = Math.atan2(y, x) * 180 / Math.PI;
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || (Math.abs(lat) < 1e-6 && Math.abs(lng) < 1e-6)) return null;
  return { lat: Number(lat.toFixed(6)), lng: Number(lng.toFixed(6)) };
}

function coordinates(url: string): { lat: number; lng: number } | null {
  const patterns = [
    /!3d(-?\d{1,2}(?:\.\d+)?)!4d(-?\d{1,3}(?:\.\d+)?)/,
    /@(-?\d{1,2}(?:\.\d+)?),(-?\d{1,3}(?:\.\d+)?)/,
    /[?&](?:q|ll|query|center|destination)=(?:loc:)?(-?\d{1,2}(?:\.\d+)?)(?:,|%2C)\+?(-?\d{1,3}(?:\.\d+)?)/i,
  ];
  for (const pattern of patterns) {
    const match = url.match(pattern);
    if (!match) continue;
    const lat = Number(match[1]), lng = Number(match[2]);
    if (Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && !(lat === 0 && lng === 0)) return { lat, lng };
  }
  // No coordinates written in the address: the place's own id still says where it is.
  return placeIdCoordinates(url);
}

function readable(url: string) {
  let text = url;
  try { text = decodeURIComponent(url); } catch { /* keep the encoded form */ }
  return text.replace(/[\u0000-\u001f\u007f‪-‮⁦-⁩]/g, " ").replace(/\+/g, " ").slice(0, 400);
}

/**
 * Follows a Google Maps share link to the address that names the place and its coordinates.
 * Every hop must stay on Google's map hosts; anything else ends the walk with what is known so far.
 */
export async function resolveMapLink(url: string): Promise<ResolvedMapLink | null> {
  try {
    let current = new URL(url);
    if (current.protocol !== "https:" && current.protocol !== "http:") return null;
    if (!MAP_HOSTS.has(current.hostname.toLowerCase())) return null;
    current.protocol = "https:";
    for (let hop = 0; hop < 5; hop++) {
      if (coordinates(current.href)) break;
      const response = await fetch(current.href, {
        method: "GET", redirect: "manual", cache: "no-store", signal: AbortSignal.timeout(6_000),
        headers: { "user-agent": "Mozilla/5.0 (compatible; link-preview)", "accept-language": "ar,en;q=0.8" },
      });
      const location = response.headers.get("location");
      await response.body?.cancel().catch(() => undefined);
      if (response.status < 300 || response.status >= 400 || !location) break;
      const next = new URL(location, current);
      if (next.protocol !== "https:" || !MAP_HOSTS.has(next.hostname.toLowerCase())) break;
      current = next;
    }
    const found = coordinates(current.href);
    return { finalUrl: readable(current.href), lat: found?.lat ?? null, lng: found?.lng ?? null };
  } catch {
    return null;
  }
}
