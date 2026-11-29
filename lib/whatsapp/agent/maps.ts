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
  return null;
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
