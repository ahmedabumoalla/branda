import "server-only";
import { norwegianReader, type NorwegianReader } from "./norwegian";

/**
 * Server-side Norwegian reading of English wording (wallet passes). The dictionary is served from the CDN and read
 * once per instance, never bundled: bundled, it sat in every server function that touches wallets and broke the
 * deployment size limit (2026-12-06).
 */
let reader: Promise<NorwegianReader> | null = null;
export function serverNorwegianReader(): Promise<NorwegianReader> {
  const origin = (process.env.NEXT_PUBLIC_APP_URL?.trim() || process.env.APP_URL?.trim() || "https://barndaksa.com").replace(/\/+$/, "");
  reader ??= fetch(`${origin}/i18n/interface-nb.json`, { cache: "force-cache", signal: AbortSignal.timeout(5000) })
    .then(response => { if (!response.ok) throw new Error("NORWEGIAN_DICTIONARY_UNAVAILABLE"); return response.json(); })
    .then(dictionary => norwegianReader(dictionary as Record<string, string>))
    .catch(error => { reader = null; throw error; });
  return reader;
}

/** Norwegian when the dictionary answers, else the English wording stays: a pass is never refused for it */
export async function norwegianTextReader(): Promise<NorwegianReader> {
  try { return await serverNorwegianReader(); } catch { return () => null; }
}

const TEXT_KEYS = new Set(["label", "value", "header", "body", "string", "changeMessage", "description", "logoText", "organizationName"]);

/** A wallet pass or object with its English wording read in Norwegian; identifiers, links and numbers are left as they are */
export function inNorwegian<T>(input: T, read: NorwegianReader): T {
  const walk = (value: unknown, key?: string): unknown => {
    if (typeof value === "string") {
      if (key === "language" && value === "en") return "nb";
      return key && TEXT_KEYS.has(key) ? read(value) ?? value : value;
    }
    if (Array.isArray(value)) return value.map(item => walk(item));
    if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([name, item]) => [name, walk(item, name)]));
    return value;
  };
  return walk(input) as T;
}
